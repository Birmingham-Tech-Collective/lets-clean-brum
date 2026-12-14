"""Use cases. Each one is a small class wired with the ports it needs."""

import logging
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from app.application.contributions import Credits
from app.application.notifications import AttendeeNotifications, Change, format_when
from app.application.permissions import (
    can_edit_details,
    can_set_status,
    can_view_attendees,
    is_organiser,
    require_moderator,
)
from app.application.ports import (
    AccountDirectory,
    Clock,
    DailyQuota,
    EventRepository,
    IdGenerator,
    PlaceSearch,
    PlaceSuggestion,
    ReportRepository,
    SignupRepository,
)
from app.application.report_use_cases import ReportLinks
from app.application.validation import (
    check_email,
    check_name,
    check_optional_text,
    check_place_id,
    check_text,
    check_whatsapp_url,
    parse_local_date_time,
)
from app.domain import (
    BIRMINGHAM,
    Event,
    EventNotFound,
    EventNotUpcoming,
    EventStatus,
    FieldError,
    InvalidEvent,
    NotAllowed,
    Principal,
    Signup,
    SignupNotFound,
    TooManyRequests,
    signup_id_for,
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class NewEvent:
    title: str
    description: str
    location: str
    date_time: str
    report_id: str | None = None
    """Organise this clean-up for a littered-area report, which must be open and not hidden."""
    whatsapp_url: str | None = None
    """Optional invite link to a WhatsApp group for the people coming."""
    place_id: str | None = None
    """The place picked from the location search, if the location came from there."""


@dataclass(frozen=True, slots=True)
class EventChanges:
    """The details to change. None means leave that field as it is."""

    title: str | None = None
    description: str | None = None
    location: str | None = None
    date_time: str | None = None
    whatsapp_url: str | None = None
    """A new invite link, or "" to take the link off."""
    place_id: str | None = None
    """The place picked from the search for the new location. Changing the location without it
    forgets the old one, since the id would no longer match; "" forgets it without a change."""


class CreateEvent:
    def __init__(
        self, repository: EventRepository, clock: Clock, ids: IdGenerator, links: ReportLinks
    ) -> None:
        self._repository = repository
        self._clock = clock
        self._ids = ids
        self._links = links

    def execute(self, new: NewEvent, principal: Principal) -> Event:
        errors: list[FieldError] = []
        now = self._clock.now()
        title = check_text("title", new.title, errors)
        description = check_optional_text("description", new.description, errors)
        location = check_text("location", new.location, errors)
        date_time = parse_local_date_time(new.date_time, now, errors)
        whatsapp_url = check_whatsapp_url(new.whatsapp_url, errors)
        place_id = check_place_id(new.place_id, errors)
        if errors:
            raise InvalidEvent(errors)

        event_id = self._ids.new_id()
        if new.report_id is not None and not self._links.claim(new.report_id, event_id):
            # Not there, hidden, or already taken: the caller doesn't need to know which.
            raise InvalidEvent([FieldError("report_id", "This report isn't open for a clean-up")])

        event = Event(
            event_id=event_id,
            title=title,
            description=description,
            location=location,
            date_time=date_time,
            status=EventStatus.UPCOMING,
            created_at=now.astimezone(UTC).isoformat(timespec="seconds"),
            organiser_id=principal.user_id,
            organiser_name=principal.name,
            report_id=new.report_id,
            place_id=place_id,
            whatsapp_url=whatsapp_url,
        )
        try:
            self._repository.add(event)
        except Exception:
            if new.report_id is not None:
                self._links.release(new.report_id, event_id)
            raise
        return event


PLACE_SEARCHES_PER_DAY = 300
MIN_PLACE_SEARCH_LENGTH = 3
MAX_PLACE_SEARCH_LENGTH = 100


class SearchPlaces:
    """Suggestions for a location as someone types it. Needs an account and is limited per person
    per day, so the (paid) search can't be run up by strangers."""

    def __init__(self, search: PlaceSearch, quota: DailyQuota, clock: Clock) -> None:
        self._search = search
        self._quota = quota
        self._clock = clock

    def execute(self, text: str, principal: Principal) -> list[PlaceSuggestion]:
        text = " ".join(text.split())
        if len(text) > MAX_PLACE_SEARCH_LENGTH:
            raise InvalidEvent(
                [FieldError("input", f"Must be {MAX_PLACE_SEARCH_LENGTH} characters or fewer")]
            )
        if len(text) < MIN_PLACE_SEARCH_LENGTH:
            return []
        day = self._clock.now().astimezone(UTC).strftime("%Y-%m-%d")
        if not self._quota.try_consume(principal.user_id, f"places#{day}", PLACE_SEARCHES_PER_DAY):
            raise TooManyRequests("You've searched a lot today. Type the place in instead.")
        return self._search.autocomplete(text)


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
        signups: SignupRepository,
        notifications: AttendeeNotifications,
        clock: Clock,
    ) -> None:
        self._repository = repository
        self._signups = signups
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
        whatsapp_url = event.whatsapp_url
        place_id = event.place_id
        if changes.whatsapp_url is not None:
            whatsapp_url = check_whatsapp_url(changes.whatsapp_url, errors)
        if changes.title is not None:
            title = check_text("title", changes.title, errors)
        if changes.description is not None:
            description = check_optional_text("description", changes.description, errors)
        if changes.location is not None:
            location = check_text("location", changes.location, errors)
        if changes.place_id is not None:
            place_id = check_place_id(changes.place_id, errors)
        elif location != event.location:
            place_id = None  # typed over: the old place no longer describes it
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
                ("Description", event.description or "none", description or "none"),
                ("Location", event.location, location),
                ("When", format_when(event.date_time), format_when(date_time)),
                ("WhatsApp group", event.whatsapp_url or "none", whatsapp_url or "none"),
            )
            if old != new
        ]
        if not changed and place_id == event.place_id:
            return event

        updated = self._repository.update_details(
            event_id, title, description, location, date_time, whatsapp_url, place_id
        )
        if updated is None:
            raise EventNotFound(event_id)
        if updated.date_time != event.date_time:
            self._move_retention(updated)
        if changed and updated.status is EventStatus.UPCOMING:
            attendees = self._notifications.attendees(event_id)
            self._notifications.event_updated(updated, changed, attendees)
        return updated

    def _move_retention(self, event: Event) -> None:
        """Confirmed sign-ups are kept until 30 days after the clean-up, so follow the date.

        Known limitation: this isn't atomic. If it fails part-way the date has already changed,
        and a retry with the same date won't re-run it, so some sign-ups could keep a stale
        expiry (as could a guest confirming at the very moment of the change). Date changes are
        rare and the effect is only a slightly early or late deletion, so there's no repair path.
        """
        expires_at = retention_expiry(event)
        for signup in self._signups.list_for_event(event.event_id):
            if signup.confirmed:
                self._signups.set_expiry(event.event_id, signup.signup_id, expires_at)


