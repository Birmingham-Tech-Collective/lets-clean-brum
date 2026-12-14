from dataclasses import replace

import pytest

from app.application.notifications import AttendeeNotifications
from app.application.report_use_cases import ReportLinks
from app.application.use_cases import (
    CreateEvent,
    DeleteEvent,
    EventChanges,
    GetEvent,
    ListEvents,
    NewEvent,
    UpdateEventDetails,
    UpdateEventStatus,
)
from app.domain import EventNotFound, EventStatus, InvalidEvent, NotAllowed
from app.infrastructure.memory_repository import InMemoryEventRepository, InMemoryReportRepository
from tests.fakes import MODERATOR, NOW, ORGANISER, OTHER_USER, FakeClock, SequentialIds


def new_event(**overrides: str) -> NewEvent:
    fields = {
        "title": "Cannon Hill Park litter pick",
        "description": "Gloves provided.",
        "location": "Cannon Hill Park, main gate",
        "date_time": "2027-01-09T10:00",
    }
    fields.update(overrides)
    return NewEvent(**fields)


@pytest.fixture
def notifications(signups, notifier) -> AttendeeNotifications:
    return AttendeeNotifications(signups, notifier, "https://clean.example")


@pytest.fixture
def update_status(repository, notifications, clock, credits) -> UpdateEventStatus:
    return UpdateEventStatus(
        repository,
        notifications,
        ReportLinks(InMemoryReportRepository(), repository),
        clock,
        credits,
    )


@pytest.fixture
def update_details(repository, signups, notifications, clock) -> UpdateEventDetails:
    return UpdateEventDetails(repository, signups, notifications, clock)


@pytest.fixture
def create(repository: InMemoryEventRepository, clock: FakeClock) -> CreateEvent:
    return CreateEvent(
        repository, clock, SequentialIds(), ReportLinks(InMemoryReportRepository(), repository)
    )


def test_create_saves_an_upcoming_event(create, repository):
    event = create.execute(new_event(title="  Padded title  "), ORGANISER)

    assert event.event_id == "event-1"
    assert event.title == "Padded title"
    assert event.status is EventStatus.UPCOMING
    assert event.date_time == "2027-01-09T10:00"
    assert event.created_at == "2027-01-04T09:00:00+00:00"
    assert repository.get("event-1") == event


def test_create_converts_offset_times_to_birmingham_time(create):
    # 10:00 UTC in July is 11:00 in Birmingham (BST).
    event = create.execute(new_event(date_time="2027-07-10T10:00:00Z"), ORGANISER)
    assert event.date_time == "2027-07-10T11:00"


@pytest.mark.parametrize(
    ("field", "value", "message"),
    [
        ("title", "   ", "This field is required"),
        ("description", "x" * 2001, "Must be 2000 characters or fewer"),
        ("location", "x" * 201, "Must be 200 characters or fewer"),
        ("title", "x" * 121, "Must be 120 characters or fewer"),
        ("date_time", "next Saturday", "Must be a valid date and time"),
        ("date_time", "2027-01-04T09:00", "Must be in the future"),
        ("date_time", "2026-12-25T10:00", "Must be in the future"),
    ],
)
def test_create_rejects_invalid_input(create, repository, field, value, message):
    with pytest.raises(InvalidEvent) as raised:
        create.execute(new_event(**{field: value}), ORGANISER)

    assert [(e.field, e.message) for e in raised.value.errors] == [(field, message)]
    assert repository.list_all() == []


def test_the_description_is_optional(create, repository):
    event = create.execute(new_event(description="   "), ORGANISER)
    assert event.description == ""
    assert repository.get(event.event_id).description == ""


def test_create_reports_every_problem_at_once(create):
    with pytest.raises(InvalidEvent) as raised:
        create.execute(new_event(title="", location="", date_time=""), ORGANISER)
    assert [e.field for e in raised.value.errors] == ["title", "location", "date_time"]


