"""In-memory EventRepository: the database mock for tests and no-Docker local runs."""

from dataclasses import replace
from threading import Lock

from app.domain import (
    Contribution,
    Event,
    EventStatus,
    Photo,
    Report,
    ReportStatus,
    Signup,
    signup_id_for,
)


class InMemoryEventRepository:
    def __init__(self, events: list[Event] | None = None) -> None:
        self._events: dict[str, Event] = {e.event_id: e for e in events or []}
        self._lock = Lock()

    def add(self, event: Event) -> None:
        with self._lock:
            self._events[event.event_id] = event

    def get(self, event_id: str) -> Event | None:
        return self._events.get(event_id)

    def list_all(self) -> list[Event]:
        return list(self._events.values())

    def list_for_organiser(self, organiser_id: str) -> list[Event]:
        return [e for e in list(self._events.values()) if e.organiser_id == organiser_id]

    def update_status(self, event_id: str, status: EventStatus) -> Event | None:
        with self._lock:
            event = self._events.get(event_id)
            if event is None:
                return None
            updated = replace(event, status=status)
            self._events[event_id] = updated
            return updated

    def update_details(
        self,
        event_id: str,
        title: str,
        description: str,
        location: str,
        date_time: str,
        whatsapp_url: str | None,
        place_id: str | None,
    ) -> Event | None:
        with self._lock:
            event = self._events.get(event_id)
            if event is None:
                return None
            updated = replace(
                event,
                title=title,
                description=description,
                location=location,
                date_time=date_time,
                whatsapp_url=whatsapp_url,
                place_id=place_id,
            )
            self._events[event_id] = updated
            return updated

    def delete(self, event_id: str) -> bool:
        with self._lock:
            return self._events.pop(event_id, None) is not None

    def anonymise_organiser(self, event_id: str) -> Event | None:
        with self._lock:
            event = self._events.get(event_id)
            if event is None:
                return None
            updated = replace(event, organiser_id=None, organiser_name=None)
            self._events[event_id] = updated
            return updated

    def clear_report(self, event_id: str) -> None:
        with self._lock:
            event = self._events.get(event_id)
            if event is not None:
                self._events[event_id] = replace(event, report_id=None)


class InMemorySignupRepository:
    def __init__(self, signups: list[Signup] | None = None) -> None:
        self._signups: dict[tuple[str, str], Signup] = {
            (s.event_id, s.signup_id): s for s in signups or []
        }
        self._lock = Lock()

    def add(self, signup: Signup) -> None:
        with self._lock:
            self._signups[(signup.event_id, signup.signup_id)] = signup

    def create(self, signup: Signup) -> bool:
        with self._lock:
            key = (signup.event_id, signup.signup_id)
            if key in self._signups:
                return False
            self._signups[key] = signup
            return True

    def list_for_event(self, event_id: str) -> list[Signup]:
        return sorted(
            (s for s in list(self._signups.values()) if s.event_id == event_id),
            key=lambda s: (s.created_at, s.signup_id),
        )

    def find(self, event_id: str, email: str) -> Signup | None:
        return self._signups.get((event_id, signup_id_for(event_id, email)))

    def get_by_token(self, token: str) -> Signup | None:
        return next((s for s in list(self._signups.values()) if s.unsubscribe_token == token), None)

    def list_for_email(self, email: str) -> list[Signup]:
        return [s for s in list(self._signups.values()) if s.email == email]

    def list_for_user(self, user_id: str) -> list[Signup]:
        return [s for s in list(self._signups.values()) if s.user_id == user_id]

    def confirm(
        self, event_id: str, signup_id: str, expires_at: int | None = None
    ) -> Signup | None:
        with self._lock:
            signup = self._signups.get((event_id, signup_id))
            if signup is None:
                return None
            confirmed = replace(signup, confirmed=True, expires_at=expires_at)
            self._signups[(event_id, signup_id)] = confirmed
            return confirmed

    def set_expiry(self, event_id: str, signup_id: str, expires_at: int) -> None:
        with self._lock:
            signup = self._signups.get((event_id, signup_id))
            if signup is not None:
                self._signups[(event_id, signup_id)] = replace(signup, expires_at=expires_at)

    def mark_confirmation_sent(self, event_id: str, signup_id: str, at: str) -> None:
        with self._lock:
            signup = self._signups.get((event_id, signup_id))
            if signup is not None:
                self._signups[(event_id, signup_id)] = replace(signup, confirmation_sent_at=at)

    def claim_reminder(self, event_id: str, signup_id: str, day: str) -> bool:
        with self._lock:
            signup = self._signups.get((event_id, signup_id))
            if signup is None or signup.reminded_on == day:
                return False
            self._signups[(event_id, signup_id)] = replace(signup, reminded_on=day)
            return True

    def release_reminder(self, event_id: str, signup_id: str, day: str) -> None:
        with self._lock:
            signup = self._signups.get((event_id, signup_id))
            if signup is not None and signup.reminded_on == day:
                self._signups[(event_id, signup_id)] = replace(signup, reminded_on=None)

    def delete_for_event(self, event_id: str) -> None:
        with self._lock:
            for key in [k for k in self._signups if k[0] == event_id]:
                del self._signups[key]

    def delete(self, event_id: str, signup_id: str) -> bool:
        with self._lock:
            return self._signups.pop((event_id, signup_id), None) is not None