class UpdateEventStatus:
    """Moderators can move an event between any of the statuses, e.g. to undo a mistake.
    An organiser can cancel their own event, and mark it completed once it has started. Anyone
    signed up is emailed when it is cancelled or reopened."""

    def __init__(
        self,
        repository: EventRepository,
        notifications: AttendeeNotifications,
        links: ReportLinks,
        clock: Clock,
        credits: Credits,
    ) -> None:
        self._repository = repository
        self._notifications = notifications
        self._links = links
        self._clock = clock
        self._credits = credits

    def execute(self, event_id: str, status: str, principal: Principal) -> Event:
        try:
            new_status = EventStatus(status)
        except ValueError:
            allowed = ", ".join(s.value for s in EventStatus)
            raise InvalidEvent([FieldError("status", f"Must be one of: {allowed}")]) from None
        event = self._repository.get(event_id)
        if event is None:
            raise EventNotFound(event_id)
        if event.status is new_status and self._may_repeat(event, principal):
            # Finish a change that stopped half-way (the linked report). The organiser can repeat
            # a cancel or completion even though the clean-up is no longer theirs to change.
            self._links.event_status_is(event, new_status)
            self._settle_credits(event)
            return event
        if not can_set_status(event, principal, new_status, self._clock.now()):
            raise NotAllowed("You can't change this clean-up's status")
        updated = self._repository.update_status(event_id, new_status)
        if updated is None:
            raise EventNotFound(event_id)
        self._links.event_status_is(updated, new_status)
        if new_status is EventStatus.COMPLETED or event.status is EventStatus.COMPLETED:
            self._settle_credits(updated)
        if new_status is EventStatus.CANCELLED:
            self._notifications.event_cancelled(updated, self._notifications.attendees(event_id))
        elif new_status is EventStatus.UPCOMING:
            # Completing an event isn't news; reopening one is.
            self._notifications.event_updated(
                updated,
                [Change("Status", event.status.value, new_status.value)],
                self._notifications.attendees(event_id),
            )
        return updated

    def _settle_credits(self, event: Event) -> None:
        """Badge credits follow the status: given when completed, taken back otherwise. After the
        status is saved, so a retry with the same status (above) finishes the job."""
        if event.status is EventStatus.COMPLETED:
            self._credits.event_completed(event)
        else:
            self._credits.event_undone(event.event_id)

    @staticmethod
    def _may_repeat(event: Event, principal: Principal) -> bool:
        if principal.is_moderator:
            return True
        return is_organiser(event, principal) and event.status is not EventStatus.UPCOMING


