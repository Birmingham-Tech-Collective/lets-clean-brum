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
    assert "too many pixels" in error.value.errors[0].message


def test_a_picture_over_twice_the_limit_is_refused_too():
    # Pillow itself raises DecompressionBombError for these, rather than warning.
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