class InMemoryReportRepository:
    def __init__(self, reports: list[Report] | None = None) -> None:
        self._reports: dict[str, Report] = {r.report_id: r for r in reports or []}
        self._lock = Lock()

    def _change(self, report_id: str, **changes) -> Report | None:
        with self._lock:
            report = self._reports.get(report_id)
            if report is None:
                return None
            updated = replace(report, **changes)
            self._reports[report_id] = updated
            return updated

    def add(self, report: Report) -> None:
        with self._lock:
            self._reports[report.report_id] = report

    def get(self, report_id: str) -> Report | None:
        return self._reports.get(report_id)

    def list_all(self) -> list[Report]:
        return list(self._reports.values())

    def list_for_reporter(self, reporter_id: str) -> list[Report]:
        mine = [r for r in list(self._reports.values()) if r.reporter_id == reporter_id]
        return sorted(mine, key=lambda r: r.created_at, reverse=True)

    def update_details(
        self, report_id: str, title: str, description: str, location: str, place_id: str | None
    ) -> Report | None:
        return self._change(
            report_id, title=title, description=description, location=location, place_id=place_id
        )

    def update_moderation(
        self,
        before: Report,
        hidden: bool | None = None,
        status: ReportStatus | None = None,
    ) -> Report | None:
        with self._lock:
            report = self._reports.get(before.report_id)
            if (report is None) or (
                (report.hidden, report.status, report.event_id)
                != (before.hidden, before.status, before.event_id)
            ):
                return None
            changes: dict = {}
            if hidden is not None:
                changes["hidden"] = hidden
            if status is not None:
                changes["status"] = status
                if status is ReportStatus.OPEN:
                    changes["event_id"] = None
            updated = replace(report, **changes)
            self._reports[before.report_id] = updated
            return updated

    def set_photos(self, report_id: str, photos: tuple[Photo, ...]) -> Report | None:
        return self._change(report_id, photos=photos)

    def set_after_photos(self, report_id: str, photos: tuple[Photo, ...]) -> Report | None:
        return self._change(report_id, after_photos=photos)

    def set_resolution(
        self,
        before: Report,
        status: ReportStatus,
        after_photos: tuple[Photo, ...],
        note: str | None,
        resolved_at: str | None,
    ) -> Report | None:
        with self._lock:
            report = self._reports.get(before.report_id)
            if report is None or (report.status, report.event_id) != (
                before.status,
                before.event_id,
            ):
                return None
            updated = replace(
                report,
                status=status,
                event_id=None,
                after_photos=after_photos,
                resolution_note=note if after_photos else None,
                resolved_at=resolved_at if after_photos else None,
            )
            self._reports[before.report_id] = updated
            return updated

    def delete(self, report_id: str) -> bool:
        with self._lock:
            return self._reports.pop(report_id, None) is not None

    def claim_for_event(self, report_id: str, event_id: str) -> bool:
        with self._lock:
            report = self._reports.get(report_id)
            if report is None or report.hidden or report.status is not ReportStatus.OPEN:
                return False
            self._reports[report_id] = replace(
                report, status=ReportStatus.PLANNED, event_id=event_id
            )
            return True

    def update_link(self, report_id: str, event_id: str, status: ReportStatus) -> Report | None:
        with self._lock:
            report = self._reports.get(report_id)
            if report is None or report.event_id != event_id:
                return None
            linked = None if status is ReportStatus.OPEN else event_id
            updated = replace(report, status=status, event_id=linked)
            self._reports[report_id] = updated
            return updated

    def anonymise_reporter(self, report_id: str) -> Report | None:
        return self._change(report_id, reporter_id=None, reporter_name=None)


class InMemoryDailyQuota:
    def __init__(self) -> None:
        self._used: dict[tuple[str, str], int] = {}
        self._lock = Lock()

    def try_consume(self, user_id: str, day: str, limit: int) -> bool:
        with self._lock:
            used = self._used.get((user_id, day), 0)
            if used >= limit:
                return False
            self._used[(user_id, day)] = used + 1
            return True


class InMemoryContributionRepository:
    def __init__(self, contributions: list[Contribution] | None = None) -> None:
        self._credits: dict[tuple[str, str], Contribution] = {
            (c.user_id, c.item): c for c in contributions or []
        }
        self._lock = Lock()

    def credit(self, contribution: Contribution) -> None:
        with self._lock:
            self._credits[(contribution.user_id, contribution.item)] = contribution

    def withdraw(self, item: str) -> None:
        with self._lock:
            for key in [k for k in self._credits if k[1] == item]:
                del self._credits[key]

    def for_user(self, user_id: str) -> list[Contribution]:
        return [c for c in list(self._credits.values()) if c.user_id == user_id]

    def delete_user(self, user_id: str) -> None:
        with self._lock:
            for key in [k for k in self._credits if k[0] == user_id]:
                del self._credits[key]