class DeleteEvent:
    """Moderators remove spam and duplicates. Deleting is permanent: the event and every sign-up
    to it go, and then anyone confirmed on an upcoming event is told it's cancelled. The emails
    come last, so nobody hears "cancelled" about an event that's still there."""

    ATTEMPTS = 3

    def __init__(
        self,
        repository: EventRepository,
        signups: SignupRepository,
        notifications: AttendeeNotifications,
        links: ReportLinks,
        credits: Credits,
    ) -> None:
        self._repository = repository
        self._signups = signups
        self._notifications = notifications
        self._links = links
        self._credits = credits

    def execute(self, event_id: str, principal: Principal) -> None:
        require_moderator(principal)
        event = self._repository.get(event_id)
        if event is None:
            raise EventNotFound(event_id)
        attendees = self._notifications.attendees(event_id)  # a snapshot, taken before deleting
        # Its report needs a clean-up again. Before the delete, so a retry after a crash (when the
        # event would already be gone) can't leave the report stuck as "planned".
        self._links.event_status_is(event, EventStatus.CANCELLED)
        self._credits.event_undone(event_id)  # before the delete too, for the same reason
        if not self._repository.delete(event_id):
            raise EventNotFound(event_id)
        self._delete_signups(event_id)
        if event.status is EventStatus.UPCOMING:
            self._notifications.event_cancelled(event, attendees)

    def _delete_signups(self, event_id: str) -> None:
        for _ in range(self.ATTEMPTS):
            try:
                self._signups.delete_for_event(event_id)
            except Exception:
                logger.exception("Couldn't delete sign-ups for event %s; retrying", event_id)
            if not self._signups.list_for_event(event_id):
                return
        leftovers = [s.signup_id for s in self._signups.list_for_event(event_id)]
        logger.error("Orphaned sign-ups left for deleted event %s: %s", event_id, leftovers)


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


PENDING_LIFETIME = timedelta(days=7)
CONFIRMATION_RESEND_AFTER = timedelta(minutes=10)


SIGNUP_RETENTION = timedelta(days=30)


def retention_expiry(event: Event) -> int:
    """When a confirmed sign-up is dropped: 30 days after the clean-up starts (Unix time)."""
    starts = datetime.fromisoformat(event.date_time).replace(tzinfo=BIRMINGHAM)
    return int((starts + SIGNUP_RETENTION).timestamp())


def is_expired(signup: Signup, now: datetime) -> bool:
    return signup.expires_at is not None and signup.expires_at <= int(now.timestamp())


