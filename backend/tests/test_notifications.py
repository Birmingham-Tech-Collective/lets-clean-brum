"""The emails sent when an event changes: who gets them, and what they say."""

import pytest

from app.application.notifications import format_when
from app.domain import Signup, signup_id_for
from tests.fakes import MODERATOR, auth


def make_signup(
    event_id: str,
    name: str = "Gail Guest",
    email: str = "gail@example.org",
    token: str = "gail-token",
    **overrides,
) -> Signup:
    return Signup(
        signup_id=signup_id_for(event_id, email),
        event_id=event_id,
        name=name,
        email=email,
        user_id=None,
        created_at="2027-01-04T09:00:00+00:00",
        unsubscribe_token=token,
        **overrides,
    )


@pytest.fixture
def event(client, valid_body, organiser) -> dict:
    return client.post("/events", json=valid_body, headers=organiser).json()


@pytest.fixture
def attendees(signups, event):
    signups.add(make_signup(event["event_id"], "Gail Guest", "gail@example.org", "gail-token"))
    signups.add(make_signup(event["event_id"], "Gus <b>", "gus@example.org", "gus-token"))


def test_format_when():
    assert format_when("2027-01-09T10:00") == "Sat 9 Jan, 10:00"
    assert format_when("2027-12-12T09:05") == "Sun 12 Dec, 09:05"


def test_editing_details_emails_every_attendee_what_changed(
    client, event, attendees, notifier, organiser
):
    response = client.patch(
        f"/events/{event['event_id']}",
        json={"location": "Cannon Hill Park, café", "date_time": "2027-01-16T10:30"},
        headers=organiser,
    )
    assert response.status_code == 200

    assert sorted(e.to for e in notifier.sent) == ["gail@example.org", "gus@example.org"]
    gail = next(e for e in notifier.sent if e.to == "gail@example.org")
    assert gail.subject == "Updated: Cannon Hill Park litter pick"
    assert "Hi Gail Guest," in gail.text
    assert "Location: Cannon Hill Park, main gate → Cannon Hill Park, café" in gail.text
    assert "When: Sat 9 Jan, 10:00 → Sat 16 Jan, 10:30" in gail.text
    assert "Title:" not in gail.text  # only what changed
    assert "Meet at: Cannon Hill Park, café" in gail.text
    assert f"https://clean.example/events/{event['event_id']}" in gail.text
    assert "https://clean.example/unsubscribe?token=gail-token" in gail.text
    assert "gus-token" not in gail.text  # each email carries only its own link
    assert "https://clean.example/unsubscribe?token=gail-token" in gail.html
    assert "Cannon Hill Park, café" in gail.html


def test_email_html_escapes_what_people_typed(client, event, attendees, notifier, organiser):
    client.patch(
        f"/events/{event['event_id']}", json={"title": "<script>x</script> & co"}, headers=organiser
    )
    gus = next(e for e in notifier.sent if e.to == "gus@example.org")
    assert "<script>" not in gus.html
    assert "&lt;script&gt;" in gus.html
    assert "Hi Gus &lt;b&gt;," in gus.html
    assert "<script>x</script> & co" in gus.text  # plain text is left alone


def test_subjects_stay_on_one_line(client, event, attendees, notifier, organiser):
    client.patch(
        f"/events/{event['event_id']}",
        json={"title": "Line one\nBcc: evil@example.org"},
        headers=organiser,
    )
    assert all("\n" not in e.subject for e in notifier.sent)


def test_a_refused_edit_sends_nothing(client, event, attendees, notifier, other_user):
    client.patch(f"/events/{event['event_id']}", json={"title": "Hijack"}, headers=other_user)
    client.patch(f"/events/{event['event_id']}", json={"title": ""}, headers=auth(MODERATOR))
    assert notifier.sent == []


def test_an_edit_that_changes_nothing_sends_nothing(client, event, attendees, notifier, organiser):
    client.patch(f"/events/{event['event_id']}", json={"title": event["title"]}, headers=organiser)
    assert notifier.sent == []


def test_cancelling_emails_everyone_signed_up(client, event, attendees, notifier, organiser):
    client.patch(f"/events/{event['event_id']}", json={"status": "cancelled"}, headers=organiser)

    assert sorted(e.to for e in notifier.sent) == ["gail@example.org", "gus@example.org"]
    email = notifier.sent[0]
    assert email.subject == "Cancelled: Cannon Hill Park litter pick"
    assert "has been cancelled" in email.text
    assert "unsubscribe?token=" in email.text


def test_cancelling_twice_only_emails_once(client, event, attendees, notifier, moderator):
    for _ in range(2):
        client.patch(
            f"/events/{event['event_id']}", json={"status": "cancelled"}, headers=moderator
        )
    assert len(notifier.sent) == 2


def test_reopening_a_cancelled_event_emails_the_status_change(
    client, event, attendees, notifier, moderator
):
    path = f"/events/{event['event_id']}"
    client.patch(path, json={"status": "cancelled"}, headers=moderator)
    notifier.sent.clear()
    client.patch(path, json={"status": "upcoming"}, headers=moderator)
    assert len(notifier.sent) == 2
    assert notifier.sent[0].subject.startswith("Updated:")
    assert "Status: cancelled → upcoming" in notifier.sent[0].text


def test_marking_an_event_completed_is_not_news(client, event, attendees, notifier, moderator):
    client.patch(f"/events/{event['event_id']}", json={"status": "completed"}, headers=moderator)
    assert notifier.sent == []


