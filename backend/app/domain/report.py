"""The Report entity: a littered area someone has spotted. Pure Python."""

from dataclasses import dataclass, field
from enum import StrEnum


class ReportStatus(StrEnum):
    OPEN = "open"
    """Needs a clean-up."""
    PLANNED = "planned"
    """A clean-up has been organised (see `event_id`)."""
    CLEANED = "cleaned"


@dataclass(frozen=True, slots=True)
class Photo:
    photo_id: str
    key: str
    """Where the picture is stored, e.g. `photos/<report_id>/<photo_id>.jpg`. The public URL is
    the photo base URL plus this key."""


@dataclass(frozen=True, slots=True)
class Report:
    report_id: str
    title: str
    description: str
    location: str
    status: ReportStatus
    created_at: str
    """UTC, ISO 8601 with offset, to the second (so strings sort in time order)."""
    photos: tuple[Photo, ...] = field(default_factory=tuple)
    hidden: bool = False
    """Hidden by a moderator: only moderators and the reporter can see it."""
    reporter_id: str | None = None
    """The account that posted it. None once that account has been deleted."""
    reporter_name: str | None = None
    event_id: str | None = None
    """The clean-up organised for this report, while there is one."""