class SignUp:
    """Say you're coming.

    Signed-in users (whose email their account has verified) are confirmed at once. Guests start
    unconfirmed and get one email with a link to confirm: until they do they're not counted and
    get no other email, so nobody can make the app email a stranger repeatedly. Signing up again
    with the same email never creates a second sign-up.

    With `require_guest_confirmation` off (a stopgap while SES is in its sandbox and can't email
    the public) a guest is confirmed at once and sent nothing. Nobody has proved the address is
    theirs, so turn it back on as soon as email works."""

    def __init__(
        self,
        repository: EventRepository,
        signups: SignupRepository,
        notifications: AttendeeNotifications,
        clock: Clock,
        ids: IdGenerator,
        require_guest_confirmation: bool = True,
    ) -> None:
        self._repository = repository
        self._signups = signups
        self._notifications = notifications
        self._clock = clock
        self._ids = ids
        self._require_guest_confirmation = require_guest_confirmation

    def execute(self, event_id: str, new: NewSignup, principal: Principal | None) -> Signup:
        event = self._repository.get(event_id)
        if event is None:
            raise EventNotFound(event_id)
        if event.status is not EventStatus.UPCOMING:
            raise InvalidEvent([FieldError("event", "This clean-up isn't open for sign-ups")])

        errors: list[FieldError] = []
        name = check_name((principal.name if principal else None) or new.name or "", errors)
        email = check_email((principal.email if principal else None) or new.email or "", errors)
        if errors:
            raise InvalidEvent(errors)

        now = self._clock.now()
        existing = self._signups.find(event_id, email)
        if existing is not None and is_expired(existing, now):
            self._signups.delete(event_id, existing.signup_id)
            existing = None

        if principal is not None:
            return self._signed_in(event, name, email, principal, existing, now)
        if not self._require_guest_confirmation:
            return self._guest_without_confirmation(event, name, email, existing, now)
        if existing is not None:
            if not existing.confirmed:
                self._resend_confirmation(event, existing, now)
            return existing
        signup = self._new(
            event_id,
            name,
            email,
            None,
            now,
            confirmed=False,
            expires_at=int((now + PENDING_LIFETIME).timestamp()),
        )
        if self._signups.create(signup):
            self._notifications.confirmation(event, signup)
        return signup

    def _signed_in(
        self,
        event: Event,
        name: str,
        email: str,
        principal: Principal,
        existing: Signup | None,
        now: datetime,
    ) -> Signup:
        if existing is not None:
            # They've proved the address is theirs, which settles an earlier guest sign-up.
            return existing if existing.confirmed else self._confirm(existing, event)
        signup = self._new(
            event.event_id,
            name,
            email,
            principal.user_id,
            now,
            confirmed=True,
            expires_at=retention_expiry(event),
        )
        if self._signups.create(signup):
            return signup
        return self._signups.find(event.event_id, email) or signup

    def _guest_without_confirmation(
        self, event: Event, name: str, email: str, existing: Signup | None, now: datetime
    ) -> Signup:
        if existing is not None:
            # One made while confirmation was still required counts now too.
            return existing if existing.confirmed else self._confirm(existing, event)
        signup = self._new(
            event.event_id,
            name,
            email,
            None,
            now,
            confirmed=True,
            expires_at=retention_expiry(event),
        )
        if self._signups.create(signup):
            return signup
        return self._signups.find(event.event_id, email) or signup

    def _confirm(self, signup: Signup, event: Event) -> Signup:
        confirmed = self._signups.confirm(
            signup.event_id, signup.signup_id, retention_expiry(event)
        )
        return confirmed or signup

    def _new(
        self,
        event_id: str,
        name: str,
        email: str,
        user_id: str | None,
        now: datetime,
        confirmed: bool,
        expires_at: int | None = None,
    ) -> Signup:
        stamp = now.astimezone(UTC).isoformat(timespec="seconds")
        return Signup(
            signup_id=signup_id_for(event_id, email),
            event_id=event_id,
            name=name,
            email=email,
            user_id=user_id,
            created_at=stamp,
            unsubscribe_token=self._ids.new_token(),
            confirmed=confirmed,
            expires_at=expires_at,
            confirmation_sent_at=None if confirmed else stamp,
        )

    def _resend_confirmation(self, event: Event, signup: Signup, now: datetime) -> None:
        sent = signup.confirmation_sent_at
        if sent and now - datetime.fromisoformat(sent) < CONFIRMATION_RESEND_AFTER:
            return
        if self._notifications.confirmation(event, signup):
            self._signups.mark_confirmation_sent(
                signup.event_id,
                signup.signup_id,
                now.astimezone(UTC).isoformat(timespec="seconds"),
            )


