"""The in-memory and DynamoDB (moto) report repositories and photo quotas agree."""

from dataclasses import replace

import boto3
import pytest
from moto import mock_aws

from app.domain import Photo, Report, ReportStatus
from app.infrastructure.dynamodb import ensure_table
from app.infrastructure.dynamodb_report_repository import (
    DynamoDbDailyQuota,
    DynamoDbReportRepository,
    from_item,
    to_item,
)
from app.infrastructure.memory_repository import InMemoryDailyQuota, InMemoryReportRepository


def make_report(report_id: str, created_at: str = "2027-01-04T09:00:00+00:00", **overrides):
    fields = {
        "report_id": report_id,
        "title": f"Report {report_id}",
        "description": "Bags everywhere",
        "location": "Digbeth",
        "status": ReportStatus.OPEN,
        "created_at": created_at,
        "photos": (Photo("p1", f"photos/{report_id}/p1.jpg"),),
        "reporter_id": "user-1",
        "reporter_name": "Una User",
    }
    fields.update(overrides)
    return Report(**fields)


@pytest.fixture
def table(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="eu-west-2")
        ensure_table(resource, "Events", "Signups", "Reports")
        yield resource.Table("Reports")


@pytest.fixture(params=["memory", "dynamodb"])
def repository(request):
    if request.param == "memory":
        return InMemoryReportRepository()
    return DynamoDbReportRepository(request.getfixturevalue("table"))


@pytest.fixture(params=["memory", "dynamodb"])
def quota(request):
    if request.param == "memory":
        return InMemoryDailyQuota()
    return DynamoDbDailyQuota(request.getfixturevalue("table"), lambda: 1_800_000_000)


def test_add_get_and_list(repository):
    repository.add(make_report("a"))
    repository.add(make_report("b", hidden=True, event_id="e1", status=ReportStatus.PLANNED))

    assert repository.get("a") == make_report("a")
    assert repository.get("b") == make_report(
        "b", hidden=True, event_id="e1", status=ReportStatus.PLANNED
    )
    assert repository.get("missing") is None
    assert sorted(r.report_id for r in repository.list_all()) == ["a", "b"]


def test_a_report_without_a_reporter_or_photos_round_trips(repository):
    anon = make_report("a", reporter_id=None, reporter_name=None, photos=())
    repository.add(anon)
    assert repository.get("a") == anon
    assert from_item(to_item(anon)) == anon


def test_reports_for_a_reporter_newest_first(repository):
    repository.add(make_report("old", "2027-01-01T09:00:00+00:00"))
    repository.add(make_report("new", "2027-01-03T09:00:00+00:00"))
    repository.add(make_report("other", reporter_id="user-2"))

    assert [r.report_id for r in repository.list_for_reporter("user-1")] == ["new", "old"]
    assert repository.list_for_reporter("nobody") == []


def test_update_details(repository):
    repository.add(make_report("a"))

    updated = repository.update_details("a", "T", "D", "L", None)

    assert (updated.title, updated.description, updated.location) == ("T", "D", "L")
    assert repository.get("a") == updated
    assert repository.update_details("missing", "T", "D", "L", None) is None
    assert repository.get("missing") is None  # not re-created by the update


def test_a_place_id_is_stored_changed_and_removed(repository):
    repository.add(replace(make_report("a"), place_id="ChIJ-first"))
    assert repository.get("a").place_id == "ChIJ-first"
    assert repository.update_details("a", "T", "D", "L", "ChIJ-second").place_id == "ChIJ-second"
    assert repository.update_details("a", "T", "D", "L", None).place_id is None
    assert repository.get("a").place_id is None


def test_a_report_can_be_marked_cleaned_and_taken_back(repository):
    repository.add(make_report("a", status=ReportStatus.PLANNED, event_id="e1"))
    before = repository.get("a")
    after = (Photo("p2", "photos/a/p2.jpg"), Photo("p3", "photos/a/p3.jpg"))

    cleaned = repository.set_resolution(
        before, ReportStatus.CLEANED, after, "Two of us", "2027-01-05T10:00:00+00:00"
    )
    assert cleaned.status is ReportStatus.CLEANED
    assert cleaned.event_id is None  # the clean-up is let go
    assert cleaned.after_photos == after
    assert (cleaned.resolution_note, cleaned.resolved_at) == (
        "Two of us",
        "2027-01-05T10:00:00+00:00",
    )
    assert cleaned.photos == before.photos  # the original is untouched
    assert repository.get("a") == cleaned

    reopened = repository.set_resolution(cleaned, ReportStatus.OPEN, (), None, None)
    assert reopened.status is ReportStatus.OPEN
    assert (reopened.after_photos, reopened.resolution_note, reopened.resolved_at) == (
        (),
        None,
        None,
    )
    assert repository.get("a") == reopened


def test_marking_cleaned_without_a_note_stores_none(repository):
    repository.add(make_report("a"))
    cleaned = repository.set_resolution(
        repository.get("a"),
        ReportStatus.CLEANED,
        (Photo("p2", "photos/a/p2.jpg"),),
        None,
        "2027-01-05T10:00:00+00:00",
    )
    assert cleaned.resolution_note is None
    assert repository.get("a").resolution_note is None


