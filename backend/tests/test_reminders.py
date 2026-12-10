"""The morning "happening today" job."""

from datetime import UTC, datetime

import pytest

from app.application.notifications import AttendeeNotifications
from app.application.use_cases import SendTodayReminders
from app.domain import Event, EventStatus
from tests.fakes import FakeClock
from tests.test_notifications import make_signup


def make_event(event_id: str, date_time: str, status=EventStatus.UPCOMING) -> Event:
    return Event(
        event_id=event_id,
        title=f"Pick {event_id}",
        description="Bring gloves",
        location="Digbeth",
        date_time=date_time,
        status=status,
        created_at="2027-01-01T10:00:00+00:00",
    )


@pytest.fixture
def job(repository, signups, notifier, clock) -> SendTodayReminders:
    notifications = AttendeeNotifications(signups, notifier, "https://clean.example")
    return SendTodayReminders(repository, signups, notifications, clock)


def at_utc(*args) -> FakeClock:
    return FakeClock(datetime(*args, tzinfo=UTC))


def test_emails_everyone_signed_up_to_todays_upcoming_events(
    job, repository, signups, notifier, clock
):
    repository.add(make_event("today", "2027-01-04T14:00"))
    signups.add(make_signup("today", "Gail", "gail@example.org", "t1"))
    signups.add(make_signup("today", "Gus", "gus@example.org", "t2"))

    assert job.execute() == 2

    assert sorted(e.to for e in notifier.sent) == ["gail@example.org", "gus@example.org"]
    gail = next(e for e in notifier.sent if e.to == "gail@example.org")
    assert gail.subject == "Today: Pick today"
    assert "Hi Gail," in gail.text
    assert "happening today" in gail.text
    assert "When: Mon 4 Jan, 14:00" in gail.text
    assert "Meet at: Digbeth" in gail.text
    assert "https://clean.example/events/today" in gail.text
    assert "https://clean.example/unsubscribe?token=t1" in gail.text
    assert "https://clean.example/unsubscribe?token=t1" in gail.html


def test_only_todays_upcoming_events_count(job, repository, signups, notifier):
    # The fake clock says Monday 4 January 2027, 09:00 in Birmingham.
    for event in (
        make_event("yesterday", "2027-01-03T23:59"),
        make_event("today-early", "2027-01-04T09:01"),
        make_event("already-started", "2027-01-04T08:59"),
        make_event("starting-now", "2027-01-04T09:00"),
        make_event("today-late", "2027-01-04T23:59"),
        make_event("tomorrow", "2027-01-05T00:00"),
        make_event("cancelled", "2027-01-04T10:00", EventStatus.CANCELLED),
        make_event("completed", "2027-01-04T11:00", EventStatus.COMPLETED),
    ):
        repository.add(event)
        signups.add(make_signup(event.event_id))

    assert job.execute() == 2
    assert sorted(e.subject for e in notifier.sent) == [
        "Today: Pick today-early",
        "Today: Pick today-late",
    ]


def test_events_with_nobody_signed_up_send_nothing(job, repository, notifier):
    repository.add(make_event("today", "2027-01-04T14:00"))
    assert job.execute() == 0
    assert notifier.sent == []


def test_running_twice_in_a_day_only_sends_once(job, repository, signups, notifier):
    repository.add(make_event("today", "2027-01-04T14:00"))
    signups.add(make_signup("today"))

    assert job.execute() == 1
    assert job.execute() == 0

    assert len(notifier.sent) == 1
    assert signups.list_for_event("today")[0].reminded_on == "2027-01-04"


def test_someone_who_signs_up_after_the_first_run_is_reminded_on_the_next(
    job, repository, signups, notifier
):
    repository.add(make_event("today", "2027-01-04T14:00"))
    signups.add(make_signup("today", "Gail", "gail@example.org", "t1"))
    job.execute()
    signups.add(make_signup("today", "Late", "late@example.org", "t2"))

    assert job.execute() == 1
    assert sorted(e.to for e in notifier.sent) == ["gail@example.org", "late@example.org"]


def test_a_failed_send_is_retried_and_does_not_stop_the_others(job, repository, signups, notifier):
    repository.add(make_event("today", "2027-01-04T14:00"))
    signups.add(make_signup("today", "Gail", "gail@example.org", "t1"))
    signups.add(make_signup("today", "Gus", "gus@example.org", "t2"))
    original = notifier.send
    notifier.send = lambda email: (
        (_ for _ in ()).throw(OSError("down")) if "gail" in email.to else original(email)
    )

    assert job.execute() == 1
    assert [e.to for e in notifier.sent] == ["gus@example.org"]
    # The failed claim was released, so Gail isn't stuck as "already reminded".
    assert signups.find("today", "gail@example.org").reminded_on is None

    notifier.send = original
    assert job.execute() == 1
    assert [e.to for e in notifier.sent] == ["gus@example.org", "gail@example.org"]


