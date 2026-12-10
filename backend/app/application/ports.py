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


class SignupRepository(Protocol):
    def add(self, signup: Signup) -> None: ...

    def list_for_event(self, event_id: str) -> list[Signup]: ...

    def find(self, event_id: str, email: str) -> Signup | None:
        """The sign-up for this event with this (lower-cased) email, if any."""
        ...

    def get_by_token(self, token: str) -> Signup | None: ...

    def list_for_email(self, email: str) -> list[Signup]:
        """Every sign-up made with this (lower-cased) email, for any event."""
        ...

    def mark_reminded(self, event_id: str, signup_id: str, day: str) -> None:
        """Record that the "happening today" email went out on `day` (YYYY-MM-DD)."""
        ...

    def delete(self, event_id: str, signup_id: str) -> bool:
        """Remove the sign-up. Returns False if it didn't exist."""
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
