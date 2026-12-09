"""The Event entity. Pure Python: no framework or AWS imports."""

from dataclasses import dataclass
from enum import StrEnum
from zoneinfo import ZoneInfo

BIRMINGHAM = ZoneInfo("Europe/London")
"""Every clean-up happens in Birmingham, so local times are Europe/London."""


class EventStatus(StrEnum):
    UPCOMING = "upcoming"
    CANCELLED = "cancelled"
    COMPLETED = "completed"


@dataclass(frozen=True, slots=True)
class Event:
    event_id: str
    title: str
    description: str
    location: str
    date_time: str
    """Birmingham wall-clock time, ISO 8601 without an offset: YYYY-MM-DDTHH:MM."""
    status: EventStatus
    created_at: str
    """UTC, ISO 8601 with offset."""
