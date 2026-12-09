"""Use cases. Each one is a small class wired with the ports it needs."""

from dataclasses import dataclass
from datetime import UTC

from app.application.ports import Clock, EventRepository, IdGenerator
from app.application.validation import check_text, parse_local_date_time
from app.domain import Event, EventNotFound, EventStatus, FieldError, InvalidEvent


@dataclass(frozen=True, slots=True)
class NewEvent:
    title: str
    description: str
    location: str
    date_time: str


class CreateEvent:
    def __init__(self, repository: EventRepository, clock: Clock, ids: IdGenerator) -> None:
        self._repository = repository
        self._clock = clock
        self._ids = ids

    def execute(self, new: NewEvent) -> Event:
        errors: list[FieldError] = []
        now = self._clock.now()
        title = check_text("title", new.title, errors)
        description = check_text("description", new.description, errors)
        location = check_text("location", new.location, errors)
        date_time = parse_local_date_time(new.date_time, now, errors)
        if errors:
            raise InvalidEvent(errors)

        event = Event(
            event_id=self._ids.new_id(),
            title=title,
            description=description,
            location=location,
            date_time=date_time,
            status=EventStatus.UPCOMING,
            created_at=now.astimezone(UTC).isoformat(timespec="seconds"),
        )
        self._repository.add(event)
        return event


class ListEvents:
    def __init__(self, repository: EventRepository) -> None:
        self._repository = repository

    def execute(self) -> list[Event]:
        """All events, soonest first."""
        return sorted(self._repository.list_all(), key=lambda e: (e.date_time, e.created_at))


class UpdateEventStatus:
    """Moderators can move an event between any of the statuses, e.g. to undo a mistake.
    Only the status changes: everything else stays as the organiser submitted it."""

    def __init__(self, repository: EventRepository) -> None:
        self._repository = repository

    def execute(self, event_id: str, status: str) -> Event:
        try:
            new_status = EventStatus(status)
        except ValueError:
            allowed = ", ".join(s.value for s in EventStatus)
            raise InvalidEvent([FieldError("status", f"Must be one of: {allowed}")]) from None
        event = self._repository.update_status(event_id, new_status)
        if event is None:
            raise EventNotFound(event_id)
        return event


class DeleteEvent:
    """Moderators remove spam and duplicates. Deleting is permanent."""

    def __init__(self, repository: EventRepository) -> None:
        self._repository = repository

    def execute(self, event_id: str) -> None:
        if not self._repository.delete(event_id):
            raise EventNotFound(event_id)


class GetEvent:
    def __init__(self, repository: EventRepository) -> None:
        self._repository = repository

    def execute(self, event_id: str) -> Event:
        event = self._repository.get(event_id)
        if event is None:
            raise EventNotFound(event_id)
        return event
