"""Turns an uploaded picture into a clean, small JPEG, using Pillow."""

import logging
from io import BytesIO

from PIL import Image, UnidentifiedImageError

from app.domain import FieldError, InvalidEvent

logger = logging.getLogger(__name__)

ACCEPTED_FORMATS = ("JPEG", "PNG", "WEBP")
MAX_PIXELS = 16_000_000
"""16 megapixels: a full-resolution phone photo is fine, anything bigger is refused from its
header, before a single pixel is decoded (a tiny file can claim to be billions of pixels). The
web app sends at most 1600 pixels across, so this only matters for other clients. It also bounds
the memory a request can use: see Docs/spec.md for the measured peak."""
MAX_SIDE = 1600
JPEG_QUALITY = 82

# Our check (from the header, right after opening) is the one that counts. Pillow's own would only
# warn between one and two times the limit, so it is switched off rather than doubled up.
Image.MAX_IMAGE_PIXELS = None

# EXIF orientation values and what undoes them.
UPRIGHT = {
    2: Image.Transpose.FLIP_LEFT_RIGHT,
    3: Image.Transpose.ROTATE_180,
    4: Image.Transpose.FLIP_TOP_BOTTOM,
    5: Image.Transpose.TRANSPOSE,
    6: Image.Transpose.ROTATE_270,
    7: Image.Transpose.TRANSVERSE,
    8: Image.Transpose.ROTATE_90,
}
SIXTEEN_BIT_MODES = ("I", "I;16", "I;16L", "I;16B", "I;16N")


def _not_a_picture(message: str = "Must be a JPEG, PNG or WebP picture") -> InvalidEvent:
    return InvalidEvent([FieldError("file", message)])


def _too_big() -> InvalidEvent:
    return _not_a_picture(
        f"That picture is too big: it can have at most {MAX_PIXELS // 1_000_000} megapixels"
    )


class PillowImageProcessor:
    """What comes out is always a freshly encoded JPEG. Because it is written from the pixels
    alone, nothing from the original survives: no EXIF (GPS position, camera, time taken), no
    XMP or IPTC, no embedded colour profile, no comments, and nothing hidden after the end of
    the picture.

    Memory is the other concern, as the API runs in a small Lambda: the size is checked from the
    header, JPEGs are decoded at reduced scale, and the picture is shrunk to 1600 pixels before
    any further conversion, so only the one decode is ever full size."""

    def process(self, data: bytes) -> bytes:
        try:
            # The format is decided from the file's contents, never from its name or content
            # type, and only these three decoders are ever tried.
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
            raise _too_big() from None
        except MemoryError:
            raise
        except UnidentifiedImageError:
            raise _not_a_picture() from None
        except Exception as error:
            # Decoders occasionally raise odd errors on crafted files (struct.error, TypeError,
            # ZeroDivisionError...). Any of them means "not a picture we can use". Log the kind of
            # error, never the bytes.
            logger.warning("Refused an upload that failed to decode: %s", type(error).__name__)
            raise _not_a_picture() from None

    @staticmethod
    def _check_size(image: Image.Image) -> None:
        width, height = image.size
        if width < 1 or height < 1:
            raise _not_a_picture()
        if width * height > MAX_PIXELS:
            raise Image.DecompressionBombError("too many pixels")

    @staticmethod
    def _clean_jpeg(image: Image.Image) -> bytes:
        work: Image.Image = image
        if work.mode in SIXTEEN_BIT_MODES:
            # Scale 16-bit samples down to 8 (a plain convert would clip them to white).
            work = work.point(lambda value: value * (1 / 256)).convert("L")
        elif work.mode in ("P", "PA"):
            work = work.convert(
                "RGBA" if "transparency" in work.info or work.mode == "PA" else "RGB"
            )
        elif work.mode in ("LA", "La", "RGBa"):
            work = work.convert("RGBA")
        elif work.mode not in ("RGB", "RGBA", "L"):
            work = work.convert("RGB")  # CMYK and the like
        # Shrink first: everything below then works on at most 1600 x 1600 pixels.
        work.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
        orientation = image.getexif().get(0x0112, 1)  # read before the info is dropped
        if work.mode == "RGBA":
            flat = Image.new("RGB", work.size, (255, 255, 255))
            flat.paste(work, mask=work.getchannel("A"))
            work = flat
        elif work.mode != "RGB":
            work = work.convert("RGB")
        if orientation in UPRIGHT:
            # Bake the camera's rotation into the pixels (the tag itself is never written).
            work = work.transpose(UPRIGHT[orientation])
        # Pillow's JPEG writer re-adds a few things it finds in `info` (a comment, for one), so
        # empty it, and pass no exif= or icc_profile= either.
        work.info.clear()
        out = BytesIO()
        work.save(out, "JPEG", quality=JPEG_QUALITY, optimize=True)
        return out.getvalue()
