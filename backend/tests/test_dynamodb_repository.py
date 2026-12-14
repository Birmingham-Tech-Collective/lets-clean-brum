"""DynamoDbEventRepository against moto's DynamoDB mock (no AWS, no Docker)."""

from dataclasses import replace

import boto3
import pytest
from moto import mock_aws

from app.config import Settings
from app.domain import Event, EventStatus
from app.infrastructure.dynamodb import ensure_table
from app.infrastructure.dynamodb_repository import DynamoDbEventRepository


def make_event(event_id: str, date_time: str = "2027-01-09T10:00") -> Event:
    return Event(
        event_id=event_id,
        title=f"Pick {event_id}",
        description="Bring gloves",
        location="Digbeth",
        date_time=date_time,
        status=EventStatus.UPCOMING,
        created_at="2027-01-04T09:00:00+00:00",
    )


@pytest.fixture
def table(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="eu-west-2")
        ensure_table(resource, "Events")
        yield resource.Table("Events")


def test_ensure_table_is_idempotent(table):
    ensure_table(boto3.resource("dynamodb", region_name="eu-west-2"), "Events")
    description = table.meta.client.describe_table(TableName="Events")["Table"]
    assert description["KeySchema"] == [{"AttributeName": "event_id", "KeyType": "HASH"}]
    assert description["BillingModeSummary"]["BillingMode"] == "PAY_PER_REQUEST"


def test_add_get_and_list(table):
    repository = DynamoDbEventRepository(table)
    repository.add(make_event("a"))
    repository.add(make_event("b"))

    assert repository.get("a") == make_event("a")
    assert repository.get("missing") is None
    assert sorted(e.event_id for e in repository.list_all()) == ["a", "b"]


def test_list_follows_scan_pagination(table):
    repository = DynamoDbEventRepository(table)
    for i in range(30):
        repository.add(make_event(f"e{i}"))

    calls = []
    original_scan = table.scan

    def small_pages(**kwargs):
        calls.append(kwargs)
        return original_scan(Limit=7, **kwargs)

    table.scan = small_pages
    assert len(repository.list_all()) == 30
    assert len(calls) > 1


def test_settings_default_to_eu_west_2_and_events_table(monkeypatch):
    monkeypatch.delenv("REPOSITORY_BACKEND")  # conftest pins memory mode
    settings = Settings(_env_file=None)
    assert settings.aws_region == "eu-west-2"
    assert settings.events_table_name == "Events"
    assert settings.repository_backend == "dynamodb"


def test_update_status_changes_only_the_status(table):
    repository = DynamoDbEventRepository(table)
    repository.add(make_event("a"))

    updated = repository.update_status("a", EventStatus.CANCELLED)

    assert updated is not None
    assert updated.status is EventStatus.CANCELLED
    assert updated.title == "Pick a"
    assert repository.get("a") == updated


def test_update_status_does_not_create_missing_events(table):
    repository = DynamoDbEventRepository(table)
    assert repository.update_status("ghost", EventStatus.COMPLETED) is None
    assert repository.get("ghost") is None


def test_delete_reports_whether_the_event_existed(table):
    repository = DynamoDbEventRepository(table)
    repository.add(make_event("a"))
    assert repository.delete("a") is True
    assert repository.get("a") is None
    assert repository.delete("a") is False


def test_update_details_changes_only_the_four_details(table):
    repository = DynamoDbEventRepository(table)
    repository.add(replace(make_event("a"), organiser_id="u1", organiser_name="Olivia"))

    updated = repository.update_details(
        "a", "New title", "New text", "New place", "2027-02-01T09:30", None, None
    )

    assert updated == replace(
        make_event("a"),
        title="New title",
        description="New text",
        location="New place",
        date_time="2027-02-01T09:30",
        organiser_id="u1",
        organiser_name="Olivia",
    )
    assert repository.get("a") == updated


def test_a_whatsapp_link_is_stored_changed_and_removed(table):
    repository = DynamoDbEventRepository(table)
    link = "https://chat.whatsapp.com/AbCdEfGh12345"
    repository.add(replace(make_event("a"), whatsapp_url=link))
    assert repository.get("a").whatsapp_url == link

    other = "https://chat.whatsapp.com/ZyXwVuTs98765"
    updated = repository.update_details("a", "t", "d", "l", "2027-02-01T09:30", other, None)
    assert updated.whatsapp_url == other

    removed = repository.update_details("a", "t", "d", "l", "2027-02-01T09:30", None, None)
    assert removed.whatsapp_url is None
    assert "whatsapp_url" not in table.get_item(Key={"event_id": "a"})["Item"]


