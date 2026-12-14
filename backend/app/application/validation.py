"""Input rules for new events."""

import re
import unicodedata
from datetime import datetime

from app.domain import BIRMINGHAM, FieldError

MAX_LENGTHS = {
    "title": 120,
    "description": 2000,
    "location": 200,
    "name": 100,
    "email": 254,
    "note": 500,
}

# Strict on purpose: the address goes straight into an email header, so no commas, semicolons,
# angle brackets, quotes, brackets, whitespace or control characters. ASCII only.
_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
EMAIL_SHAPE = re.compile(rf"[a-z0-9!#$%&'*+/=?^_`{{|}}~.-]+@{_LABEL}(?:\.{_LABEL})+")

# A calendar date and a time of day at least, e.g. 2027-01-09T10:00, optionally with seconds
# and an offset. Date-only, week-date and compact forms are rejected.
DATE_TIME_SHAPE = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}")


# A WhatsApp group invite: https://chat.whatsapp.com/<code>, optionally with a query such as
# ?mode=r_t. Nothing else is accepted, so the link can't point anywhere but a WhatsApp group.
WHATSAPP_SHAPE = re.compile(
    r"https://chat\.whatsapp\.com/[A-Za-z0-9_-]{8,64}(\?[A-Za-z0-9_=&.-]{1,100})?"
)


# Google place ids are letters, digits, hyphens and underscores (e.g. ChIJ...). The shape is
# checked because the id is put into a link.
PLACE_ID_SHAPE = re.compile(r"[A-Za-z0-9_-]{5,300}")


def check_place_id(value: str | None, errors: list[FieldError]) -> str | None:
    """An optional place id. Blank means none."""
    cleaned = (value or "").strip()
    if not cleaned:
        return None
    if not PLACE_ID_SHAPE.fullmatch(cleaned):
        errors.append(FieldError("place_id", "Must be a place id from the location search"))
    return cleaned


def check_whatsapp_url(value: str | None, errors: list[FieldError]) -> str | None:
    """An optional group invite link. Blank means none (None). A link pasted without the
    https:// is accepted and fixed up."""
    cleaned = (value or "").strip()
    if not cleaned:
        return None
    if cleaned.lower().startswith(("chat.whatsapp.com/", "http://chat.whatsapp.com/")):
        cleaned = "https://" + cleaned.split("://", 1)[-1]
    if not WHATSAPP_SHAPE.fullmatch(cleaned):
        errors.append(
            FieldError(
                "whatsapp_url",
                "Must be a WhatsApp group invite link, like https://chat.whatsapp.com/…",
            )
        )
    return cleaned


def check_text(
    field: str, value: str, errors: list[FieldError], max_length: int | None = None
) -> str:
    """`max_length` overrides the usual limit for the field (reports have shorter titles)."""
    limit = max_length or MAX_LENGTHS[field]
    cleaned = value.strip()
    if not cleaned:
        errors.append(FieldError(field, "This field is required"))
    elif len(cleaned) > limit:
        errors.append(FieldError(field, f"Must be {limit} characters or fewer"))
    return cleaned


def check_optional_text(field: str, value: str, errors: list[FieldError]) -> str:
    """Like check_text, but leaving it empty is fine."""
    cleaned = value.strip()
    if len(cleaned) > MAX_LENGTHS[field]:
        errors.append(FieldError(field, f"Must be {MAX_LENGTHS[field]} characters or fewer"))
    return cleaned


def parse_local_date_time(value: str, now: datetime, errors: list[FieldError]) -> str:
    """Parse an ISO 8601 date-time and return it as Birmingham wall-clock time (YYYY-MM-DDTHH:MM).

    A value without an offset is taken to be Birmingham local time. Seconds are dropped, and the
    result must be later than the current minute.
    """
    text = value.strip()
    try:
        if not DATE_TIME_SHAPE.match(text):
            raise ValueError(text)
        parsed = datetime.fromisoformat(text)
        local = (
            parsed.astimezone(BIRMINGHAM) if parsed.tzinfo else parsed.replace(tzinfo=BIRMINGHAM)
        )
    except (ValueError, OverflowError):
        errors.append(FieldError("date_time", "Must be a valid date and time"))
        return value
    local = local.replace(second=0, microsecond=0)
    if local <= now.astimezone(BIRMINGHAM).replace(second=0, microsecond=0):
        errors.append(FieldError("date_time", "Must be in the future"))
    return local.replace(tzinfo=None).isoformat(timespec="minutes")


def check_email(value: str, errors: list[FieldError]) -> str:
    """Trim and lower-case an email address, so the same person always matches."""
    found: list[FieldError] = []
    cleaned = check_text("email", value, found).lower()
    if not found and not EMAIL_SHAPE.fullmatch(cleaned):
        found.append(FieldError("email", "Must be a valid email address"))
    errors.extend(found)
    return cleaned


def check_name(value: str, errors: list[FieldError]) -> str:
    """Like any text, but control and invisible characters are dropped first: the name is
    written into emails, where a newline could fake extra lines."""
    visible = "".join(c if c.isprintable() or c == " " else " " for c in value)
    visible = "".join(c for c in visible if unicodedata.category(c)[0] != "C")
    return check_text("name", " ".join(visible.split()), errors)