def test_a_resolution_is_refused_if_the_report_changed_meanwhile(repository):
    repository.add(make_report("a"))
    stale = repository.get("a")
    repository.update_moderation(stale, status=ReportStatus.CLEANED)  # someone else got there first
    after = (Photo("p2", "photos/a/p2.jpg"),)
    assert repository.set_resolution(stale, ReportStatus.CLEANED, after, None, "now") is None
    assert repository.get("a").after_photos == ()
    assert (
        repository.set_resolution(make_report("ghost"), ReportStatus.CLEANED, after, None, "x")
        is None
    )
    assert repository.get("ghost") is None  # not re-created


def test_after_photos_can_be_changed_on_their_own(repository):
    repository.add(make_report("a"))
    repository.set_resolution(
        repository.get("a"),
        ReportStatus.CLEANED,
        (Photo("p2", "photos/a/p2.jpg"), Photo("p3", "photos/a/p3.jpg")),
        "note",
        "2027-01-05T10:00:00+00:00",
    )
    one = repository.set_after_photos("a", (Photo("p3", "photos/a/p3.jpg"),))
    assert [p.photo_id for p in one.after_photos] == ["p3"]
    none_left = repository.set_after_photos("a", ())
    assert none_left.after_photos == ()
    assert none_left.status is ReportStatus.CLEANED
    assert repository.set_after_photos("ghost", ()) is None


def test_update_moderation_writes_only_what_is_given(repository):
    repository.add(make_report("a", status=ReportStatus.PLANNED, event_id="e1"))
    before = repository.get("a")

    hidden = repository.update_moderation(before, hidden=True)
    assert (hidden.hidden, hidden.status, hidden.event_id) == (True, ReportStatus.PLANNED, "e1")

    reopened = repository.update_moderation(hidden, status=ReportStatus.OPEN)
    assert (reopened.hidden, reopened.status, reopened.event_id) == (True, ReportStatus.OPEN, None)
    assert repository.update_moderation(reopened) == reopened  # nothing asked, nothing written


def test_update_moderation_refuses_if_the_report_changed_since_it_was_read(repository):
    repository.add(make_report("a"))
    stale = repository.get("a")
    assert repository.claim_for_event("a", "e1")  # an organiser got there first

    assert repository.update_moderation(stale, hidden=True) is None
    assert repository.update_moderation(stale, status=ReportStatus.CLEANED) is None
    now = repository.get("a")
    assert (now.hidden, now.status, now.event_id) == (False, ReportStatus.PLANNED, "e1")
    assert repository.update_moderation(now, hidden=True).event_id == "e1"  # fresh read works


def test_update_moderation_on_a_missing_report_is_none_and_creates_nothing(repository):
    ghost = make_report("ghost")
    assert repository.update_moderation(ghost, hidden=True) is None
    assert repository.get("ghost") is None


def test_set_photos(repository):
    repository.add(make_report("a"))
    assert repository.set_photos("a", ()).photos == ()
    assert repository.get("a").photos == ()
    assert repository.set_photos("missing", ()) is None


def test_delete(repository):
    repository.add(make_report("a"))
    assert repository.delete("a") is True
    assert repository.delete("a") is False
    assert repository.get("a") is None


def test_claiming_for_an_event_only_works_on_a_free_visible_report(repository):
    repository.add(make_report("open"))
    repository.add(make_report("hidden", hidden=True))
    repository.add(make_report("planned", status=ReportStatus.PLANNED, event_id="e0"))
    repository.add(make_report("cleaned", status=ReportStatus.CLEANED, event_id="e0"))

    assert repository.claim_for_event("open", "e1") is True
    assert repository.get("open").status is ReportStatus.PLANNED
    assert repository.get("open").event_id == "e1"
    assert repository.claim_for_event("open", "e2") is False  # already taken
    assert repository.get("open").event_id == "e1"
    for report_id in ("hidden", "planned", "cleaned", "missing"):
        assert repository.claim_for_event(report_id, "e3") is False
    assert repository.get("missing") is None
    assert repository.get("planned").event_id == "e0"


def test_update_link_only_touches_a_report_linked_to_that_event(repository):
    repository.add(make_report("a", status=ReportStatus.PLANNED, event_id="e1"))

    assert repository.update_link("a", "other", ReportStatus.CLEANED) is None
    assert repository.get("a").status is ReportStatus.PLANNED
    cleaned = repository.update_link("a", "e1", ReportStatus.CLEANED)
    assert (cleaned.status, cleaned.event_id) == (ReportStatus.CLEANED, "e1")
    open_again = repository.update_link("a", "e1", ReportStatus.OPEN)
    assert (open_again.status, open_again.event_id) == (ReportStatus.OPEN, None)
    assert repository.update_link("a", "e1", ReportStatus.CLEANED) is None  # no longer linked
    assert repository.update_link("missing", "e1", ReportStatus.OPEN) is None
    assert repository.get("missing") is None


