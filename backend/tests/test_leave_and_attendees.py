"""Leaving a clean-up, the organiser's attendee list, and how long sign-ups are kept."""

from datetime import UTC, datetime, timedelta

import pytest

from tests.fakes import ORGANISER, OTHER_USER, auth

GUEST = {"name": "Gail Guest", "email": "gail@example.org"}
STARTS_EXPIRES = int(datetime(2027, 2, 8, 10, 0, tzinfo=UTC).timestamp())  # 30 days after 10:00


@pytest.fixture
def posted(client, valid_body, organiser) -> dict:
    return client.post("/events", json=valid_body, headers=organiser).json()


def join(client, headers, event_id="event-1"):
    return client.post(f"/events/{event_id}/signups", json={}, headers=headers)


def leave(client, headers=None, event_id="event-1"):
    return client.delete(f"/events/{event_id}/signups/me", headers=headers or {})


def attendees(client, headers=None, event_id="event-1"):
    return client.get(f"/events/{event_id}/signups", headers=headers or {})


def count(client) -> int:
    return client.get("/events/event-1/signups/count").json()["count"]


def confirm_guest(client, signups):
    client.post("/events/event-1/signups", json=GUEST)
    token = signups.find("event-1", GUEST["email"]).unsubscribe_token
    client.post("/signups/confirm", json={"token": token})


# --- leaving -----------------------------------------------------------------------------


def test_leaving_removes_your_signup(client, posted, other_user, signups):
    join(client, other_user)
    assert count(client) == 1

    assert leave(client, other_user).status_code == 204

    assert count(client) == 0
    assert signups.list_for_event("event-1") == []
    assert client.get("/me/signups", headers=other_user).json() == []


def test_leaving_twice_is_a_404(client, posted, other_user):
    join(client, other_user)
    assert leave(client, other_user).status_code == 204
    assert leave(client, other_user).status_code == 404


def test_leaving_when_never_signed_up_is_a_404(client, posted, other_user):
    assert leave(client, other_user).status_code == 404


def test_leaving_only_removes_your_own_signup(client, posted, organiser, other_user):
    join(client, organiser)
    join(client, other_user)
    leave(client, other_user)
    assert count(client) == 1


def test_a_pending_guest_signup_with_your_email_is_not_yours_to_leave(
    client, posted, signups, other_user
):
    client.post("/events/event-1/signups", json={"name": "Sam", "email": "sam@example.org"})
    assert leave(client, other_user).status_code == 404
    assert len(signups.list_for_event("event-1")) == 1


def test_leaving_needs_an_account(client, posted):
    assert leave(client).status_code == 401


def test_leaving_an_unknown_event_is_a_404(client, other_user):
    assert leave(client, other_user, event_id="nope").status_code == 404


@pytest.mark.parametrize("status", ["cancelled", "completed"])
def test_leaving_a_clean_up_that_is_not_upcoming_is_a_409(
    client, posted, other_user, moderator, status
):
    join(client, other_user)
    client.patch("/events/event-1", json={"status": status}, headers=moderator)

    response = leave(client, other_user)

    assert response.status_code == 409
    assert response.json() == {"detail": "This clean-up is no longer upcoming"}


def test_you_can_sign_up_again_after_leaving(client, posted, other_user):
    join(client, other_user)
    leave(client, other_user)
    assert join(client, other_user).status_code == 200
    assert count(client) == 1


# --- who's coming ------------------------------------------------------------------------


def test_the_organiser_sees_names_in_signup_order_and_never_emails(
    client, posted, organiser, other_user, signups, clock
):
    join(client, other_user)
    clock.current += timedelta(minutes=5)
    confirm_guest(client, signups)
    clock.current += timedelta(minutes=5)
    join(client, auth(ORGANISER))
    # an unconfirmed guest is not listed
    client.post("/events/event-1/signups", json={"name": "Pending Pat", "email": "p@example.org"})

    response = attendees(client, organiser)

    assert response.status_code == 200
    assert [(a["name"], a["guest"]) for a in response.json()] == [
        ("Sam Someone", False),
        ("Gail Guest", True),
        ("Olivia Organiser", False),
    ]
    assert response.json()[0]["signed_up_at"] == "2027-01-04T09:00:00+00:00"
    assert set(response.json()[0]) == {"name", "signed_up_at", "guest"}
    assert "@" not in response.text


