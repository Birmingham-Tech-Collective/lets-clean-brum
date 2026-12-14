"""Both ContributionRepository adapters must behave the same: memory and DynamoDB (via moto)."""

import boto3
import pytest
from moto import mock_aws

from app.domain import Contribution, ContributionKind, event_item, report_item
from app.infrastructure.dynamodb import ensure_table
from app.infrastructure.dynamodb_contribution_repository import DynamoDbContributionRepository
from app.infrastructure.memory_repository import InMemoryContributionRepository

STAMP = "2027-01-09T12:00:00+00:00"


def credit(user_id: str, item: str, kind=ContributionKind.JOINED, at=STAMP) -> Contribution:
    return Contribution(user_id, item, kind, at)


def items(repository, user_id: str) -> set[tuple[str, ContributionKind]]:
    return {(c.item, c.kind) for c in repository.for_user(user_id)}


@pytest.fixture(params=["memory", "dynamodb"])
def repository(request, monkeypatch):
    if request.param == "memory":
        yield InMemoryContributionRepository()
        return
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="eu-west-2")
        ensure_table(resource, "Events", contributions_table_name="Contributions")
        yield DynamoDbContributionRepository(resource.Table("Contributions"))


def test_items_name_what_the_credit_was_for():
    assert event_item("e1") == "event#e1"
    assert report_item("r1") == "report#r1"


def test_a_credit_is_read_back_as_it_was_written(repository):
    written = credit("u1", "event#e1", ContributionKind.ORGANISED)
    repository.credit(written)
    assert repository.for_user("u1") == [written]
    assert repository.for_user("u2") == []


def test_crediting_the_same_item_again_replaces_it(repository):
    repository.credit(credit("u1", "event#e1", ContributionKind.JOINED))
    repository.credit(credit("u1", "event#e1", ContributionKind.ORGANISED, "2027-01-10T00:00:00Z"))
    [only] = repository.for_user("u1")
    assert only.kind is ContributionKind.ORGANISED
    assert only.credited_at == "2027-01-10T00:00:00Z"


def test_withdrawing_takes_the_item_back_from_everyone_and_nothing_else(repository):
    for user in ("u1", "u2", "u3"):
        repository.credit(credit(user, "event#e1"))
    repository.credit(credit("u1", "report#r1", ContributionKind.CLEANED))
    repository.credit(credit("u2", "event#e2"))

    repository.withdraw("event#e1")

    assert items(repository, "u1") == {("report#r1", ContributionKind.CLEANED)}
    assert items(repository, "u2") == {("event#e2", ContributionKind.JOINED)}
    assert items(repository, "u3") == set()


def test_withdrawing_what_isnt_there_is_fine(repository):
    repository.withdraw("event#nothing")
    repository.delete_user("nobody")


def test_deleting_a_user_forgets_only_their_credits(repository):
    repository.credit(credit("u1", "event#e1"))
    repository.credit(credit("u1", "report#r1", ContributionKind.CLEANED))
    repository.credit(credit("u2", "event#e1"))

    repository.delete_user("u1")

    assert repository.for_user("u1") == []
    assert items(repository, "u2") == {("event#e1", ContributionKind.JOINED)}


def test_dynamodb_queries_follow_pagination(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="eu-west-2")
        ensure_table(resource, "Events", contributions_table_name="Contributions")
        table = resource.Table("Contributions")
        repository = DynamoDbContributionRepository(table)
        for i in range(30):
            repository.credit(credit("u1", f"event#e{i}"))
            repository.credit(credit(f"u{i + 2}", "event#shared"))

        pages = []
        original = table.query

        def small_pages(**kwargs):
            pages.append(kwargs)
            return original(Limit=4, **kwargs)

        table.query = small_pages
        assert len(repository.for_user("u1")) == 30
        assert len(pages) > 1
        repository.withdraw("event#shared")
        assert all(repository.for_user(f"u{i + 2}") == [] for i in range(30))
        repository.delete_user("u1")
        assert repository.for_user("u1") == []
