"""Both SignupRepository adapters must behave the same: memory and DynamoDB (via moto)."""

from dataclasses import replace

import boto3
import pytest
from moto import mock_aws

from app.domain import Signup, signup_id_for
from app.infrastructure.dynamodb import ensure_table
from app.infrastructure.dynamodb_signup_repository import DynamoDbSignupRepository
from app.infrastructure.memory_repository import InMemorySignupRepository


def make_signup(
    n: int, event_id: str = "e1", email: str = "gail@example.org", **overrides
) -> Signup:
    """`n` orders the sign-ups (it becomes the seconds in created_at) and names the token."""
    fields = {
        "signup_id": signup_id_for(event_id, email),
        "event_id": event_id,
        "name": "Gail",
        "email": email,
        "user_id": None,
        "created_at": f"2027-01-04T09:00:{n:02d}+00:00",
        "unsubscribe_token": f"token-{n}",
    }
    fields.update(overrides)
    return Signup(**fields)


@pytest.fixture(params=["memory", "dynamodb"])
def repository(request, monkeypatch):
    if request.param == "memory":
        yield InMemorySignupRepository()
        return
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="eu-west-2")
        ensure_table(resource, "Events", "Signups")
        yield DynamoDbSignupRepository(resource.Table("Signups"))


def test_signup_ids_are_deterministic_per_event_and_email():
    assert signup_id_for("e1", "a@example.org") == signup_id_for("e1", "a@example.org")
    assert signup_id_for("e1", "a@example.org") != signup_id_for("e2", "a@example.org")
    assert signup_id_for("e1", "a@example.org") != signup_id_for("e1", "b@example.org")


def test_add_and_list_for_event_in_signup_order(repository):
    repository.add(make_signup(2))
    repository.add(make_signup(1, email="gus@example.org"))
    repository.add(make_signup(3, event_id="e2"))

    assert [s.unsubscribe_token for s in repository.list_for_event("e1")] == ["token-1", "token-2"]
    assert [s.unsubscribe_token for s in repository.list_for_event("e2")] == ["token-3"]
    assert repository.list_for_event("nope") == []


def test_all_fields_round_trip(repository):
    signup = make_signup(
        1,
        user_id="u1",
        reminded_on="2027-01-04",
        confirmed=False,
        expires_at=1799999999,
        confirmation_sent_at="2027-01-04T09:00:00+00:00",
    )
    repository.add(signup)
    assert repository.list_for_event("e1") == [signup]
    assert repository.find("e1", "gail@example.org") == signup


def test_create_only_writes_when_nothing_is_there(repository):
    first = make_signup(1)
    assert repository.create(first) is True
    assert repository.create(make_signup(2, name="Gail again")) is False
    assert repository.list_for_event("e1") == [first]


def test_find_matches_event_and_email_exactly(repository):
    repository.add(make_signup(1))
    repository.add(make_signup(2, event_id="e2"))

    assert repository.find("e1", "gail@example.org").unsubscribe_token == "token-1"
    assert repository.find("e2", "gail@example.org").unsubscribe_token == "token-2"
    assert repository.find("e3", "gail@example.org") is None
    assert repository.find("e1", "someone@example.org") is None


def test_get_by_token(repository):
    repository.add(make_signup(1))
    assert repository.get_by_token("token-1").email == "gail@example.org"
    assert repository.get_by_token("token-nope") is None


def test_list_for_email_spans_events(repository):
    repository.add(make_signup(1))
    repository.add(make_signup(2, event_id="e2"))
    repository.add(make_signup(3, email="gus@example.org"))

    assert sorted(s.unsubscribe_token for s in repository.list_for_email("gail@example.org")) == [
        "token-1",
        "token-2",
    ]
    assert repository.list_for_email("nobody@example.org") == []


def test_confirm_can_set_a_new_expiry(repository):
    signup = make_signup(1, confirmed=False, expires_at=1799999999)
    repository.add(signup)

    confirmed = repository.confirm("e1", signup.signup_id, 1810000000)

    assert confirmed == replace(signup, confirmed=True, expires_at=1810000000)
    assert repository.find("e1", "gail@example.org") == confirmed


def test_set_expiry_changes_only_the_expiry_and_ignores_missing_signups(repository):
    signup = make_signup(1, confirmed=True, expires_at=1799999999)
    repository.add(signup)

    repository.set_expiry("e1", signup.signup_id, 1810000000)
    repository.set_expiry("e1", signup_id_for("e1", "gone@example.org"), 1810000000)

    assert repository.list_for_event("e1") == [replace(signup, expires_at=1810000000)]


def test_confirm_marks_confirmed_and_clears_the_expiry(repository):
    signup = make_signup(1, confirmed=False, expires_at=1799999999)
    repository.add(signup)

    confirmed = repository.confirm("e1", signup.signup_id)

    assert confirmed == replace(signup, confirmed=True, expires_at=None)
    assert repository.find("e1", "gail@example.org") == confirmed


def test_confirm_does_not_resurrect_a_deleted_signup(repository):
    assert repository.confirm("e1", signup_id_for("e1", "gail@example.org")) is None
    assert repository.list_for_event("e1") == []


def test_mark_confirmation_sent(repository):
    repository.add(make_signup(1, confirmed=False))
    repository.mark_confirmation_sent(
        "e1", signup_id_for("e1", "gail@example.org"), "2027-01-04T10:00:00+00:00"
    )
    assert repository.list_for_event("e1")[0].confirmation_sent_at == "2027-01-04T10:00:00+00:00"
    repository.mark_confirmation_sent("e1", "ghost", "x")  # nothing to update, nothing created
    assert len(repository.list_for_event("e1")) == 1


