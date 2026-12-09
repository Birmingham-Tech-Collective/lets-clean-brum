"""Ports: the interfaces the use cases depend on. Infrastructure provides the implementations."""

from datetime import datetime
from typing import Protocol

from app.domain import Event


class EventRepository(Protocol):
    def add(self, event: Event) -> None: ...

    def get(self, event_id: str) -> Event | None: ...

    def list_all(self) -> list[Event]: ...


class Clock(Protocol):
    def now(self) -> datetime:
        """The current time, timezone-aware."""
        ...


class IdGenerator(Protocol):
    def new_id(self) -> str: ...
