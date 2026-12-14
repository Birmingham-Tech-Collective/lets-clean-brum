"""Ports: the interfaces the use cases depend on. Infrastructure provides the implementations."""

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from app.domain import (
    Contribution,
    Event,
    EventStatus,
    Photo,
    Principal,
    Report,
    ReportStatus,
    Signup,
)


class EventRepository(Protocol):
    def add(self, event: Event) -> None: ...

    def get(self, event_id: str) -> Event | None: ...

    def list_all(self) -> list[Event]: ...

    def list_for_organiser(self, organiser_id: str) -> list[Event]:
        """Every event posted by this account."""
        ...

    def update_status(self, event_id: str, status: EventStatus) -> Event | None:
        """Change only the status. Returns the updated event, or None if it doesn't exist."""
        ...

    def update_details(
        self,
        event_id: str,
        title: str,
        description: str,
        location: str,
        date_time: str,
        whatsapp_url: str | None,
        place_id: str | None,
    ) -> Event | None:
        """Change only the editable details (None for `whatsapp_url` or `place_id` removes it).
        Returns the updated event, or None if it doesn't exist."""
        ...

    def delete(self, event_id: str) -> bool:
        """Remove the event. Returns False if it didn't exist."""
        ...

    def anonymise_organiser(self, event_id: str) -> Event | None:
        """Forget who organised the event (id and name). Returns the updated event, or None if it
        doesn't exist."""
        ...

    def clear_report(self, event_id: str) -> None:
        """Forget which report the event was organised for (the report has been deleted)."""
        ...


class ReportRepository(Protocol):
    def add(self, report: Report) -> None: ...

    def get(self, report_id: str) -> Report | None: ...

    def list_all(self) -> list[Report]:
        """Every report, hidden ones included, in no particular order."""
        ...

    def list_for_reporter(self, reporter_id: str) -> list[Report]:
        """Every report this account posted, newest first."""
        ...

    def update_details(
        self, report_id: str, title: str, description: str, location: str, place_id: str | None
    ) -> Report | None:
        """Change only the editable details (None for `place_id` removes it). None if the
        report doesn't exist."""
        ...

    def update_moderation(
        self,
        before: Report,
        hidden: bool | None = None,
        status: ReportStatus | None = None,
    ) -> Report | None:
        """Change only what is given (`None` leaves it alone), and only if the report still has
        the `hidden`, `status` and `event_id` it had in `before`. Setting the status to open also
        unlinks the clean-up. Returns None if the report is gone or has changed meanwhile, so a
        slow moderator can't overwrite someone's claim."""
        ...

    def set_photos(self, report_id: str, photos: tuple[Photo, ...]) -> Report | None: ...

    def set_after_photos(self, report_id: str, photos: tuple[Photo, ...]) -> Report | None: ...

    def set_resolution(
        self,
        before: Report,
        status: ReportStatus,
        after_photos: tuple[Photo, ...],
        note: str | None,
        resolved_at: str | None,
    ) -> Report | None:
        """Mark it cleaned (with its after photos, note and time) or take that back (no photos:
        the three are removed). The clean-up link is dropped either way. Only if the report still
        has the status and clean-up it had in `before`; None if it has changed or is gone."""
        ...

    def delete(self, report_id: str) -> bool:
        """Remove the report. Returns False if it didn't exist."""
        ...

    def claim_for_event(self, report_id: str, event_id: str) -> bool:
        """Atomically link a clean-up to the report, but only while it is open and not hidden.
        The report becomes `planned`. Returns False if it wasn't, so two organisers can't both
        take the same report."""
        ...

    def update_link(self, report_id: str, event_id: str, status: ReportStatus) -> Report | None:
        """Change the status of a report that is linked to this event (and only then; otherwise
        nothing changes and None comes back). `open` also unlinks the event."""
        ...

    def anonymise_reporter(self, report_id: str) -> Report | None:
        """Forget who posted the report (id and name). None if it doesn't exist."""
        ...


class DailyQuota(Protocol):
    """Counts things people do (uploads, reports) per person per day."""

    def try_consume(self, user_id: str, day: str, limit: int) -> bool:
        """Count one use for this account under `day` (a name plus a UTC date, such as
        `photos#2027-01-04`). Returns False, and counts nothing, if they've already used `limit`.
        Atomic, so simultaneous requests can't all slip under the limit. Deleting what was made
        doesn't give a use back."""
        ...


@dataclass(frozen=True, slots=True)
class PlaceSuggestion:
    """One result of searching for a place while someone types a location."""

    place_id: str
    text: str
    """The whole place as one line, e.g. "Cannon Hill Park, Edgbaston Rd, Birmingham, UK"."""
    main_text: str
    secondary_text: str


class PlaceSearch(Protocol):
    def autocomplete(self, text: str) -> list[PlaceSuggestion]:
        """Places that match what has been typed so far. Raises PlaceSearchUnavailable if
        searching isn't set up or the provider fails."""
        ...


