"""The Event entity. Pure Python: no framework or AWS imports."""

from dataclasses import dataclass
from datetime import datetime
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
    organiser_id: str | None = None
    """The account that posted the event. None for events created before accounts existed:
    only moderators can edit those."""
    organiser_name: str | None = None
    report_id: str | None = None
    """The littered-area report this clean-up was organised for, if any."""
    place_id: str | None = None
    """Google's id for the place the location was picked from, if it was picked from the search
    rather than typed. Only used to make the "open in Google Maps" link exact."""
    whatsapp_url: str | None = None
    """An invite link to the organiser's WhatsApp group (https://chat.whatsapp.com/...), if any.
    Shown on the clean-up's public page, so anyone with the page can join."""

    def starts_at(self) -> datetime:
        """When the clean-up starts, as a real (timezone-aware) moment."""
        return datetime.fromisoformat(self.date_time).replace(tzinfo=BIRMINGHAM)

    def has_started(self, now: datetime) -> bool:
        return now >= self.starts_at()