def test_a_place_id_is_stored_changed_and_removed(table):
    repository = DynamoDbEventRepository(table)
    repository.add(replace(make_event("a"), place_id="ChIJ-first_1"))
    assert repository.get("a").place_id == "ChIJ-first_1"

    updated = repository.update_details("a", "t", "d", "l", "2027-02-01T09:30", None, "ChIJ-second")
    assert updated.place_id == "ChIJ-second"

    removed = repository.update_details("a", "t", "d", "l", "2027-02-01T09:30", None, None)
    assert removed.place_id is None
    assert "place_id" not in table.get_item(Key={"event_id": "a"})["Item"]


def test_update_details_does_not_create_missing_events(table):
    repository = DynamoDbEventRepository(table)
    assert repository.update_details("ghost", "t", "d", "l", "2027-02-01T09:30", None, None) is None
    assert repository.get("ghost") is None


def test_organiser_fields_round_trip(table):
    repository = DynamoDbEventRepository(table)
    event = replace(make_event("a"), organiser_id="u1", organiser_name="Olivia")
    repository.add(event)
    assert repository.get("a") == event


def test_items_written_before_accounts_still_load(table):
    # No organiser_id or organiser_name, like every event created before this change.
    table.put_item(
        Item={
            "event_id": "old",
            "title": "Old pick",
            "description": "Gloves",
            "location": "Digbeth",
            "date_time": "2027-01-09T10:00",
            "status": "upcoming",
            "created_at": "2026-12-01T10:00:00+00:00",
        }
    )
    repository = DynamoDbEventRepository(table)
    event = repository.get("old")
    assert event is not None
    assert event.organiser_id is None
    assert event.organiser_name is None
    assert [e.event_id for e in repository.list_all()] == ["old"]
    # ...and editing one keeps it loadable.
    updated = repository.update_details(
        "old", "Renamed", "Gloves", "Digbeth", "2027-01-09T10:00", None, None
    )
    assert updated is not None and updated.organiser_id is None


def test_ensure_table_creates_the_signups_table_with_its_indexes(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="eu-west-2")
        ensure_table(resource, "Events", "Signups")
        ensure_table(resource, "Events", "Signups")  # idempotent

        client = resource.meta.client
        assert sorted(client.list_tables()["TableNames"]) == ["Events", "Signups"]
        description = client.describe_table(TableName="Signups")["Table"]
        assert description["KeySchema"] == [
            {"AttributeName": "event_id", "KeyType": "HASH"},
            {"AttributeName": "signup_id", "KeyType": "RANGE"},
        ]
        assert {i["IndexName"] for i in description["GlobalSecondaryIndexes"]} == {
            "by_email",
            "by_token",
        }
        assert description["BillingModeSummary"]["BillingMode"] == "PAY_PER_REQUEST"


def test_settings_default_the_signups_table_name():
    assert Settings(_env_file=None).signups_table_name == "Signups"


def test_list_for_organiser_returns_only_that_accounts_events(table):
    repository = DynamoDbEventRepository(table)
    repository.add(replace(make_event("a"), organiser_id="u1"))
    repository.add(replace(make_event("b"), organiser_id="u2"))
    repository.add(make_event("legacy"))
    assert [e.event_id for e in repository.list_for_organiser("u1")] == ["a"]
    assert repository.list_for_organiser("nobody") == []


def test_anonymise_organiser_removes_only_the_organiser(table):
    repository = DynamoDbEventRepository(table)
    repository.add(replace(make_event("a"), organiser_id="u1", organiser_name="Olivia"))

    updated = repository.anonymise_organiser("a")

    assert updated == make_event("a")
    assert repository.get("a") == make_event("a")
    assert repository.list_for_organiser("u1") == []


def test_anonymise_organiser_does_not_create_missing_events(table):
    repository = DynamoDbEventRepository(table)
    assert repository.anonymise_organiser("missing") is None
    assert repository.get("missing") is None