class ConfirmSignup:
    """Confirm a guest sign-up using the secret link from the confirmation email."""

    def __init__(
        self, repository: EventRepository, signups: SignupRepository, clock: Clock
    ) -> None:
        self._repository = repository
        self._signups = signups
        self._clock = clock

    def execute(self, token: str) -> tuple[Signup, Event | None]:
        signup = self._signups.get_by_token(token)
        if signup is None:
            raise SignupNotFound(token)
        if is_expired(signup, self._clock.now()):
            self._signups.delete(signup.event_id, signup.signup_id)
            raise SignupNotFound(token)
        event = self._repository.get(signup.event_id)
        if not signup.confirmed:
            # If the event has gone, still keep an expiry so nothing is stored forever.
            expires_at = (
                retention_expiry(event)
                if event
                else int((self._clock.now() + SIGNUP_RETENTION).timestamp())
            )
            signup = self._signups.confirm(signup.event_id, signup.signup_id, expires_at) or signup
        return signup, event


class CountSignups:
    """How many people are going: confirmed sign-ups only."""

    def __init__(self, repository: EventRepository, signups: SignupRepository) -> None:
        self._repository = repository
        self._signups = signups

    def execute(self, event_id: str) -> int:
        if self._repository.get(event_id) is None:
            raise EventNotFound(event_id)
        return sum(1 for s in self._signups.list_for_event(event_id) if s.confirmed)


class Unsubscribe:
    """Cancel one sign-up (confirmed or not) using the secret link from an email. No account
    needed."""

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


class LeaveSignup:
    """The signed-in user takes themselves off a clean-up they were going to. Only while it's
    still upcoming: leaving one that's over or cancelled changes nothing."""

    def __init__(self, repository: EventRepository, signups: SignupRepository) -> None:
        self._repository = repository
        self._signups = signups

    def execute(self, event_id: str, principal: Principal) -> None:
        event = self._repository.get(event_id)
        if event is None:
            raise EventNotFound(event_id)
        if event.status is not EventStatus.UPCOMING:
            raise EventNotUpcoming("This clean-up is no longer upcoming")
        signup = self._signups.find(event_id, principal.email.lower())
        if signup is None or not signup.confirmed:
            raise SignupNotFound(event_id)
        if not self._signups.delete(event_id, signup.signup_id):
            raise SignupNotFound(event_id)  # someone else's request (or a double click) beat us


class ListAttendees:
    """Who's coming, for the clean-up's organiser only: confirmed sign-ups only, in the order they
    signed up."""

    def __init__(
        self, repository: EventRepository, signups: SignupRepository, clock: Clock
    ) -> None:
        self._repository = repository
        self._signups = signups
        self._clock = clock

    def execute(self, event_id: str, principal: Principal) -> list[Signup]:
        event = self._repository.get(event_id)
        if event is None:
            raise EventNotFound(event_id)
        if not can_view_attendees(event, principal):
            raise NotAllowed("Only the organiser can see who's coming")
        now = self._clock.now()
        return [
            s
            for s in self._signups.list_for_event(event_id)
            if s.confirmed and not is_expired(s, now)
        ]


class ListMySignups:
    """The clean-ups the signed-in user has confirmed they're going to, soonest first."""

    def __init__(self, repository: EventRepository, signups: SignupRepository) -> None:
        self._repository = repository
        self._signups = signups

    def execute(self, principal: Principal) -> list[tuple[Signup, Event]]:
        rows: list[tuple[Signup, Event]] = []
        for signup in self._signups.list_for_email(principal.email.lower()):
            event = self._repository.get(signup.event_id)
            if event is not None and signup.confirmed:
                rows.append((signup, event))
        return sorted(rows, key=lambda row: (row[1].date_time, row[1].created_at))