def test_unsubscribed_people_are_not_reminded(job, repository, signups, notifier):
    repository.add(make_event("today", "2027-01-04T14:00"))
    signups.add(make_signup("today", "Gail", "gail@example.org", "t1"))
    signups.add(make_signup("today", "Gus", "gus@example.org", "t2"))
    signups.delete("today", signups.get_by_token("t2").signup_id)

    job.execute()
    assert [e.to for e in notifier.sent] == ["gail@example.org"]


def test_today_is_the_london_date_not_the_utc_date(repository, signups, notifier):
    # 23:30 UTC on 5 July is 00:30 BST on 6 July: "today" is the 6th.
    repository.add(make_event("fifth", "2027-07-05T18:00"))
    repository.add(make_event("sixth", "2027-07-06T18:00"))
    signups.add(make_signup("fifth"))
    signups.add(make_signup("sixth"))
    notifications = AttendeeNotifications(signups, notifier, "https://clean.example")

    SendTodayReminders(repository, signups, notifications, at_utc(2027, 7, 5, 23, 30)).execute()

    assert [e.subject for e in notifier.sent] == ["Today: Pick sixth"]


def test_the_seven_oclock_run_is_the_same_date_all_year(repository, signups, notifier):
    notifications = AttendeeNotifications(signups, notifier, "https://clean.example")
    repository.add(make_event("summer", "2027-07-06T10:00"))
    repository.add(make_event("winter", "2027-12-07T10:00"))
    signups.add(make_signup("summer"))
    signups.add(make_signup("winter"))

    # 07:00 London is 06:00 UTC in BST, and 07:00 UTC in GMT.
    for clock in (at_utc(2027, 7, 6, 6, 0), at_utc(2027, 12, 7, 7, 0)):
        SendTodayReminders(repository, signups, notifications, clock).execute()

    assert sorted(e.subject for e in notifier.sent) == ["Today: Pick summer", "Today: Pick winter"]


def test_unconfirmed_signups_are_never_reminded(job, repository, signups, notifier):
    repository.add(make_event("today", "2027-01-04T14:00"))
    signups.add(make_signup("today", "Gail", "gail@example.org", "t1", confirmed=False))
    signups.add(make_signup("today", "Gus", "gus@example.org", "t2"))
    assert job.execute() == 1
    assert [e.to for e in notifier.sent] == ["gus@example.org"]


def test_events_that_have_already_started_are_skipped(job, repository, signups, notifier):
    repository.add(make_event("today", "2027-01-04T08:30"))  # the clock says 09:00
    signups.add(make_signup("today"))
    assert job.execute() == 0
    assert notifier.sent == []


def test_overlapping_runs_cannot_both_send(repository, signups, notifier, clock):
    """Two Lambda invocations at once: the claim is atomic, so each person gets one email."""
    from concurrent.futures import ThreadPoolExecutor

    repository.add(make_event("today", "2027-01-04T14:00"))
    for i in range(20):
        signups.add(make_signup("today", f"P{i}", f"p{i}@example.org", f"t{i}"))
    notifications = AttendeeNotifications(signups, notifier, "https://clean.example")
    jobs = [SendTodayReminders(repository, signups, notifications, clock) for _ in range(4)]

    with ThreadPoolExecutor(max_workers=4) as pool:
        totals = list(pool.map(lambda job: job.execute(), jobs))

    assert sum(totals) == 20
    assert sorted(e.to for e in notifier.sent) == sorted(f"p{i}@example.org" for i in range(20))


def test_a_failure_recording_the_claim_does_not_abort_the_run(
    job, repository, signups, notifier, caplog
):
    repository.add(make_event("today", "2027-01-04T14:00"))
    signups.add(make_signup("today", "Gail", "gail@example.org", "t1"))
    signups.add(make_signup("today", "Gus", "gus@example.org", "t2"))
    original = signups.claim_reminder

    def flaky(event_id, signup_id, day):
        if signup_id == signups.find("today", "gail@example.org").signup_id:
            raise OSError("throttled")
        return original(event_id, signup_id, day)

    signups.claim_reminder = flaky

    assert job.execute() == 1
    assert [e.to for e in notifier.sent] == ["gus@example.org"]
    assert "gail@example.org" in caplog.text
    # Gus is not emailed again on the next run; Gail, whose claim failed, finally is.
    signups.claim_reminder = original
    assert job.execute() == 1
    assert sorted(e.to for e in notifier.sent) == ["gail@example.org", "gus@example.org"]


def test_a_failure_releasing_the_claim_does_not_abort_the_run(job, repository, signups, notifier):
    repository.add(make_event("today", "2027-01-04T14:00"))
    signups.add(make_signup("today", "Gail", "gail@example.org", "t1"))
    signups.add(make_signup("today", "Gus", "gus@example.org", "t2"))
    original = notifier.send
    notifier.send = lambda email: (
        (_ for _ in ()).throw(OSError("down")) if "gail" in email.to else original(email)
    )
    signups.release_reminder = lambda *args: (_ for _ in ()).throw(OSError("throttled"))
    assert job.execute() == 1