def test_the_organiser_sees_who_is_coming_even_after_the_event_ends(
    client, posted, organiser, other_user, moderator
):
    join(client, other_user)
    client.patch("/events/event-1", json={"status": "completed"}, headers=moderator)
    assert [a["name"] for a in attendees(client, organiser).json()] == ["Sam Someone"]


def test_a_moderator_who_is_not_the_organiser_cannot_see_the_names(
    client, posted, other_user, moderator
):
    join(client, other_user)
    assert attendees(client, moderator).status_code == 403
    # ...but can still see how many are going, like everyone.
    assert client.get("/events/event-1/signups/count").json() == {"count": 1}


def test_everyone_can_see_how_many_are_going_but_not_who(client, posted, organiser, other_user):
    join(client, other_user)
    assert client.get("/events/event-1/signups/count").json() == {"count": 1}
    assert attendees(client, None).status_code == 401
    assert attendees(client, other_user).status_code == 403
    assert attendees(client, organiser).status_code == 200


def test_nobody_has_signed_up_yet_is_an_empty_list(client, posted, organiser):
    assert attendees(client, organiser).json() == []


def test_other_signed_in_users_cannot_see_who_is_coming(client, posted, other_user):
    join(client, other_user)  # even someone who is going
    assert attendees(client, other_user).status_code == 403


def test_the_organiser_of_a_different_event_cannot_see_the_list(client, posted, valid_body):
    rival = auth(OTHER_USER)
    client.post("/events", json=valid_body, headers=rival)  # event-2
    assert attendees(client, rival, event_id="event-1").status_code == 403


def test_anonymous_visitors_and_guests_cannot_see_who_is_coming(client, posted):
    assert attendees(client).status_code == 401
    client.post("/events/event-1/signups", json=GUEST)
    assert attendees(client).status_code == 401


def test_the_list_for_an_unknown_event_is_a_404(client, organiser):
    assert attendees(client, organiser, event_id="nope").status_code == 404


def test_an_expired_signup_is_not_listed(client, posted, organiser, other_user, clock):
    join(client, other_user)
    clock.current = datetime(2027, 3, 1, tzinfo=UTC)
    assert attendees(client, organiser).json() == []


# --- retention ---------------------------------------------------------------------------


def test_a_signed_in_signup_is_kept_until_30_days_after_the_event_starts(
    client, posted, other_user, signups
):
    join(client, other_user)
    assert signups.find("event-1", "sam@example.org").expires_at == STARTS_EXPIRES


def test_retention_follows_birmingham_time_in_summer(client, valid_body, organiser, signups):
    client.post("/events", json={**valid_body, "date_time": "2027-07-10T10:00"}, headers=organiser)
    join(client, organiser)
    # 10:00 BST is 09:00 UTC
    expected = int(datetime(2027, 8, 9, 9, 0, tzinfo=UTC).timestamp())
    assert signups.find("event-1", "olivia@example.org").expires_at == expected


def test_retention_keeps_wall_clock_time_across_the_autumn_clock_change(
    client, valid_body, organiser, signups, clock
):
    clock.current = datetime(2026, 9, 1, 9, 0, tzinfo=UTC)
    client.post("/events", json={**valid_body, "date_time": "2026-10-10T18:00"}, headers=organiser)
    join(client, organiser)
    # 18:00 BST start; 30 days on the clocks are back to GMT: 18:00 local is 18:00Z, not 17:00Z
    expected = int(datetime(2026, 11, 9, 18, 0, tzinfo=UTC).timestamp())
    assert signups.find("event-1", "olivia@example.org").expires_at == expected


