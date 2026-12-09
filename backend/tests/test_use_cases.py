from dataclasses import replace

import pytest

from app.application.use_cases import (
    CreateEvent,
    DeleteEvent,
    GetEvent,
    ListEvents,
    NewEvent,
    UpdateEventStatus,
)
from app.domain import EventNotFound, EventStatus, InvalidEvent
from app.infrastructure.memory_repository import InMemoryEventRepository
from tests.fakes import NOW, FakeClock, SequentialIds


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
def create(repository: InMemoryEventRepository, clock: FakeClock) -> CreateEvent:
    return CreateEvent(repository, clock, SequentialIds())


def test_create_saves_an_upcoming_event(create, repository):
    event = create.execute(new_event(title="  Padded title  "))

    assert event.event_id == "event-1"
    assert event.title == "Padded title"
    assert event.status is EventStatus.UPCOMING
    assert event.date_time == "2027-01-09T10:00"
    assert event.created_at == "2027-01-04T09:00:00+00:00"
    assert repository.get("event-1") == event


def test_create_converts_offset_times_to_birmingham_time(create):
    # 10:00 UTC in July is 11:00 in Birmingham (BST).
    event = create.execute(new_event(date_time="2027-07-10T10:00:00Z"))
    assert event.date_time == "2027-07-10T11:00"


@pytest.mark.parametrize(
    ("field", "value", "message"),
    [
        ("title", "   ", "This field is required"),
        ("description", "", "This field is required"),
        ("location", "x" * 201, "Must be 200 characters or fewer"),
        ("title", "x" * 121, "Must be 120 characters or fewer"),
        ("date_time", "next Saturday", "Must be a valid date and time"),
        ("date_time", "2027-01-04T09:00", "Must be in the future"),
        ("date_time", "2026-12-25T10:00", "Must be in the future"),
    ],
)
def test_create_rejects_invalid_input(create, repository, field, value, message):
    with pytest.raises(InvalidEvent) as raised:
        create.execute(new_event(**{field: value}))

    assert [(e.field, e.message) for e in raised.value.errors] == [(field, message)]
    assert repository.list_all() == []


def test_create_reports_every_problem_at_once(create):
    with pytest.raises(InvalidEvent) as raised:
        create.execute(new_event(title="", location="", date_time=""))
    assert [e.field for e in raised.value.errors] == ["title", "location", "date_time"]


def test_list_returns_soonest_first(create, repository):
    create.execute(new_event(title="Later", date_time="2027-03-01T10:00"))
    create.execute(new_event(title="Sooner", date_time="2027-01-10T10:00"))

    titles = [e.title for e in ListEvents(repository).execute()]
    assert titles == ["Sooner", "Later"]


def test_get_returns_the_event_or_raises(create, repository):
    created = create.execute(new_event())
    assert GetEvent(repository).execute(created.event_id) == created
    with pytest.raises(EventNotFound):
        GetEvent(repository).execute("missing")


@pytest.mark.parametrize(
    "value",
    ["0001-01-01T00:00:00+01:00", "2027-01-09", "2027-W02-6T10:00", "20270109T1000", ""],
)
def test_create_rejects_values_that_are_not_a_date_and_time(create, value):
    with pytest.raises(InvalidEvent) as raised:
        create.execute(new_event(date_time=value))
    assert [(e.field, e.message) for e in raised.value.errors] == [
        ("date_time", "Must be a valid date and time")
    ]


def test_create_drops_seconds_and_rejects_the_current_minute(create):
    # NOW is 09:00:00; 09:00:30 would be stored as 09:00, which is not in the future.
    with pytest.raises(InvalidEvent):
        create.execute(new_event(date_time="2027-01-04T09:00:30"))
    assert (
        create.execute(new_event(date_time="2027-01-04T09:01:59")).date_time == "2027-01-04T09:01"
    )


def test_created_at_is_utc_in_summer(repository):
    clock = FakeClock(NOW.replace(month=7, day=5))  # 09:00 BST is 08:00 UTC
    event = CreateEvent(repository, clock, SequentialIds()).execute(
        new_event(date_time="2027-07-10T10:00")
    )
    assert event.created_at == "2027-07-05T08:00:00+00:00"


def test_update_status_changes_only_the_status(create, repository):
    created = create.execute(new_event())
    updated = UpdateEventStatus(repository).execute(created.event_id, "cancelled")

    assert updated.status is EventStatus.CANCELLED
    assert updated == replace(created, status=EventStatus.CANCELLED)
    assert repository.get(created.event_id) == updated


def test_update_status_can_move_back_to_upcoming(create, repository):
    created = create.execute(new_event())
    UpdateEventStatus(repository).execute(created.event_id, "completed")
    assert UpdateEventStatus(repository).execute(created.event_id, "upcoming").status == "upcoming"


def test_update_status_rejects_unknown_statuses_and_events(create, repository):
    created = create.execute(new_event())
    with pytest.raises(InvalidEvent):
        UpdateEventStatus(repository).execute(created.event_id, "postponed")
    with pytest.raises(EventNotFound):
        UpdateEventStatus(repository).execute("missing", "cancelled")


def test_delete_removes_the_event(create, repository):
    created = create.execute(new_event())
    DeleteEvent(repository).execute(created.event_id)
    assert repository.get(created.event_id) is None
    with pytest.raises(EventNotFound):
        DeleteEvent(repository).execute(created.event_id)
