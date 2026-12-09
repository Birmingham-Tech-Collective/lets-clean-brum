"""Input rules for new events."""

from datetime import datetime
from zoneinfo import ZoneInfo

from app.domain import FieldError

BIRMINGHAM = ZoneInfo("Europe/London")

MAX_LENGTHS = {"title": 120, "description": 2000, "location": 200}


def check_text(field: str, value: str, errors: list[FieldError]) -> str:
    cleaned = value.strip()
    if not cleaned:
        errors.append(FieldError(field, "This field is required"))
    elif len(cleaned) > MAX_LENGTHS[field]:
        errors.append(FieldError(field, f"Must be {MAX_LENGTHS[field]} characters or fewer"))
    return cleaned


def parse_local_date_time(value: str, now: datetime, errors: list[FieldError]) -> str:
    """Parse an ISO 8601 date-time and return it as Birmingham wall-clock time (YYYY-MM-DDTHH:MM).

    A value without an offset is taken to be Birmingham local time. It must be in the future.
    """
    try:
        parsed = datetime.fromisoformat(value.strip())
    except ValueError:
        errors.append(FieldError("date_time", "Must be a valid date and time"))
        return value
    local = parsed.astimezone(BIRMINGHAM) if parsed.tzinfo else parsed.replace(tzinfo=BIRMINGHAM)
    if local <= now:
        errors.append(FieldError("date_time", "Must be in the future"))
    return local.replace(tzinfo=None).isoformat(timespec="minutes")
