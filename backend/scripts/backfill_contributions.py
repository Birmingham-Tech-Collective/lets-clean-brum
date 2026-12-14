"""Give badge credits for what was done before badges existed. Run once, after the deploy that adds
the Contributions table (Docs/operations.md, "Backfill badge credits").

It credits, exactly as the app would have:
- every completed clean-up: its organiser, and everyone signed in whose confirmed sign-up still
  exists (sign-ups are deleted 30 days after a clean-up, so older ones can't be recovered);
- every report marked cleaned by hand (it has `resolved_at`): its reporter. The app doesn't record
  who marked it, and it is nearly always the reporter.

Crediting the same thing again replaces the credit, so running it twice is harmless.

From backend/, with AWS credentials for the account and the table names from `terraform output`:

    REPOSITORY_BACKEND=dynamodb EVENTS_TABLE_NAME=... SIGNUPS_TABLE_NAME=... \\
    REPORTS_TABLE_NAME=... CONTRIBUTIONS_TABLE_NAME=... \\
    uv run python scripts/backfill_contributions.py --dry-run

Leave out --dry-run to write the credits.
"""

import argparse
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.application.contributions import Credits  # noqa: E402
from app.application.ports import (  # noqa: E402
    Clock,
    ContributionRepository,
    EventRepository,
    ReportRepository,
    SignupRepository,
)
from app.domain import (  # noqa: E402
    Contribution,
    EventStatus,
    Principal,
    ReportStatus,
)


@dataclass
class Recorder:
    """Stands in for the real table in a dry run (and counts what a real run writes)."""

    target: ContributionRepository | None = None
    written: list[Contribution] = field(default_factory=list)

    def credit(self, contribution: Contribution) -> None:
        self.written.append(contribution)
        if self.target is not None:
            self.target.credit(contribution)

    def withdraw(self, item: str) -> None:  # pragma: no cover - the backfill never takes back
        raise AssertionError("the backfill only adds credits")

    def for_user(self, user_id: str) -> list[Contribution]:  # pragma: no cover
        raise AssertionError("the backfill only adds credits")

    def delete_user(self, user_id: str) -> None:  # pragma: no cover
        raise AssertionError("the backfill only adds credits")


def backfill(
    events: EventRepository,
    signups: SignupRepository,
    reports: ReportRepository,
    contributions: ContributionRepository,
    clock: Clock,
    dry_run: bool,
) -> list[Contribution]:
    """Credit everything already done. Returns the credits written (or that would be)."""
    recorder = Recorder(None if dry_run else contributions)
    credits = Credits(recorder, signups, clock)
    for event in events.list_all():
        if event.status is EventStatus.COMPLETED:
            credits.event_completed(event)
    for report in reports.list_all():
        if report.status is ReportStatus.CLEANED and report.resolved_at and report.reporter_id:
            reporter = Principal(report.reporter_id, "", report.reporter_name or "")
            credits.report_cleaned(report.report_id, reporter)
    return recorder.written


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument(
        "--dry-run", action="store_true", help="say what would be credited, write nothing"
    )
    args = parser.parse_args(argv)

    from app.api.container import build_repositories
    from app.config import get_settings
    from app.infrastructure.system import SystemClock

    # Never create tables from here: in AWS they are Terraform's.
    settings = get_settings().model_copy(update={"auto_create_table": False})
    if settings.repository_backend != "dynamodb":
        print("Set REPOSITORY_BACKEND=dynamodb and the table names first (see the docstring).")
        return 2
    where = settings.dynamodb_endpoint or f"AWS {settings.aws_region}"
    print(
        f"{'Dry run against' if args.dry_run else 'Writing to'} {where}: events "
        f"{settings.events_table_name}, sign-ups {settings.signups_table_name}, reports "
        f"{settings.reports_table_name}, credits {settings.contributions_table_name}"
    )
    clock = SystemClock()
    events, signups, reports, _, contributions = build_repositories(settings, clock)
    written = backfill(events, signups, reports, contributions, clock, args.dry_run)

    kinds = Counter(c.kind.value for c in written)
    people = len({c.user_id for c in written})
    verb = "Would credit" if args.dry_run else "Credited"
    print(
        f"{verb} {len(written)} (joined {kinds['joined']}, organised {kinds['organised']}, "
        f"cleaned {kinds['cleaned']}) for {people} people."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