def test_editing_a_cancelled_event_sends_nothing(client, event, attendees, notifier, moderator):
    path = f"/events/{event['event_id']}"
    client.patch(path, json={"status": "cancelled"}, headers=moderator)
    notifier.sent.clear()
    client.patch(path, json={"title": "Renamed"}, headers=moderator)
    assert notifier.sent == []


def test_deleting_an_upcoming_event_says_cancelled_then_removes_the_signups(
    client, event, attendees, notifier, signups, moderator
):
    assert client.delete(f"/events/{event['event_id']}", headers=moderator).status_code == 204

    assert sorted(e.to for e in notifier.sent) == ["gail@example.org", "gus@example.org"]
    assert all(e.subject == "Cancelled: Cannon Hill Park litter pick" for e in notifier.sent)
    assert signups.list_for_event(event["event_id"]) == []


def test_deleting_an_already_cancelled_event_does_not_email_again(
    client, event, attendees, notifier, moderator
):
    path = f"/events/{event['event_id']}"
    client.patch(path, json={"status": "cancelled"}, headers=moderator)
    notifier.sent.clear()
    client.delete(path, headers=moderator)
    assert notifier.sent == []


def test_a_refused_delete_sends_nothing_and_keeps_the_signups(
    client, event, attendees, notifier, signups, other_user
):
    assert client.delete(f"/events/{event['event_id']}", headers=other_user).status_code == 403
    assert notifier.sent == []
    assert len(signups.list_for_event(event["event_id"])) == 2


def test_people_who_unsubscribed_get_nothing(client, event, attendees, notifier, organiser):
    client.post("/unsubscribe", json={"token": "gus-token"})
    client.patch(f"/events/{event['event_id']}", json={"title": "New"}, headers=organiser)
    assert [e.to for e in notifier.sent] == ["gail@example.org"]


def test_only_people_signed_up_to_that_event_are_emailed(
    client, event, attendees, notifier, signups, organiser, valid_body
):
    other = client.post("/events", json=valid_body, headers=organiser).json()
    signups.add(make_signup(other["event_id"], "Elsewhere", "else@example.org", "else-token"))
    client.patch(f"/events/{event['event_id']}", json={"title": "New"}, headers=organiser)
    assert "else@example.org" not in [e.to for e in notifier.sent]


def test_a_failing_mail_server_does_not_block_the_change_or_other_recipients(
    client, event, attendees, notifier, organiser, caplog
):
    original = notifier.send

    def flaky(email):
        if email.to == "gail@example.org":
            raise ConnectionError("SMTP is down")
        original(email)

    notifier.send = flaky

    response = client.patch(
        f"/events/{event['event_id']}", json={"title": "Still saved"}, headers=organiser
    )

    assert response.status_code == 200
    assert client.get(f"/events/{event['event_id']}").json()["title"] == "Still saved"
    assert [e.to for e in notifier.sent] == ["gus@example.org"]
    assert "gail@example.org" in caplog.text


def test_the_event_is_gone_before_anyone_is_told_it_is_cancelled(
    client, event, attendees, notifier, repository, moderator
):
    seen = []
    original = notifier.send

    def record(email):
        seen.append(repository.get(event["event_id"]))
        original(email)

    notifier.send = record
    client.delete(f"/events/{event['event_id']}", headers=moderator)
    assert len(seen) == 2
    assert seen == [None, None]


def test_a_race_on_delete_sends_no_cancellation(
    client, event, attendees, notifier, repository, signups, moderator
):
    """If another request deletes the event first, ours finds nothing to cancel and says nothing."""
    repository.delete = lambda event_id: False
    assert client.delete(f"/events/{event['event_id']}", headers=moderator).status_code == 404
    assert notifier.sent == []
    assert len(signups.list_for_event(event["event_id"])) == 2


def test_delete_retries_removing_signups_and_logs_what_is_left(
    client, event, attendees, notifier, signups, moderator, caplog
):
    calls = []

    def broken(event_id):
        calls.append(event_id)
        raise OSError("throttled")

    signups.delete_for_event = broken

    assert client.delete(f"/events/{event['event_id']}", headers=moderator).status_code == 204

    assert len(calls) == 3
    assert "Orphaned sign-ups left" in caplog.text
    assert len(notifier.sent) == 2  # attendees are still told


def test_delete_succeeds_if_a_retry_removes_the_signups(
    client, event, attendees, signups, moderator
):
    original = signups.delete_for_event
    attempts = []

    def flaky(event_id):
        attempts.append(1)
        if len(attempts) == 1:
            raise OSError("throttled")
        original(event_id)

    signups.delete_for_event = flaky
    client.delete(f"/events/{event['event_id']}", headers=moderator)
    assert len(attempts) == 2
    assert signups.list_for_event(event["event_id"]) == []


def test_emails_go_out_in_parallel_but_never_more_than_eight_at_once(
    client, event, signups, notifier, organiser
):
    import threading
    import time

    for i in range(20):
        signups.add(make_signup(event["event_id"], f"P{i}", f"p{i}@example.org", f"t{i}"))
    lock = threading.Lock()
    state = {"now": 0, "peak": 0}
    original = notifier.send

    def slow(email):
        with lock:
            state["now"] += 1
            state["peak"] = max(state["peak"], state["now"])
        time.sleep(0.02)
        original(email)
        with lock:
            state["now"] -= 1

    notifier.send = slow
    client.patch(f"/events/{event['event_id']}", json={"title": "New"}, headers=organiser)

    assert len(notifier.sent) == 20
    assert 1 < state["peak"] <= 8
