"""DynamoDbEventRepository against moto's DynamoDB mock (no AWS, no Docker)."""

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
