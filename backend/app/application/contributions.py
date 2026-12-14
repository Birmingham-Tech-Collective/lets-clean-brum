"""Credits towards badges: recorded when something is done, taken back if it is undone.

What counts (Docs/spec.md, Flow G), one each:
- a clean-up someone joined (signed in, confirmed sign-up), once it is marked completed;
- a clean-up someone organised, once completed (once, even if they also signed up);
- a report someone marked cleaned themselves, with an after photo.

Guests, a moderator setting a report to cleaned without photos, and a report cleaned because its
clean-up was completed don't count. Every step can be repeated: a credit is one item per person
per clean-up or report, and taking back what isn't there does nothing."""

from datetime import UTC

from app.application.ports import Clock, ContributionRepository, SignupRepository
from app.domain import (
    Contribution,
    ContributionKind,
    Event,
    Principal,
    Profile,
    event_item,
    report_item,
)


class Credits:
    def __init__(
        self, contributions: ContributionRepository, signups: SignupRepository, clock: Clock
    ) -> None:
        self._contributions = contributions
        self._signups = signups
        self._clock = clock

    def event_completed(self, event: Event) -> None:
        """Credit the organiser and everyone signed in and confirmed on it, while their sign-ups
        are still kept (30 days after the clean-up)."""
        item = event_item(event.event_id)
        credited: set[str] = set()
        if event.organiser_id:
            self._credit(event.organiser_id, item, ContributionKind.ORGANISED)
            credited.add(event.organiser_id)
        for signup in self._signups.list_for_event(event.event_id):
            # A confirmed sign-up past its retention date (completed late) still took part.
            if not signup.confirmed or signup.user_id is None or signup.user_id in credited:
                continue
            self._credit(signup.user_id, item, ContributionKind.JOINED)
            credited.add(signup.user_id)

    def event_undone(self, event_id: str) -> None:
        """The clean-up is no longer completed, or is being deleted."""
        self._contributions.withdraw(event_item(event_id))

    def report_cleaned(self, report_id: str, principal: Principal) -> None:
        self._credit(principal.user_id, report_item(report_id), ContributionKind.CLEANED)

    def report_undone(self, report_id: str) -> None:
        """The report is no longer cleaned by hand (taken back, reopened or deleted)."""
        self._contributions.withdraw(report_item(report_id))

    def forget(self, principal: Principal) -> None:
        self._contributions.delete_user(principal.user_id)

    def _credit(self, user_id: str, item: str, kind: ContributionKind) -> None:
        stamp = self._clock.now().astimezone(UTC).isoformat(timespec="seconds")
        self._contributions.credit(Contribution(user_id, item, kind, stamp))


class GetProfile:
    """The signed-in person's own counts, for their page."""

    def __init__(self, contributions: ContributionRepository) -> None:
        self._contributions = contributions

    def execute(self, principal: Principal) -> Profile:
        kinds = [c.kind for c in self._contributions.for_user(principal.user_id)]
        return Profile(
            joined=kinds.count(ContributionKind.JOINED),
            organised=kinds.count(ContributionKind.ORGANISED),
            spots_cleaned=kinds.count(ContributionKind.CLEANED),
        )