class SendTodayReminders:
    """The morning job: email everyone confirmed on an upcoming clean-up that is today and
    hasn't started yet.

    Each sign-up's reminder is claimed with a conditional write before it's sent, so a retry or
    an overlapping run can't send it twice. If the send fails the claim is released, so the
    next run tries again."""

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
        now = self._clock.now().astimezone(BIRMINGHAM)
        today = now.date().isoformat()
        now_local = now.replace(tzinfo=None).isoformat(timespec="minutes")
        sent = 0
        for event in self._repository.list_all():
            if event.status is not EventStatus.UPCOMING or event.date_time[:10] != today:
                continue
            if event.date_time <= now_local:
                continue  # already started: "today" would be stale news
            claimed = []
            for signup in self._notifications.attendees(event.event_id):
                if signup.reminded_on == today:
                    continue
                try:
                    if self._signups.claim_reminder(event.event_id, signup.signup_id, today):
                        claimed.append(signup)
                except Exception:
                    # One failed claim must not abort the run or resend to people already done.
                    logger.exception("Couldn't claim reminder for %s", signup.email)
            failed = self._notifications.happening_today(event, claimed)
            for signup in failed:
                try:
                    self._signups.release_reminder(event.event_id, signup.signup_id, today)
                except Exception:
                    logger.exception("Couldn't release reminder for %s", signup.email)
            sent += len(claimed) - len(failed)
        return sent


class DeleteAccount:
    """The signed-in user closes their account and we remove what we hold about them.

    In order: their sign-ups go; their badge credits go; the clean-ups they organise are
    cancelled if still upcoming (their attendees get the usual cancellation email, with the
    reason, sent before the status changes: see below) and then lose the organiser's name, so
    past ones stay on the site as "a former organiser"; the reports they posted lose their name
    (the report and its pictures stay: they are about places, and show "a former member"); last
    of all the account itself. The account goes last and every step can
    be repeated, so if something fails part-way the person can simply try again."""

    CANCEL_REASON = "the organiser closed their account"

    def __init__(
        self,
        repository: EventRepository,
        signups: SignupRepository,
        notifications: AttendeeNotifications,
        accounts: AccountDirectory,
        reports: ReportRepository,
        links: ReportLinks,
        credits: Credits,
    ) -> None:
        self._repository = repository
        self._signups = signups
        self._notifications = notifications
        self._accounts = accounts
        self._reports = reports
        self._links = links
        self._credits = credits

    def execute(self, principal: Principal) -> None:
        self._delete_signups(principal)
        self._credits.forget(principal)
        for event in self._repository.list_for_organiser(principal.user_id):
            if event.status is EventStatus.UPCOMING:
                # Email first, then cancel. Trade-off, chosen on purpose: if we crash between the
                # two, the event is still upcoming and still ours, so the retry emails again
                # (attendees may get the cancellation twice) rather than finding it already
                # cancelled and never telling anyone. A duplicate beats a missed cancellation.
                self._notifications.event_cancelled(
                    event, self._notifications.attendees(event.event_id), self.CANCEL_REASON
                )
                self._repository.update_status(event.event_id, EventStatus.CANCELLED)
            if event.status is not EventStatus.COMPLETED:
                # Cancelled just now, or earlier by a run that stopped before this step.
                self._links.event_status_is(event, EventStatus.CANCELLED)
            self._repository.anonymise_organiser(event.event_id)
        for report in self._reports.list_for_reporter(principal.user_id):
            self._reports.anonymise_reporter(report.report_id)
        self._accounts.delete_user(principal.account_username)

    def _delete_signups(self, principal: Principal) -> None:
        # By email (an index lookup) and by account id (catches an address they've since changed).
        found = {
            (s.event_id, s.signup_id): s
            for s in [
                *self._signups.list_for_email(principal.email.lower()),
                *self._signups.list_for_user(principal.user_id),
            ]
        }
        for event_id, signup_id in found:
            self._signups.delete(event_id, signup_id)
