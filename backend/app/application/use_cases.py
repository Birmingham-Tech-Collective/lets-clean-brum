"""Use cases. Each one is a small class wired with the ports it needs."""

import logging
from dataclasses import dataclass
from datetime import UTC

from app.application.notifications import AttendeeNotifications, Change, format_when
from app.application.permissions import can_edit_details, can_set_status, require_moderator
from app.application.ports import (
    Clock,
    EventRepository,
    IdGenerator,
    SignupRepository,
)
from app.application.validation import check_email, check_text, parse_local_date_time
from app.domain import (
    BIRMINGHAM,
    Event,
    EventNotFound,
    EventStatus,
    FieldError,
    InvalidEvent,
    NotAllowed,
    Principal,
    Signup,
    SignupNotFound,
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class NewEvent:
    title: str
    description: str
    location: str
    date_time: str


@dataclass(frozen=True, slots=True)
class EventChanges:
    """The details to change. None means leave that field as it is."""

    title: str | None = None
    description: str | None = None
    location: str | None = None
    date_time: str | None = None


class CreateEvent:
    def __init__(self, repository: EventRepository, clock: Clock, ids: IdGenerator) -> None:
        self._repository = repository
        self._clock = clock
        self._ids = ids

    def execute(self, new: NewEvent, principal: Principal) -> Event:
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
            organiser_id=principal.user_id,
            organiser_name=principal.name,
        )
        self._repository.add(event)
        return event


class ListEvents:
    def __init__(self, repository: EventRepository) -> None:
        self._repository = repository

    def execute(self) -> list[Event]:
        """All events, soonest first."""
        return sorted(self._repository.list_all(), key=lambda e: (e.date_time, e.created_at))


class ListMyEvents:
    """The events the signed-in user organised, soonest first."""

    def __init__(self, repository: EventRepository) -> None:
        self._repository = repository

    def execute(self, principal: Principal) -> list[Event]:
        events = self._repository.list_for_organiser(principal.user_id)
        return sorted(events, key=lambda e: (e.date_time, e.created_at))


class UpdateEventDetails:
    """The organiser or a moderator can fix the title, description, location or date and time.
    Anyone signed up is emailed what changed."""

    def __init__(
        self,
        repository: EventRepository,
        notifications: AttendeeNotifications,
        clock: Clock,
    ) -> None:
        self._repository = repository
        self._notifications = notifications
        self._clock = clock

    def execute(self, event_id: str, changes: EventChanges, principal: Principal) -> Event:
        event = self._repository.get(event_id)
        if event is None:
            raise EventNotFound(event_id)
        if not can_edit_details(event, principal):
            raise NotAllowed("Only the organiser or a moderator can edit this clean-up")

        errors: list[FieldError] = []
        title = event.title
        description = event.description
        location = event.location
        date_time = event.date_time
        if changes.title is not None:
            title = check_text("title", changes.title, errors)
        if changes.description is not None:
            description = check_text("description", changes.description, errors)
        if changes.location is not None:
            location = check_text("location", changes.location, errors)
        if changes.date_time is not None:
            date_errors: list[FieldError] = []
            parsed = parse_local_date_time(changes.date_time, self._clock.now(), date_errors)
            # Re-sending the stored time is fine even if it has passed; only a new time must be
            # in the future.
            if parsed != event.date_time:
                errors.extend(date_errors)
            date_time = parsed
        if errors:
            raise InvalidEvent(errors)

        changed = [
            Change(label, old, new)
            for label, old, new in (
                ("Title", event.title, title),
                ("Description", event.description, description),
                ("Location", event.location, location),
                ("When", format_when(event.date_time), format_when(date_time)),
            )
            if old != new
        ]
        if not changed:
            return event

        updated = self._repository.update_details(event_id, title, description, location, date_time)
        if updated is None:
            raise EventNotFound(event_id)
        if updated.status is EventStatus.UPCOMING:
            self._notifications.event_updated(updated, changed)
        return updated


class UpdateEventStatus:
    """Moderators can move an event between any of the statuses, e.g. to undo a mistake.
    An organiser can cancel their own event. Anyone signed up is emailed when the status
    changes."""

    def __init__(self, repository: EventRepository, notifications: AttendeeNotifications) -> None:
        self._repository = repository
        self._notifications = notifications

    def execute(self, event_id: str, status: str, principal: Principal) -> Event:
        try:
            new_status = EventStatus(status)
        except ValueError:
            allowed = ", ".join(s.value for s in EventStatus)
            raise InvalidEvent([FieldError("status", f"Must be one of: {allowed}")]) from None
        event = self._repository.get(event_id)
        if event is None:
            raise EventNotFound(event_id)
        if not can_set_status(event, principal, new_status):
            raise NotAllowed("You can't change this clean-up's status")
        if event.status is new_status:
            return event
        updated = self._repository.update_status(event_id, new_status)
        if updated is None:
            raise EventNotFound(event_id)
        if new_status is EventStatus.CANCELLED:
            self._notifications.event_cancelled(updated)
        elif new_status is EventStatus.UPCOMING:
            # Completing an event isn't news; reopening one is.
            self._notifications.event_updated(
                updated, [Change("Status", event.status.value, new_status.value)]
            )
        return updated


