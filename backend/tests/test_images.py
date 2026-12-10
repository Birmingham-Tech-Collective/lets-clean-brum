"""PillowImageProcessor: what comes out of an uploaded picture, and what is refused."""

from io import BytesIO

import pytest
from PIL import Image

from app.domain import InvalidEvent
from app.infrastructure.images import MAX_PIXELS, PillowImageProcessor
from tests.pictures import GPS_IFD, MAKE, ORIENTATION, encode, jpeg, jpeg_with_gps, png, webp

processor = PillowImageProcessor()


def open_result(data: bytes) -> Image.Image:
    image = Image.open(BytesIO(data))
    image.load()
    return image


def test_a_jpeg_comes_back_as_a_jpeg():
    result = open_result(processor.process(jpeg()))
    assert result.format == "JPEG"
    assert result.size == (200, 100)


@pytest.mark.parametrize("make", [png, webp])
def test_png_and_webp_are_converted_to_jpeg(make):
    assert open_result(processor.process(make())).format == "JPEG"


def test_the_location_and_every_other_piece_of_metadata_is_stripped():
    original = jpeg_with_gps()
    # The test picture really does carry what we say it does.
    before = Image.open(BytesIO(original))
    assert before.getexif()[MAKE] == "Acme Camera Co"
    assert before.getexif().get_ifd(GPS_IFD)[2] == (52.0, 28.0, 41.0)
    assert before.info["comment"] == b"secret comment"
    assert before.info["icc_profile"]

    cleaned = processor.process(original)

    result = Image.open(BytesIO(cleaned))
    assert dict(result.getexif()) == {}
    assert result.getexif().get_ifd(GPS_IFD) == {}
    assert "icc_profile" not in result.info
    assert "comment" not in result.info
    assert b"Exif" not in cleaned
    assert b"Acme Camera Co" not in cleaned
    assert b"secret comment" not in cleaned
    # JFIF (the bare file header) is the only marker segment left.
    assert [name for name, _ in result.applist] == ["APP0"]


def test_the_cameras_rotation_is_applied_to_the_pixels_then_dropped():
    # Orientation 6 means "rotate 90 degrees clockwise to view": a 200x100 file shows as 100x200.
    result = open_result(processor.process(jpeg_with_gps(size=(200, 100), orientation=6)))
    assert result.size == (100, 200)
    assert ORIENTATION not in result.getexif()


def test_big_pictures_are_shrunk_to_1600_pixels():
    result = open_result(processor.process(jpeg(size=(4000, 3000))))
    assert result.size == (1600, 1200)
    result = open_result(processor.process(jpeg(size=(3000, 4000))))
    assert result.size == (1200, 1600)


def test_small_pictures_are_not_enlarged():
    assert open_result(processor.process(jpeg(size=(50, 40)))).size == (50, 40)


def test_transparency_becomes_white_not_black():
    data = encode(Image.new("RGBA", (10, 10), (255, 0, 0, 0)), "PNG")
    pixel = open_result(processor.process(data)).convert("RGB").getpixel((5, 5))
    assert min(pixel) > 240


def test_a_greyscale_png_works():
    assert open_result(processor.process(png(mode="L", color=128))).mode == "RGB"


def test_the_format_comes_from_the_contents_not_the_name_or_header():
    # Nothing here is told the name or content type: a PNG is accepted as what it is.
    assert open_result(processor.process(png())).format == "JPEG"


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"hello, this is not a picture",
        b"<?php echo 'hi'; ?>",
        b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
        b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n",
        b"\xff\xd8\xff\xe0 truncated",
        jpeg()[:60],  # cut off mid-file
    ],
)
def test_things_that_arent_pictures_are_refused(data):
    with pytest.raises(InvalidEvent) as error:
        processor.process(data)
    assert error.value.errors[0].field == "file"


def test_formats_we_dont_accept_are_refused():
    gif = encode(Image.new("P", (10, 10)), "GIF")
    bmp = encode(Image.new("RGB", (10, 10)), "BMP")
    tiff = encode(Image.new("RGB", (10, 10)), "TIFF")
    for data in (gif, bmp, tiff):
        with pytest.raises(InvalidEvent):
            processor.process(data)


def test_a_picture_with_a_script_appended_is_cleaned_of_it():
    cleaned = processor.process(jpeg() + b"<script>alert(1)</script>")
    assert b"<script>" not in cleaned


def test_a_decompression_bomb_is_refused_before_it_is_decoded():
    # A solid-colour PNG compresses to a few KB but would need ~48 million pixels in memory.
    side = int(MAX_PIXELS**0.5) + 500
    bomb = encode(Image.new("L", (side, side)), "PNG", compress_level=9)
    assert len(bomb) < 200_000
    with pytest.raises(InvalidEvent) as error:
        processor.process(bomb)
    assert "16 megapixels" in error.value.errors[0].message


