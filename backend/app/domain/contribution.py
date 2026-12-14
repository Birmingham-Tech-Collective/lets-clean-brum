"""A Contribution: one thing a person has done that counts towards their badges. Pure Python.

Sign-ups are deleted 30 days after a clean-up, so "how many clean-ups has this person done" can't
be worked out later from them. Instead a credit is recorded when something is done, and taken
back if it is undone."""

from dataclasses import dataclass
from enum import StrEnum


class ContributionKind(StrEnum):
    JOINED = "joined"
    """Signed up (signed in, confirmed) to a clean-up that was then marked completed."""
    ORGANISED = "organised"
    """Organised a clean-up that was marked completed. Wins over `joined` for the same one."""
    CLEANED = "cleaned"
    """Marked a littered spot cleaned themselves, with an after photo."""


def event_item(event_id: str) -> str:
    return f"event#{event_id}"


def report_item(report_id: str) -> str:
    return f"report#{report_id}"


@dataclass(frozen=True, slots=True)
class Contribution:
    user_id: str
    item: str
    """What it was for: `event#<event_id>` or `report#<report_id>`. One credit per person per
    item."""
    kind: ContributionKind
    credited_at: str
    """UTC, ISO 8601 with offset."""


@dataclass(frozen=True, slots=True)
class Profile:
    """The counts shown on someone's own page."""

    joined: int = 0
    organised: int = 0
    spots_cleaned: int = 0

    @property
    def cleanups(self) -> int:
        """The one number badges are earned by: everything counted once."""
        return self.joined + self.organised + self.spots_cleaned