def test_a_reminder_can_be_claimed_once_per_day(repository):
    signup = make_signup(1)
    repository.add(signup)
    sid = signup.signup_id

    assert repository.claim_reminder("e1", sid, "2027-01-04") is True
    assert repository.claim_reminder("e1", sid, "2027-01-04") is False
    assert repository.list_for_event("e1")[0].reminded_on == "2027-01-04"
    assert repository.claim_reminder("e1", sid, "2027-01-05") is True  # a new day


def test_releasing_a_claim_lets_it_be_claimed_again(repository):
    signup = make_signup(1)
    repository.add(signup)
    repository.claim_reminder("e1", signup.signup_id, "2027-01-04")
    repository.release_reminder("e1", signup.signup_id, "2027-01-05")  # a different day: no-op
    assert repository.list_for_event("e1")[0].reminded_on == "2027-01-04"
    repository.release_reminder("e1", signup.signup_id, "2027-01-04")
    assert repository.list_for_event("e1")[0].reminded_on is None
    assert repository.claim_reminder("e1", signup.signup_id, "2027-01-04") is True


def test_claiming_does_not_resurrect_a_deleted_signup(repository):
    signup = make_signup(1)
    repository.add(signup)
    repository.delete("e1", signup.signup_id)
    assert repository.claim_reminder("e1", signup.signup_id, "2027-01-04") is False
    assert repository.claim_reminder("e1", "ghost", "2027-01-04") is False
    repository.release_reminder("e1", "ghost", "2027-01-04")
    assert repository.list_for_event("e1") == []


def test_delete_reports_whether_it_existed_and_frees_the_lookups(repository):
    signup = make_signup(1)
    repository.add(signup)
    assert repository.delete("e1", signup.signup_id) is True
    assert repository.delete("e1", signup.signup_id) is False
    assert repository.find("e1", "gail@example.org") is None
    assert repository.get_by_token("token-1") is None
    assert repository.list_for_email("gail@example.org") == []


def test_delete_for_event_removes_only_that_events_signups(repository):
    for i in range(30):
        repository.add(make_signup(i, email=f"p{i}@example.org"))
    repository.add(make_signup(31, event_id="e2"))

    repository.delete_for_event("e1")

    assert repository.list_for_event("e1") == []
    assert len(repository.list_for_event("e2")) == 1
    repository.delete_for_event("nothing-here")


def test_adding_the_same_signup_again_overwrites(repository):
    repository.add(make_signup(1))
    repository.add(make_signup(1, name="Gail Renamed"))
    assert [s.name for s in repository.list_for_event("e1")] == ["Gail Renamed"]


def test_dynamodb_queries_follow_pagination():
    import os

    os.environ.setdefault("AWS_ACCESS_KEY_ID", "testing")
    os.environ.setdefault("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="eu-west-2")
        ensure_table(resource, "Events", "Signups")
        table = resource.Table("Signups")
        repository = DynamoDbSignupRepository(table)
        for i in range(25):
            repository.add(make_signup(i, email=f"p{i}@example.org"))

        pages = []
        original = table.query

        def small_pages(**kwargs):
            pages.append(kwargs)
            return original(Limit=4, **kwargs)

        table.query = small_pages
        assert len(repository.list_for_event("e1")) == 25
        assert len(pages) > 1
        repository.delete_for_event("e1")
        assert repository.list_for_event("e1") == []


def test_the_signups_table_has_a_ttl_on_expires_at(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="eu-west-2")
        ensure_table(resource, "Events", "Signups")
        ttl = resource.meta.client.describe_time_to_live(TableName="Signups")
        assert ttl["TimeToLiveDescription"]["AttributeName"] == "expires_at"
        assert ttl["TimeToLiveDescription"]["TimeToLiveStatus"] in ("ENABLED", "ENABLING")


def test_list_for_user_follows_scan_pagination(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="eu-west-2")
        ensure_table(resource, "Events", "Signups")
        table = resource.Table("Signups")
        repository = DynamoDbSignupRepository(table)
        for n in range(6):
            repository.add(make_signup(n, event_id=f"e{n}", user_id="u1"))
            repository.add(make_signup(n, event_id=f"e{n}", email="x@example.org", user_id="u2"))

        real_scan = table.scan
        calls = []

        def small_pages(**kwargs):
            calls.append(kwargs.get("ExclusiveStartKey"))
            return real_scan(Limit=3, **kwargs)  # at most 3 items read per page

        monkeypatch.setattr(table, "scan", small_pages)

        assert sorted(s.event_id for s in repository.list_for_user("u1")) == [
            f"e{n}" for n in range(6)
        ]
        assert len(calls) > 1  # it followed LastEvaluatedKey to later pages


def test_list_for_user_finds_signups_whatever_email_they_used(repository):
    repository.add(make_signup(1, user_id="u1"))
    repository.add(make_signup(2, event_id="e2", email="new@example.org", user_id="u1"))
    repository.add(make_signup(3, email="gus@example.org", user_id="u2"))
    repository.add(make_signup(4, email="guest@example.org"))

    assert sorted(s.unsubscribe_token for s in repository.list_for_user("u1")) == [
        "token-1",
        "token-2",
    ]
    assert repository.list_for_user("nobody") == []