def test_retention_keeps_wall_clock_time_across_the_spring_clock_change(
    client, valid_body, organiser, signups
):
    client.post("/events", json={**valid_body, "date_time": "2027-03-10T18:00"}, headers=organiser)
    join(client, organiser)
    # 18:00 GMT start; 30 days later it's BST, so 18:00 local is 17:00Z (not 18:00Z)
    expected = int(datetime(2027, 4, 9, 17, 0, tzinfo=UTC).timestamp())
    assert signups.find("event-1", "olivia@example.org").expires_at == expected


def test_confirming_after_the_event_has_gone_still_sets_an_expiry(
    client, posted, signups, repository, clock
):
    client.post("/events/event-1/signups", json=GUEST)
    token = signups.find("event-1", GUEST["email"]).unsubscribe_token
    repository.delete("event-1")
    assert client.post("/signups/confirm", json={"token": token}).status_code == 200
    stored = signups.find("event-1", GUEST["email"])
    assert stored.expires_at == int((clock.now() + timedelta(days=30)).timestamp())


def test_a_lost_race_to_leave_is_a_404(client, posted, other_user, signups, monkeypatch):
    join(client, other_user)
    monkeypatch.setattr(signups, "delete", lambda event_id, signup_id: False)
    assert leave(client, other_user).status_code == 404


def test_the_organiser_can_see_the_list_at_any_status_and_event_out_says_so(
    client, posted, organiser, other_user, moderator
):
    client.patch("/events/event-1", json={"status": "cancelled"}, headers=organiser)
    flags = lambda headers: client.get("/events/event-1", headers=headers).json()  # noqa: E731
    assert flags(organiser)["can_view_attendees"] is True
    assert flags(organiser)["can_edit"] is False  # cancelled: details are locked
    assert flags(moderator)["can_view_attendees"] is False
    assert flags(other_user)["can_view_attendees"] is False
    assert client.get("/events/event-1").json()["can_view_attendees"] is False
    assert attendees(client, organiser).status_code == 200


def test_confirming_a_guest_replaces_the_seven_day_expiry(client, posted, signups, clock):
    client.post("/events/event-1/signups", json=GUEST)
    pending = signups.find("event-1", GUEST["email"])
    assert pending.expires_at == int((clock.now() + timedelta(days=7)).timestamp())

    confirm_guest(client, signups)

    assert signups.find("event-1", GUEST["email"]).expires_at == STARTS_EXPIRES


def test_signing_in_after_a_guest_signup_confirms_it_with_the_retention_expiry(
    client, posted, signups
):
    client.post("/events/event-1/signups", json={"name": "Sam", "email": "sam@example.org"})
    join(client, auth(OTHER_USER))
    stored = signups.find("event-1", "sam@example.org")
    assert stored.confirmed is True
    assert stored.expires_at == STARTS_EXPIRES


def test_changing_the_date_moves_confirmed_signups_but_not_pending_ones(
    client, posted, organiser, other_user, signups
):
    join(client, other_user)
    client.post("/events/event-1/signups", json=GUEST)
    pending_expiry = signups.find("event-1", GUEST["email"]).expires_at

    response = client.patch(
        "/events/event-1", json={"date_time": "2027-03-01T18:30"}, headers=organiser
    )

    assert response.status_code == 200
    expected = int(datetime(2027, 3, 31, 17, 30, tzinfo=UTC).timestamp())  # 18:30 BST
    assert signups.find("event-1", "sam@example.org").expires_at == expected
    assert signups.find("event-1", GUEST["email"]).expires_at == pending_expiry


def test_other_edits_leave_the_expiry_alone(client, posted, organiser, other_user, signups):
    join(client, other_user)
    client.patch("/events/event-1", json={"title": "New title"}, headers=organiser)
    assert signups.find("event-1", "sam@example.org").expires_at == STARTS_EXPIRES
