"""The one-off backfill (scripts/backfill_contributions.py) credits what was done before badges."""

from app.domain import ContributionKind, Event, EventStatus, Photo, Report, ReportStatus
from app.infrastructure.memory_repository import (
    InMemoryContributionRepository,
    InMemoryEventRepository,
    InMemoryReportRepository,
    InMemorySignupRepository,
)
from scripts.backfill_contributions import backfill
from tests.fakes import FakeClock
from tests.test_signup_repositories import make_signup as _make


def event(event_id: str, status: EventStatus, organiser_id: str | None = "org") -> Event:
    return Event(
        event_id=event_id,
        title="Pick",
        description="",
        location="Park",
        date_time="2026-11-07T10:00",
        status=status,
        created_at="2026-11-01T09:00:00+00:00",
        organiser_id=organiser_id,
        organiser_name="Org" if organiser_id else None,
    )


def report(report_id: str, status: ReportStatus, resolved_at: str | None, reporter="rep"):
    return Report(
        report_id=report_id,
        title="Litter",
        description="Lots",
        location="Park",
        status=status,
        created_at="2026-11-01T09:00:00+00:00",
        reporter_id=reporter,
        after_photos=(Photo("p", "photos/x/p.jpg"),) if resolved_at else (),
        resolved_at=resolved_at,
    )


def make_signup(event_id: str, email: str, user_id: str | None = None):
    return _make(1, event_id=event_id, email=email, user_id=user_id, confirmed=True)


def setup():
    events = InMemoryEventRepository(
        [
            event("done", EventStatus.COMPLETED),
            event("legacy", EventStatus.COMPLETED, organiser_id=None),
            event("on", EventStatus.UPCOMING),
            event("off", EventStatus.CANCELLED),
        ]
    )
    signups = InMemorySignupRepository()
    for event_id in ("done", "legacy", "on", "off"):
        signups.add(make_signup(event_id, email="a@example.org", user_id="u1"))
    signups.add(make_signup("done", email="org@example.org", user_id="org"))
    signups.add(make_signup("done", email="guest@example.org"))
    reports = InMemoryReportRepository(
        [
            report("by-hand", ReportStatus.CLEANED, "2026-11-08T10:00:00+00:00"),
            report("by-moderator", ReportStatus.CLEANED, None),
            report("gone", ReportStatus.CLEANED, "2026-11-08T10:00:00+00:00", reporter=None),
            report("open", ReportStatus.OPEN, None),
        ]
    )
    return events, signups, reports, InMemoryContributionRepository()


def test_it_credits_completed_clean_ups_and_reports_cleaned_by_hand():
    events, signups, reports, contributions = setup()
    written = backfill(events, signups, reports, contributions, FakeClock(), dry_run=False)

    got = {(c.user_id, c.item, c.kind) for c in written}
    assert got == {
        ("org", "event#done", ContributionKind.ORGANISED),
        ("u1", "event#done", ContributionKind.JOINED),
        ("u1", "event#legacy", ContributionKind.JOINED),
        ("rep", "report#by-hand", ContributionKind.CLEANED),
    }
    assert {(c.user_id, c.item) for c in contributions.for_user("u1")} == {
        ("u1", "event#done"),
        ("u1", "event#legacy"),
    }


def test_a_dry_run_writes_nothing_and_a_second_run_changes_nothing():
    events, signups, reports, contributions = setup()
    planned = backfill(events, signups, reports, contributions, FakeClock(), dry_run=True)
    assert len(planned) == 4
    assert contributions.for_user("u1") == []

    for _ in range(2):
        backfill(events, signups, reports, contributions, FakeClock(), dry_run=False)
    assert len(contributions.for_user("u1")) == 2
    assert len(contributions.for_user("org")) == 1


def test_the_script_runs_against_dynamodb_and_a_dry_run_writes_nothing(monkeypatch, capsys):
    import boto3
    from moto import mock_aws

    from app.config import get_settings
    from app.infrastructure.dynamodb import ensure_table
    from app.infrastructure.dynamodb_repository import DynamoDbEventRepository
    from scripts.backfill_contributions import main

    for name, value in {
        "AWS_ACCESS_KEY_ID": "testing",
        "AWS_SECRET_ACCESS_KEY": "testing",
        "REPOSITORY_BACKEND": "dynamodb",
        "EVENTS_TABLE_NAME": "Events",
        "SIGNUPS_TABLE_NAME": "Signups",
        "REPORTS_TABLE_NAME": "Reports",
        "CONTRIBUTIONS_TABLE_NAME": "Contributions",
        "AUTO_CREATE_TABLE": "true",  # ignored: the script never creates tables
    }.items():
        monkeypatch.setenv(name, value)
    get_settings.cache_clear()
    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="eu-west-2")
        ensure_table(resource, "Events", "Signups", "Reports", "Contributions")
        DynamoDbEventRepository(resource.Table("Events")).add(event("done", EventStatus.COMPLETED))

        assert main(["--dry-run"]) == 0
        assert "Would credit 1 (joined 0, organised 1, cleaned 0) for 1 people." in (
            capsys.readouterr().out
        )
        assert resource.Table("Contributions").scan()["Items"] == []

        assert main([]) == 0
        assert len(resource.Table("Contributions").scan()["Items"]) == 1


def test_the_script_refuses_to_guess_table_names(monkeypatch, capsys):
    from scripts.backfill_contributions import main

    monkeypatch.setenv("REPOSITORY_BACKEND", "dynamodb")
    monkeypatch.setenv("EVENTS_TABLE_NAME", "Events")
    assert main(["--dry-run"]) == 2
    assert (
        "SIGNUPS_TABLE_NAME, REPORTS_TABLE_NAME, CONTRIBUTIONS_TABLE_NAME"
        in capsys.readouterr().out
    )
