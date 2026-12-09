"""Input rules for new events."""

import re
from datetime import datetime

from app.domain import BIRMINGHAM, FieldError

MAX_LENGTHS = {"title": 120, "description": 2000, "location": 200}

# A calendar date and a time of day at least, e.g. 2027-01-09T10:00, optionally with seconds
# and an offset. Date-only, week-date and compact forms are rejected.
DATE_TIME_SHAPE = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}")


def check_text(field: str, value: str, errors: list[FieldError]) -> str:
    cleaned = value.strip()
    if not cleaned:
        errors.append(FieldError(field, "This field is required"))
    elif len(cleaned) > MAX_LENGTHS[field]:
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
