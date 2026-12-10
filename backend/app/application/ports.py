"""Ports: the interfaces the use cases depend on. Infrastructure provides the implementations."""

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from app.domain import Event, EventStatus, Principal, Signup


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
        self, event_id: str, title: str, description: str, location: str, date_time: str
    ) -> Event | None:
        """Change only the four editable details. Returns the updated event, or None if it
        doesn't exist."""
        ...

    def delete(self, event_id: str) -> bool:
        """Remove the event. Returns False if it didn't exist."""
        ...

    def anonymise_organiser(self, event_id: str) -> Event | None:
        """Forget who organised the event (id and name). Returns the updated event, or None if it
        doesn't exist."""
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
