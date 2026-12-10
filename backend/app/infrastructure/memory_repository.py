"""In-memory EventRepository: the database mock for tests and no-Docker local runs."""

from dataclasses import replace
from threading import Lock

from app.domain import Event, EventStatus, Signup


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

    def list_for_organiser(self, organiser_id: str) -> list[Event]:
        return [e for e in list(self._events.values()) if e.organiser_id == organiser_id]

    def update_status(self, event_id: str, status: EventStatus) -> Event | None:
        with self._lock:
            event = self._events.get(event_id)
            if event is None:
                return None
            updated = replace(event, status=status)
            self._events[event_id] = updated
            return updated

    def update_details(
        self, event_id: str, title: str, description: str, location: str, date_time: str
    ) -> Event | None:
        with self._lock:
            event = self._events.get(event_id)
            if event is None:
                return None
            updated = replace(
                event,
                title=title,
                description=description,
                location=location,
                date_time=date_time,
            )
            self._events[event_id] = updated
            return updated

    def delete(self, event_id: str) -> bool:
        with self._lock:
            return self._events.pop(event_id, None) is not None


class InMemorySignupRepository:
    def __init__(self, signups: list[Signup] | None = None) -> None:
        self._signups: dict[tuple[str, str], Signup] = {
            (s.event_id, s.signup_id): s for s in signups or []
        }
        self._lock = Lock()

    def add(self, signup: Signup) -> None:
        with self._lock:
            self._signups[(signup.event_id, signup.signup_id)] = signup

    def list_for_event(self, event_id: str) -> list[Signup]:
        return sorted(
            (s for s in list(self._signups.values()) if s.event_id == event_id),
            key=lambda s: (s.created_at, s.signup_id),
        )

    def find(self, event_id: str, email: str) -> Signup | None:
        return next((s for s in self.list_for_event(event_id) if s.email == email), None)

    def get_by_token(self, token: str) -> Signup | None:
        return next((s for s in list(self._signups.values()) if s.unsubscribe_token == token), None)

    def list_for_email(self, email: str) -> list[Signup]:
        return [s for s in list(self._signups.values()) if s.email == email]

    def mark_reminded(self, event_id: str, signup_id: str, day: str) -> None:
        with self._lock:
            signup = self._signups.get((event_id, signup_id))
            if signup is not None:
                self._signups[(event_id, signup_id)] = replace(signup, reminded_on=day)

    def delete(self, event_id: str, signup_id: str) -> bool:
        with self._lock:
            return self._signups.pop((event_id, signup_id), None) is not None