def test_list_returns_soonest_first(create, repository):
    create.execute(new_event(title="Later", date_time="2027-03-01T10:00"), ORGANISER)
    create.execute(new_event(title="Sooner", date_time="2027-01-10T10:00"), ORGANISER)

    titles = [e.title for e in ListEvents(repository).execute()]
    assert titles == ["Sooner", "Later"]


def test_get_returns_the_event_or_raises(create, repository):
    created = create.execute(new_event(), ORGANISER)
    assert GetEvent(repository).execute(created.event_id) == created
    with pytest.raises(EventNotFound):
        GetEvent(repository).execute("missing")


@pytest.mark.parametrize(
    "value",
    ["0001-01-01T00:00:00+01:00", "2027-01-09", "2027-W02-6T10:00", "20270109T1000", ""],
)
def test_create_rejects_values_that_are_not_a_date_and_time(create, value):
    with pytest.raises(InvalidEvent) as raised:
        create.execute(new_event(date_time=value), ORGANISER)
    assert [(e.field, e.message) for e in raised.value.errors] == [
        ("date_time", "Must be a valid date and time")
    ]


def test_create_drops_seconds_and_rejects_the_current_minute(create):
    # NOW is 09:00:00; 09:00:30 would be stored as 09:00, which is not in the future.
    with pytest.raises(InvalidEvent):
        create.execute(new_event(date_time="2027-01-04T09:00:30"), ORGANISER)
    assert (
        create.execute(new_event(date_time="2027-01-04T09:01:59"), ORGANISER).date_time
        == "2027-01-04T09:01"
    )


def test_created_at_is_utc_in_summer(repository):
    clock = FakeClock(NOW.replace(month=7, day=5))  # 09:00 BST is 08:00 UTC
    event = CreateEvent(
        repository, clock, SequentialIds(), ReportLinks(InMemoryReportRepository(), repository)
    ).execute(new_event(date_time="2027-07-10T10:00"), ORGANISER)
    assert event.created_at == "2027-07-05T08:00:00+00:00"


def test_create_records_the_organiser(create, repository):
    event = create.execute(new_event(), ORGANISER)
    assert (event.organiser_id, event.organiser_name) == ("organiser-1", "Olivia Organiser")
    assert repository.get(event.event_id) == event


def test_update_status_changes_only_the_status(create, repository, update_status):
    created = create.execute(new_event(), ORGANISER)
    updated = update_status.execute(created.event_id, "cancelled", MODERATOR)

    assert updated.status is EventStatus.CANCELLED
    assert updated == replace(created, status=EventStatus.CANCELLED)
    assert repository.get(created.event_id) == updated


def test_update_status_can_move_back_to_upcoming(create, update_status):
    created = create.execute(new_event(), ORGANISER)
    update_status.execute(created.event_id, "completed", MODERATOR)
    assert update_status.execute(created.event_id, "upcoming", MODERATOR).status == "upcoming"


def test_update_status_rejects_unknown_statuses_and_events(create, update_status):
    created = create.execute(new_event(), ORGANISER)
    with pytest.raises(InvalidEvent):
        update_status.execute(created.event_id, "postponed", MODERATOR)
    with pytest.raises(EventNotFound):
        update_status.execute("missing", "cancelled", MODERATOR)


def test_before_it_starts_organisers_may_only_cancel(create, update_status):
    created = create.execute(new_event(), ORGANISER)
    with pytest.raises(NotAllowed):
        update_status.execute(created.event_id, "completed", ORGANISER)
    assert update_status.execute(created.event_id, "cancelled", ORGANISER).status == "cancelled"
    with pytest.raises(NotAllowed):  # ...and can't undo it either
        update_status.execute(created.event_id, "upcoming", ORGANISER)


@pytest.mark.parametrize("status", ["cancelled", "completed"])
def test_an_organiser_can_repeat_a_finished_change(create, update_status, clock, status):
    created = create.execute(new_event(), ORGANISER)
    clock.current = NOW.replace(day=9, hour=11)
    update_status.execute(created.event_id, status, ORGANISER)
    # A retry after a half-finished change is accepted and changes nothing...
    assert update_status.execute(created.event_id, status, ORGANISER).status == status
    # ...but other people still can't, and the organiser still can't reopen it.
    with pytest.raises(NotAllowed):
        update_status.execute(created.event_id, status, OTHER_USER)
    with pytest.raises(NotAllowed):
        update_status.execute(created.event_id, "upcoming", ORGANISER)


