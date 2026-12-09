"""In-memory EventRepository: the database mock for tests and no-Docker local runs."""

from dataclasses import replace
from threading import Lock

from app.domain import Event, EventStatus


class InMemoryEventRepository:
    def __init__(self, events: list[Event] | None = None) -> None:
        self._events: dict[str, Event] = {e.event_id: e for e in events or []}
        self._lock = Lock()

    def add(self, event: Event) -> None:
        with self._lock:
            self._events[event.event_id] = event

    def get(self, event_id: str) -> Event | None:
        return self._events.get(event_id)

    def list_all(self) -> list[Event]:
        return list(self._events.values())

    def update_status(self, event_id: str, status: EventStatus) -> Event | None:
        with self._lock:
            event = self._events.get(event_id)
            if event is None:
                return None
            updated = replace(event, status=status)
            self._events[event_id] = updated
            return updated

    def delete(self, event_id: str) -> bool:
        with self._lock:
            return self._events.pop(event_id, None) is not None
