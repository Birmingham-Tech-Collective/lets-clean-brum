"""Pictures for tests, made with Pillow."""

from io import BytesIO

from PIL import Image

# EXIF tags
ORIENTATION = 0x0112
MAKE = 0x010F
GPS_IFD = 0x8825
EXIF_IFD = 0x8769


def encode(image: Image.Image, fmt: str, **options) -> bytes:
    out = BytesIO()
    image.save(out, fmt, **options)
    return out.getvalue()


def jpeg(size=(200, 100), color=(200, 30, 30), **options) -> bytes:
    return encode(Image.new("RGB", size, color), "JPEG", **options)


def png(size=(200, 100), mode="RGB", color=(30, 200, 30)) -> bytes:
    return encode(Image.new(mode, size, color), "PNG")


def webp(size=(200, 100), color=(30, 30, 200)) -> bytes:
    return encode(Image.new("RGB", size, color), "WEBP")


def jpeg_with_gps(size=(200, 100), orientation: int | None = None) -> bytes:
    """A JPEG that says where it was taken (Birmingham, roughly), with a camera make, a comment
    and a colour profile."""
    image = Image.new("RGB", size, (10, 120, 200))
    exif = Image.Exif()
    exif[MAKE] = "Acme Camera Co"
    if orientation is not None:
        exif[ORIENTATION] = orientation
    exif.get_ifd(GPS_IFD).update(
        {1: "N", 2: (52.0, 28.0, 41.0), 3: "W", 4: (1.0, 53.0, 24.0), 0: b"\x02\x03\x00\x00"}
    )
    profile = b"\x00" * 128  # not a real profile, but it is carried and then must not be
    return encode(image, "JPEG", exif=exif, comment=b"secret comment", icc_profile=profile)
