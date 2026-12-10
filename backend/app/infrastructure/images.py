"""Turns an uploaded picture into a clean, small JPEG, using Pillow."""

import warnings
from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError

from app.domain import FieldError, InvalidEvent

ACCEPTED_FORMATS = ("JPEG", "PNG", "WEBP")
MAX_PIXELS = 40_000_000
"""A 40 megapixel photo (bigger than any phone camera) already needs ~120 MB to decode. Larger
ones are refused before they are decoded: a small file can claim to be billions of pixels."""
MAX_SIDE = 1600
JPEG_QUALITY = 82

# Pillow's own guard, as a second line of defence: it refuses anything over twice this.
Image.MAX_IMAGE_PIXELS = MAX_PIXELS


def _not_a_picture(message: str = "Must be a JPEG, PNG or WebP picture") -> InvalidEvent:
    return InvalidEvent([FieldError("file", message)])


class PillowImageProcessor:
    """What comes out is always a freshly encoded JPEG. Because it is written from the pixels
    alone, nothing from the original survives: no EXIF (GPS position, camera, time taken), no
    XMP or IPTC, no embedded colour profile, no comments, and nothing hidden after the end of
    the picture."""

    def process(self, data: bytes) -> bytes:
        try:
            with warnings.catch_warnings():
                # Pillow only warns between the limit and twice the limit: treat that as too big.
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                # The format is decided from the file's contents, never from its name or
                # content type, and only these three decoders are ever tried.
                with Image.open(BytesIO(data), formats=ACCEPTED_FORMATS) as probe:
                    self._check_size(probe)
                    probe.verify()  # a cheap integrity check; the image must be reopened after
                with Image.open(BytesIO(data), formats=ACCEPTED_FORMATS) as image:
                    self._check_size(image)
                    if image.format == "JPEG":
                        # Decode at a reduced scale: much less memory for a big photo.
                        image.draft("RGB", (MAX_SIDE, MAX_SIDE))
                    image.load()
                    return self._clean_jpeg(image)
        except (Image.DecompressionBombError, Image.DecompressionBombWarning):
            raise _not_a_picture("That picture is too many pixels") from None
        except (UnidentifiedImageError, OSError, SyntaxError, ValueError, EOFError):
            raise _not_a_picture() from None

    @staticmethod
    def _check_size(image: Image.Image) -> None:
        width, height = image.size
        if width < 1 or height < 1 or width * height > MAX_PIXELS:
            raise Image.DecompressionBombError("too many pixels")

    @staticmethod
    def _clean_jpeg(image: Image.Image) -> bytes:
        upright = ImageOps.exif_transpose(image)  # bake the camera's rotation into the pixels
        if upright.mode in ("RGBA", "LA", "PA") or "transparency" in upright.info:
            rgba = upright.convert("RGBA")
            flat = Image.new("RGB", rgba.size, (255, 255, 255))
            flat.paste(rgba, mask=rgba.getchannel("A"))
        else:
            flat = upright.convert("RGB")
        flat.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
        # Pillow's JPEG writer re-adds a few things it finds in `info` (a comment, for one), so
        # empty it, and pass no exif= or icc_profile= either.
        flat.info.clear()
        out = BytesIO()
        flat.save(out, "JPEG", quality=JPEG_QUALITY, optimize=True)
        return out.getvalue()