class DeleteEvent:
    """Moderators remove spam and duplicates. Deleting is permanent: anyone still signed up to an
    upcoming event is told it's cancelled, then their sign-ups are removed too."""

    def __init__(
        self,
        repository: EventRepository,
        signups: SignupRepository,
        notifications: AttendeeNotifications,
    ) -> None:
        self._repository = repository
        self._signups = signups
        self._notifications = notifications

    def execute(self, event_id: str, principal: Principal) -> None:
        require_moderator(principal)
        event = self._repository.get(event_id)
        if event is None:
            raise EventNotFound(event_id)
        if event.status is EventStatus.UPCOMING:
            self._notifications.event_cancelled(event)
        if not self._repository.delete(event_id):
            raise EventNotFound(event_id)
        for signup in self._signups.list_for_event(event_id):
            self._signups.delete(event_id, signup.signup_id)


class GetEvent:
    def __init__(self, repository: EventRepository) -> None:
        self._repository = repository

    def execute(self, event_id: str) -> Event:
        event = self._repository.get(event_id)
        if event is None:
            raise EventNotFound(event_id)
        return event


@dataclass(frozen=True, slots=True)
class NewSignup:
    """What a guest types in. Signed-in users can leave both out: the token supplies them."""

    name: str | None = None
    email: str | None = None


class SignUp:
    """Say you're coming. Guests give a name and email; signed-in users use their account's.
    Signing up twice with the same email just returns the first sign-up."""

    def __init__(
        self,
        repository: EventRepository,
        signups: SignupRepository,
        clock: Clock,
        ids: IdGenerator,
    ) -> None:
        self._repository = repository
        self._signups = signups
        self._clock = clock
        self._ids = ids

    def execute(self, event_id: str, new: NewSignup, principal: Principal | None) -> Signup:
        event = self._repository.get(event_id)
        if event is None:
            raise EventNotFound(event_id)
        if event.status is not EventStatus.UPCOMING:
            raise InvalidEvent([FieldError("event", "This clean-up isn't open for sign-ups")])

        errors: list[FieldError] = []
        name = check_text("name", (principal.name if principal else None) or new.name or "", errors)
        email = check_email((principal.email if principal else None) or new.email or "", errors)
        if errors:
            raise InvalidEvent(errors)

        existing = self._signups.find(event_id, email)
        if existing is not None:
            return existing
        signup = Signup(
            signup_id=self._ids.new_id(),
            event_id=event_id,
            name=name,
            email=email,
            user_id=principal.user_id if principal else None,
            created_at=self._clock.now().astimezone(UTC).isoformat(timespec="seconds"),
            unsubscribe_token=self._ids.new_token(),
        )
        self._signups.add(signup)
        return signup


class CountSignups:
    def __init__(self, repository: EventRepository, signups: SignupRepository) -> None:
        self._repository = repository
        self._signups = signups

    def execute(self, event_id: str) -> int:
        if self._repository.get(event_id) is None:
            raise EventNotFound(event_id)
        return len(self._signups.list_for_event(event_id))


class Unsubscribe:
    """Cancel one sign-up using the secret link from an email. No account needed."""

    def __init__(self, repository: EventRepository, signups: SignupRepository) -> None:
        self._repository = repository
        self._signups = signups

    def execute(self, token: str) -> tuple[Signup, Event | None]:
        """Returns the removed sign-up and its event (None if the event has since gone)."""
        signup = self._signups.get_by_token(token)
        if signup is None:
            raise SignupNotFound(token)
        self._signups.delete(signup.event_id, signup.signup_id)
        return signup, self._repository.get(signup.event_id)


class ListMySignups:
    """The clean-ups the signed-in user has signed up to, soonest first."""

    def __init__(self, repository: EventRepository, signups: SignupRepository) -> None:
        self._repository = repository
        self._signups = signups

    def execute(self, principal: Principal) -> list[tuple[Signup, Event]]:
        rows: list[tuple[Signup, Event]] = []
        for signup in self._signups.list_for_email(principal.email.lower()):
            event = self._repository.get(signup.event_id)
            if event is not None:
                rows.append((signup, event))
        return sorted(rows, key=lambda row: (row[1].date_time, row[1].created_at))


class SendTodayReminders:
    """The morning job: email everyone signed up to an upcoming clean-up that is today.
    Safe to run twice in a day: each sign-up is only reminded once per date."""

    def __init__(
        self,
        repository: EventRepository,
        signups: SignupRepository,
        notifications: AttendeeNotifications,
        clock: Clock,
    ) -> None:
        self._repository = repository
        self._signups = signups
        self._notifications = notifications
        self._clock = clock

    def execute(self) -> int:
        """Returns how many emails were sent."""
        today = self._clock.now().astimezone(BIRMINGHAM).date().isoformat()
        sent = 0
        for event in self._repository.list_all():
            if event.status is not EventStatus.UPCOMING or event.date_time[:10] != today:
                continue
            for signup in self._signups.list_for_event(event.event_id):
                if signup.reminded_on == today:
                    continue
                try:
                    self._notifications.happening_today(event, signup)
                except Exception:
                    # Left unmarked, so a re-run today tries again.
                    logger.exception("Couldn't remind %s about %s", signup.email, event.event_id)
                    continue
                self._signups.mark_reminded(event.event_id, signup.signup_id, today)
                sent += 1
        return sent
