"""Both SignupRepository adapters must behave the same: memory and DynamoDB (via moto)."""

from dataclasses import replace

import boto3
import pytest
from moto import mock_aws

from app.domain import Signup
from app.infrastructure.dynamodb import ensure_table
from app.infrastructure.dynamodb_signup_repository import DynamoDbSignupRepository
from app.infrastructure.memory_repository import InMemorySignupRepository


def make_signup(
    signup_id: str, event_id: str = "e1", email: str = "gail@example.org", **overrides
) -> Signup:
    fields = {
        "signup_id": signup_id,
        "event_id": event_id,
        "name": "Gail",
        "email": email,
        "user_id": None,
        "created_at": f"2027-01-04T09:00:{signup_id[1:]}+00:00",  # s01 -> :01
        "unsubscribe_token": f"token-{signup_id}",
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


def test_add_and_list_for_event_in_signup_order(repository):
    repository.add(make_signup("s02"))
    repository.add(make_signup("s01", email="gus@example.org"))
    repository.add(make_signup("s03", event_id="e2"))

    assert [s.signup_id for s in repository.list_for_event("e1")] == ["s01", "s02"]
    assert [s.signup_id for s in repository.list_for_event("e2")] == ["s03"]
    assert repository.list_for_event("nope") == []


def test_all_fields_round_trip(repository):
    signup = make_signup("s01", user_id="u1", reminded_on="2027-01-04")
    repository.add(signup)
    assert repository.list_for_event("e1") == [signup]
    guest = make_signup("s02", email="guest@example.org")
    repository.add(guest)
    assert repository.find("e1", "guest@example.org") == guest


def test_find_matches_event_and_email_exactly(repository):
    repository.add(make_signup("s01"))
    repository.add(make_signup("s02", event_id="e2"))

    assert repository.find("e1", "gail@example.org").signup_id == "s01"
    assert repository.find("e2", "gail@example.org").signup_id == "s02"
    assert repository.find("e3", "gail@example.org") is None
    assert repository.find("e1", "someone@example.org") is None


def test_get_by_token(repository):
    repository.add(make_signup("s01"))
    assert repository.get_by_token("token-s01").signup_id == "s01"
    assert repository.get_by_token("token-nope") is None


def test_list_for_email_spans_events(repository):
    repository.add(make_signup("s01"))
    repository.add(make_signup("s02", event_id="e2"))
    repository.add(make_signup("s03", email="gus@example.org"))

    assert sorted(s.signup_id for s in repository.list_for_email("gail@example.org")) == [
        "s01",
        "s02",
    ]
    assert repository.list_for_email("nobody@example.org") == []


def test_mark_reminded(repository):
    repository.add(make_signup("s01"))
    repository.mark_reminded("e1", "s01", "2027-01-04")
    assert repository.list_for_event("e1")[0].reminded_on == "2027-01-04"


def test_mark_reminded_does_not_resurrect_a_deleted_signup(repository):
    repository.add(make_signup("s01"))
    repository.delete("e1", "s01")
    repository.mark_reminded("e1", "s01", "2027-01-04")
    assert repository.list_for_event("e1") == []
    repository.mark_reminded("e1", "ghost", "2027-01-04")


def test_delete_reports_whether_it_existed_and_frees_the_lookups(repository):
    repository.add(make_signup("s01"))
    assert repository.delete("e1", "s01") is True
    assert repository.delete("e1", "s01") is False
    assert repository.find("e1", "gail@example.org") is None
    assert repository.get_by_token("token-s01") is None
    assert repository.list_for_email("gail@example.org") == []


def test_adding_the_same_signup_again_overwrites(repository):
    repository.add(make_signup("s01"))
    repository.add(replace(make_signup("s01"), name="Gail Renamed"))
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
            repository.add(make_signup(f"s{i:02d}", email=f"p{i}@example.org"))

        pages = []
        original = table.query

        def small_pages(**kwargs):
            pages.append(kwargs)
            return original(Limit=4, **kwargs)

        table.query = small_pages
        assert len(repository.list_for_event("e1")) == 25
        assert len(pages) > 1