def test_a_picture_over_twice_the_limit_is_refused_too():
    side = int((2 * MAX_PIXELS) ** 0.5) + 500
    bomb = encode(Image.new("1", (side, side)), "PNG", compress_level=9)
    with pytest.raises(InvalidEvent):
        processor.process(bomb)


def test_a_picture_just_under_the_limit_is_accepted():
    side = int(MAX_PIXELS**0.5) - 10
    big = encode(Image.new("L", (side, side), 90), "PNG", compress_level=9)
    assert open_result(processor.process(big)).size == (1600, 1600)


def test_png_text_and_webp_exif_are_not_carried_over_either():
    from PIL import PngImagePlugin

    info = PngImagePlugin.PngInfo()
    info.add_text("Author", "Someone Identifiable")
    with_text = encode(Image.new("RGB", (20, 20)), "PNG", pnginfo=info)
    exif = Image.Exif()
    exif[MAKE] = "Acme Camera Co"
    with_exif = encode(Image.new("RGB", (20, 20)), "WEBP", exif=exif)
    assert b"Someone Identifiable" in with_text and b"Acme Camera Co" in with_exif

    for data in (with_text, with_exif):
        cleaned = processor.process(data)
        assert b"Someone Identifiable" not in cleaned and b"Acme Camera Co" not in cleaned


def test_the_limit_is_16_megapixels_for_every_format():
    side = int(MAX_PIXELS**0.5) + 100
    for fmt in ("PNG", "WEBP", "JPEG"):
        big = encode(Image.new("RGB", (side, side)), fmt)
        with pytest.raises(InvalidEvent) as error:
            processor.process(big)
        assert "16 megapixels" in error.value.errors[0].message


def test_a_16_bit_png_is_scaled_not_clipped():
    # Mid-grey in 16 bits: a plain convert would clip it to white.
    grey = Image.new("I;16", (20, 20), 32768)
    result = open_result(processor.process(encode(grey, "PNG"))).convert("L")
    assert 120 <= result.getpixel((10, 10)) <= 136
    dark = Image.new("I;16", (20, 20), 4096)
    assert (
        12
        <= open_result(processor.process(encode(dark, "PNG"))).convert("L").getpixel((5, 5))
        <= 20
    )


def test_a_cmyk_jpeg_works():
    data = encode(Image.new("CMYK", (30, 30), (0, 255, 255, 0)), "JPEG")
    result = open_result(processor.process(data))
    assert result.mode == "RGB"
    assert result.getpixel((5, 5))[0] > 180  # reddish


def test_a_palette_png_with_transparency_goes_white_behind():
    image = Image.new("P", (10, 10), 0)
    image.putpalette([255, 0, 0] + [0, 0, 0] * 255)
    data = encode(image, "PNG", transparency=0)
    assert min(open_result(processor.process(data)).convert("RGB").getpixel((5, 5))) > 240


def test_animated_pictures_keep_their_first_frame_only():
    frames = [Image.new("RGB", (40, 30), c) for c in ((255, 0, 0), (0, 0, 255))]
    for fmt in ("PNG", "WEBP"):
        out = BytesIO()
        frames[0].save(out, fmt, save_all=True, append_images=frames[1:], duration=100, loop=0)
        result = open_result(processor.process(out.getvalue()))
        assert result.format == "JPEG"
        assert not getattr(result, "is_animated", False)
        assert result.getpixel((5, 5))[0] > 200


@pytest.mark.parametrize("orientation", [2, 3, 4, 5, 6, 7, 8])
def test_every_exif_rotation_is_baked_in(orientation):
    result = open_result(processor.process(jpeg_with_gps(size=(200, 100), orientation=orientation)))
    assert result.size == ((100, 200) if orientation in (5, 6, 7, 8) else (200, 100))
    assert ORIENTATION not in result.getexif()


def test_odd_decoder_errors_are_a_422_not_a_500(monkeypatch, caplog):
    import struct

    def boom(*args, **kwargs):
        raise struct.error("unpack requires a buffer")

    monkeypatch.setattr(Image, "open", boom)
    for _ in range(2):
        with pytest.raises(InvalidEvent):
            processor.process(b"anything secret-ish")
        monkeypatch.setattr(Image, "open", lambda *a, **k: (_ for _ in ()).throw(TypeError("x")))
    assert "secret-ish" not in caplog.text
    assert "TypeError" in caplog.text


def test_running_out_of_memory_is_not_hidden(monkeypatch):
    def boom(*args, **kwargs):
        raise MemoryError

    monkeypatch.setattr(Image, "open", boom)
    with pytest.raises(MemoryError):
        processor.process(jpeg())
