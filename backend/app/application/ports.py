"""Ports: the interfaces the use cases depend on. Infrastructure provides the implementations."""

from datetime import datetime
from typing import Protocol

from app.domain import Event, EventStatus


class EventRepository(Protocol):
    def add(self, event: Event) -> None: ...

    def get(self, event_id: str) -> Event | None: ...

    def list_all(self) -> list[Event]: ...

    def update_status(self, event_id: str, status: EventStatus) -> Event | None:
        """Change only the status. Returns the updated event, or None if it doesn't exist."""
        ...

    def delete(self, event_id: str) -> bool:
        """Remove the event. Returns False if it didn't exist."""
        ...


class Clock(Protocol):
    def now(self) -> datetime:
        """The current time, timezone-aware."""
        ...


class IdGenerator(Protocol):
    def new_id(self) -> str: ...
