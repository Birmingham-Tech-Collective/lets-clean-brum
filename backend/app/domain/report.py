"""The Report entity: a littered area someone has spotted. Pure Python."""

import re
from dataclasses import dataclass, field
from enum import StrEnum

REPORT_ID_SHAPE = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,63}")
"""What a report id looks like (ours are UUIDs). Anything else can't be a report, which also keeps
the table's other items (the upload counters, `quota#...`) out of reach of the routes."""


def staged_key(photo_id: str) -> str:
    """Where an upload waits, private, until a report claims it."""
    return f"staged/{photo_id}.jpg"


def photo_key(report_id: str, photo_id: str) -> str:
    """Where a photo attached to a report lives, and so its public address (the CDN serves
    `photos/*`)."""
    return f"photos/{report_id}/{photo_id}.jpg"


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
    place_id: str | None = None
    """Google's id for the place `location` was picked from, if it was picked rather than typed."""
    after_photos: tuple[Photo, ...] = field(default_factory=tuple)
    """Pictures of the spot after it was cleaned, added when the report was marked as cleaned."""
    resolved_at: str | None = None
    """When it was marked as cleaned by hand (UTC, to the second). None for one a moderator or a
    completed clean-up set to cleaned."""
    resolution_note: str | None = None
    """What the person who cleaned it said about it. Optional."""