def test_anonymise_reporter(repository):
    repository.add(make_report("a"))

    anonymised = repository.anonymise_reporter("a")

    assert anonymised.reporter_id is None and anonymised.reporter_name is None
    assert anonymised.photos == make_report("a").photos
    assert repository.list_for_reporter("user-1") == []
    assert repository.anonymise_reporter("a") is not None  # repeating is fine
    assert repository.anonymise_reporter("missing") is None
    assert repository.get("missing") is None


# --- the daily photo counter ---------------------------------------------------------------


def test_quota_allows_up_to_the_limit_per_user_per_day(quota):
    assert [quota.try_consume("user-1", "2027-01-04", 3) for _ in range(4)] == [
        True,
        True,
        True,
        False,
    ]
    assert quota.try_consume("user-2", "2027-01-04", 3) is True
    assert quota.try_consume("user-1", "2027-01-05", 3) is True


def test_a_refused_upload_isnt_counted(quota):
    for _ in range(2):
        quota.try_consume("user-1", "2027-01-04", 2)
    for _ in range(5):
        assert quota.try_consume("user-1", "2027-01-04", 2) is False
    assert quota.try_consume("user-1", "2027-01-04", 3) is True  # so a higher limit still has room


def test_a_counter_key_is_never_a_report(table):
    repository = DynamoDbReportRepository(table)
    DynamoDbDailyQuota(table, lambda: 1_800_000_000).try_consume("user-1", "photos#2027-01-04", 20)
    key = "quota#user-1#photos#2027-01-04"
    assert table.get_item(Key={"report_id": key}).get("Item")  # it is really there

    assert repository.get(key) is None
    assert repository.delete(key) is False
    assert repository.update_details(key, "t", "d", "l", None) is None
    assert repository.set_photos(key, ()) is None
    assert repository.claim_for_event(key, "e1") is False
    assert repository.update_link(key, "e1", ReportStatus.OPEN) is None
    assert repository.anonymise_reporter(key) is None
    counter = make_report(key)
    assert repository.update_moderation(counter, hidden=True) is None
    item = table.get_item(Key={"report_id": key})["Item"]
    assert set(item) == {"report_id", "uses", "expires_at"}  # untouched


def test_counters_expire_and_dont_show_up_as_reports(table):
    repository = DynamoDbReportRepository(table)
    quota = DynamoDbDailyQuota(table, lambda: 1_800_000_000)
    repository.add(make_report("a"))
    quota.try_consume("user-1", "photos#2027-01-04", 20)

    item = table.get_item(Key={"report_id": "quota#user-1#photos#2027-01-04"})["Item"]
    assert item["expires_at"] == 1_800_000_000 + 3 * 24 * 3600
    assert item["uses"] == 1
    assert [r.report_id for r in repository.list_all()] == ["a"]
    ttl = table.meta.client.describe_time_to_live(TableName="Reports")
    assert ttl["TimeToLiveDescription"]["AttributeName"] == "expires_at"


def test_the_scan_follows_pagination(table):
    repository = DynamoDbReportRepository(table)
    for i in range(30):
        repository.add(make_report(f"r{i}", description="x" * 20_000))
    assert len(repository.list_all()) == 30


# --- the table ----------------------------------------------------------------------------


def test_ensure_table_creates_the_reports_table_and_its_index(table):
    description = table.meta.client.describe_table(TableName="Reports")["Table"]

    assert description["KeySchema"] == [{"AttributeName": "report_id", "KeyType": "HASH"}]
    assert description["BillingModeSummary"]["BillingMode"] == "PAY_PER_REQUEST"
    (index,) = description["GlobalSecondaryIndexes"]
    assert index["IndexName"] == "by_reporter"
    assert index["KeySchema"] == [
        {"AttributeName": "reporter_id", "KeyType": "HASH"},
        {"AttributeName": "created_at", "KeyType": "RANGE"},
    ]
    ensure_table(
        boto3.resource("dynamodb", region_name="eu-west-2"), "Events", "Signups", "Reports"
    )


def test_events_remember_their_report(table):
    from dataclasses import replace

    from app.infrastructure.dynamodb_repository import DynamoDbEventRepository
    from tests.test_dynamodb_repository import make_event

    events = DynamoDbEventRepository(
        boto3.resource("dynamodb", region_name="eu-west-2").Table("Events")
    )
    events.add(replace(make_event("e1"), report_id="r1"))
    assert events.get("e1").report_id == "r1"
    events.clear_report("e1")
    assert events.get("e1").report_id is None
    events.clear_report("missing")
    assert events.get("missing") is None


def test_a_burst_of_requests_cant_get_past_the_limit():
    # The in-memory counter. (DynamoDB's guarantee is the conditional write itself; moto's fake
    # isn't safe to hammer from threads, so that isn't tested here.)
    quota = InMemoryDailyQuota()
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(8) as pool:
        results = list(
            pool.map(lambda _: quota.try_consume("user-1", "reports#2027-01-04", 5), range(40))
        )

    assert results.count(True) == 5