class ImageProcessor(Protocol):
    def process(self, data: bytes) -> bytes:
        """Check that `data` is a JPEG, PNG or WebP picture of a sensible size and return a clean
        JPEG: re-encoded, at most 1600 pixels either way, with no metadata (no GPS, camera or
        date details). Raises InvalidEvent (field `file`) if it isn't an acceptable picture."""
        ...


class PhotoStorage(Protocol):
    """Where pictures live. A new upload is "staged" under its owner's id; attaching it to a
    report moves it to its permanent key, which is the only place it is ever public."""

    def stage(self, photo_id: str, data: bytes, owner_id: str) -> None: ...

    def staged_owner(self, photo_id: str) -> str | None:
        """Who uploaded the staged photo, or None if there is no such staged photo."""
        ...

    def publish(self, photo_id: str, key: str) -> bool:
        """Move the staged photo to `key`. Returns False if it was no longer staged (already used,
        or cleared away), so a photo can't end up on two reports."""
        ...

    def delete(self, key: str) -> None:
        """Remove a stored picture. Succeeds if it's already gone."""
        ...

    def read(self, key: str) -> bytes | None:
        """The bytes of a stored picture, or None. Only the local and in-memory storage serve
        pictures through the API; in AWS they come straight from the CDN."""
        ...


class SignupRepository(Protocol):
    def add(self, signup: Signup) -> None:
        """Write the sign-up, replacing any with the same id."""
        ...

    def create(self, signup: Signup) -> bool:
        """Write the sign-up only if none with that id exists. Returns False if one did, so two
        simultaneous requests can't both create it."""
        ...

    def list_for_event(self, event_id: str) -> list[Signup]: ...

    def find(self, event_id: str, email: str) -> Signup | None:
        """The sign-up for this event with this (lower-cased) email, if any."""
        ...

    def get_by_token(self, token: str) -> Signup | None: ...

    def list_for_email(self, email: str) -> list[Signup]:
        """Every sign-up made with this (lower-cased) email, for any event."""
        ...

    def list_for_user(self, user_id: str) -> list[Signup]:
        """Every sign-up made by this account, for any event, whatever email it used."""
        ...

    def confirm(
        self, event_id: str, signup_id: str, expires_at: int | None = None
    ) -> Signup | None:
        """Mark confirmed and replace the expiry with `expires_at` (None clears it). None if the
        sign-up no longer exists."""
        ...

    def set_expiry(self, event_id: str, signup_id: str, expires_at: int) -> None:
        """Change when the sign-up is dropped. Does nothing if it no longer exists."""
        ...

    def mark_confirmation_sent(self, event_id: str, signup_id: str, at: str) -> None: ...

    def claim_reminder(self, event_id: str, signup_id: str, day: str) -> bool:
        """Atomically record that today's reminder is being sent. Returns False if it was already
        claimed for `day` (or the sign-up has gone), so only one caller ever sends it."""
        ...

    def release_reminder(self, event_id: str, signup_id: str, day: str) -> None:
        """Undo claim_reminder after a failed send, so a later run can try again."""
        ...

    def delete_for_event(self, event_id: str) -> None:
        """Remove every sign-up for the event."""
        ...

    def delete(self, event_id: str, signup_id: str) -> bool:
        """Remove the sign-up. Returns False if it didn't exist."""
        ...


class ContributionRepository(Protocol):
    """The credits that count towards each person's badges (see app/domain/contribution.py)."""

    def credit(self, contribution: Contribution) -> None:
        """Record the credit, replacing any this person already has for the same item, so
        crediting again is harmless."""
        ...

    def withdraw(self, item: str) -> None:
        """Take back every credit for this item, whoever has it. Succeeds if there are none."""
        ...

    def for_user(self, user_id: str) -> list[Contribution]:
        """Every credit this person has, in no particular order."""
        ...

    def delete_user(self, user_id: str) -> None:
        """Forget every credit this person has (their account is being deleted)."""
        ...


class AccountDirectory(Protocol):
    """Where accounts live (Amazon Cognito in AWS)."""

    def delete_user(self, username: str) -> None:
        """Remove the account so it can no longer sign in. Succeeds if it's already gone, so a
        retry after a partial failure is safe."""
        ...


class TokenVerifier(Protocol):
    def verify(self, token: str) -> Principal:
        """Check a bearer token. Raises NotAuthenticated if it isn't valid."""
        ...


@dataclass(frozen=True, slots=True)
class Email:
    to: str
    subject: str
    text: str
    html: str


class Notifier(Protocol):
    def send(self, email: Email) -> None:
        """Deliver one email. May raise if delivery fails; callers decide how much that matters."""
        ...


class Clock(Protocol):
    def now(self) -> datetime:
        """The current time, timezone-aware."""
        ...


class IdGenerator(Protocol):
    def new_id(self) -> str: ...

    def new_token(self) -> str:
        """An unguessable string, for links that act as a password (e.g. unsubscribe)."""
        ...
