"""In-memory EventRepository: the database mock for tests and no-Docker local runs."""

from threading import Lock

from app.domain import Event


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