def test_other_users_cannot_change_the_status(create, update_status):
    created = create.execute(new_event(), ORGANISER)
    with pytest.raises(NotAllowed):
        update_status.execute(created.event_id, "cancelled", OTHER_USER)


def test_setting_the_same_status_changes_and_sends_nothing(create, update_status, notifier):
    created = create.execute(new_event(), ORGANISER)
    assert update_status.execute(created.event_id, "upcoming", MODERATOR) == created
    assert notifier.sent == []


def test_update_details_changes_only_what_was_sent(create, repository, update_details):
    created = create.execute(new_event(), ORGANISER)
    updated = update_details.execute(
        created.event_id, EventChanges(location=" The lake "), ORGANISER
    )
    assert updated == replace(created, location="The lake")
    assert repository.get(created.event_id) == updated


def test_update_details_validates_like_create(create, repository, update_details):
    created = create.execute(new_event(), ORGANISER)
    with pytest.raises(InvalidEvent) as raised:
        update_details.execute(
            created.event_id,
            EventChanges(title="", description="x" * 2001, date_time="2027-01-03T10:00"),
            ORGANISER,
        )
    assert [e.field for e in raised.value.errors] == ["title", "description", "date_time"]
    assert repository.get(created.event_id) == created


def test_update_details_accepts_the_stored_time_even_if_it_has_passed(
    create, update_details, clock
):
    created = create.execute(new_event(), ORGANISER)
    clock.current = NOW.replace(day=20)  # the clean-up is now in the past
    updated = update_details.execute(
        created.event_id,
        EventChanges(title="Retitled", date_time=created.date_time),
        ORGANISER,
    )
    assert updated.title == "Retitled"
    with pytest.raises(InvalidEvent):  # but a different past time is still refused
        update_details.execute(
            created.event_id, EventChanges(date_time="2027-01-10T10:00"), ORGANISER
        )


def test_update_details_with_nothing_changed_sends_nothing(create, update_details, notifier):
    created = create.execute(new_event(), ORGANISER)
    same = EventChanges(title=created.title, date_time=created.date_time)
    assert update_details.execute(created.event_id, same, ORGANISER) == created
    assert notifier.sent == []


def test_update_details_permissions(create, update_details):
    created = create.execute(new_event(), ORGANISER)
    change = EventChanges(title="New")
    with pytest.raises(NotAllowed):
        update_details.execute(created.event_id, change, OTHER_USER)
    assert update_details.execute(created.event_id, change, MODERATOR).title == "New"
    with pytest.raises(EventNotFound):
        update_details.execute("missing", change, ORGANISER)


def test_delete_removes_the_event_and_its_signups(
    create, repository, signups, notifications, credits
):
    from tests.test_notifications import make_signup

    created = create.execute(new_event(), ORGANISER)
    signups.add(make_signup(created.event_id))
    delete = DeleteEvent(
        repository,
        signups,
        notifications,
        ReportLinks(InMemoryReportRepository(), repository),
        credits,
    )

    delete.execute(created.event_id, MODERATOR)

    assert repository.get(created.event_id) is None
    assert signups.list_for_event(created.event_id) == []
    with pytest.raises(EventNotFound):
        delete.execute(created.event_id, MODERATOR)


def test_only_moderators_delete(create, repository, signups, notifications, credits):
    created = create.execute(new_event(), ORGANISER)
    delete = DeleteEvent(
        repository,
        signups,
        notifications,
        ReportLinks(InMemoryReportRepository(), repository),
        credits,
    )
    for user in (ORGANISER, OTHER_USER):
        with pytest.raises(NotAllowed):
            delete.execute(created.event_id, user)
    assert repository.get(created.event_id) is not None
