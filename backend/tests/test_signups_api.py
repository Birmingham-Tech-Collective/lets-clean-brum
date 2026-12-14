from datetime import UTC, datetime, timedelta

import pytest

from app.domain import signup_id_for

PENDING = {"status": "check_your_email"}
GUEST = {"name": "Gail Guest", "email": "Gail@Example.org"}
GAIL = "gail@example.org"
# The clean-up starts 2027-01-09 10:00 (GMT), so sign-ups are kept until 2027-02-08 10:00 UTC.
EXPIRES_AT = int(datetime(2027, 2, 8, 10, 0, tzinfo=UTC).timestamp())


@pytest.fixture
def posted(client, valid_body, organiser) -> dict:
    return client.post("/events", json=valid_body, headers=organiser).json()


def sign_up(client, headers=None, body=None, event_id="event-1"):
    return client.post(f"/events/{event_id}/signups", json=body or {}, headers=headers or {})


def confirmed_guest(client, signups, body=GUEST, event_id="event-1"):
    """Sign up as a guest and click the link in the confirmation email."""
    sign_up(client, body=body, event_id=event_id)
    token = signups.find(event_id, body["email"].lower()).unsubscribe_token
    assert client.post("/signups/confirm", json={"token": token}).status_code == 200
    return token


def count(client, event_id="event-1") -> int:
    return client.get(f"/events/{event_id}/signups/count").json()["count"]


# --- guests: privacy ---------------------------------------------------------------------


def test_a_guest_always_gets_the_same_fixed_answer(client, posted, signups, notifier):
    new = sign_up(client, body=GUEST)
    repeat = sign_up(client, body={"name": "Someone Else", "email": "GAIL@example.org"})
    assert new.status_code == repeat.status_code == 200
    assert new.json() == repeat.json() == PENDING

    confirmed_guest(client, signups)
    after_confirming = sign_up(client, body={"name": "Mallory", "email": GAIL})
    assert after_confirming.status_code == 200
    assert after_confirming.json() == PENDING


def test_a_duplicate_never_reveals_the_stored_name_or_email(client, posted, signups):
    confirmed_guest(client, signups, {"name": "Secret Name", "email": "victim@example.org"})
    response = sign_up(client, body={"name": "x", "email": "victim@example.org"})
    assert response.json() == PENDING
    assert "Secret" not in response.text
    assert "victim" not in response.text
    assert "signup_id" not in response.text


def test_validation_errors_still_say_what_is_wrong(client, posted):
    assert sign_up(client, body={"name": "Gail"}).status_code == 422


# --- guests: double opt-in ---------------------------------------------------------------


def test_a_guest_signup_is_pending_and_sends_one_confirmation(client, posted, signups, notifier):
    sign_up(client, body=GUEST)

    [stored] = signups.list_for_event("event-1")
    assert stored.confirmed is False
    assert stored.user_id is None
    assert stored.name == "Gail Guest"
    assert stored.email == GAIL
    assert stored.expires_at is not None
    assert count(client) == 0  # not counted until confirmed

    [email] = notifier.sent
    assert email.to == GAIL
    assert email.subject == "Confirm you're coming to Cannon Hill Park litter pick"
    assert f"https://clean.example/confirm?token={stored.unsubscribe_token}" in email.text
    assert f"https://clean.example/confirm?token={stored.unsubscribe_token}" in email.html
    assert "Hi Gail Guest," in email.text


def test_confirming_counts_the_signup_and_keeps_it_until_30_days_after_the_event(
    client, posted, signups, notifier
):
    sign_up(client, body=GUEST)
    token = signups.find("event-1", GAIL).unsubscribe_token

    response = client.post("/signups/confirm", json={"token": token})

    assert response.status_code == 200
    assert response.json() == {"event_id": "event-1", "event_title": posted["title"]}
    stored = signups.find("event-1", GAIL)
    assert stored.confirmed is True
    assert stored.expires_at == EXPIRES_AT
    assert count(client) == 1
    assert len(notifier.sent) == 1  # confirming sends nothing more


def test_confirming_twice_is_fine(client, posted, signups):
    token = confirmed_guest(client, signups)
    assert client.post("/signups/confirm", json={"token": token}).status_code == 200
    assert count(client) == 1


def test_confirm_needs_a_real_token(client, posted):
    assert client.post("/signups/confirm", json={"token": "guess"}).status_code == 404
    assert client.post("/signups/confirm", json={}).status_code == 422
    assert client.post("/signups/confirm", json={"token": "x" * 201}).status_code == 422


def test_unconfirmed_signups_get_no_other_email(client, posted, signups, notifier, organiser):
    sign_up(client, body=GUEST)
    notifier.sent.clear()
    client.patch("/events/event-1", json={"title": "Renamed"}, headers=organiser)
    client.patch("/events/event-1", json={"status": "cancelled"}, headers=organiser)
    assert notifier.sent == []


def test_repeating_a_pending_signup_resends_at_most_every_ten_minutes(
    client, posted, signups, notifier, clock
):
    sign_up(client, body=GUEST)
    sign_up(client, body=GUEST)  # straight away: nothing
    assert len(notifier.sent) == 1

    clock.current += timedelta(minutes=9, seconds=59)
    sign_up(client, body=GUEST)
    assert len(notifier.sent) == 1

    clock.current += timedelta(seconds=2)
    sign_up(client, body=GUEST)
    assert len(notifier.sent) == 2
    sign_up(client, body=GUEST)
    assert len(notifier.sent) == 2
    assert len(signups.list_for_event("event-1")) == 1


def test_a_confirmed_signup_is_not_emailed_again_if_repeated(client, posted, signups, notifier):
    confirmed_guest(client, signups)
    notifier.sent.clear()
    sign_up(client, body=GUEST)
    assert notifier.sent == []


def test_pending_signups_expire_after_seven_days(client, posted, signups, notifier, clock):
    sign_up(client, body=GUEST)
    token = signups.find("event-1", GAIL).unsubscribe_token

    clock.current += timedelta(days=7, seconds=1)

    assert client.post("/signups/confirm", json={"token": token}).status_code == 404
    assert signups.list_for_event("event-1") == []


def test_signing_up_again_after_expiry_starts_afresh(client, posted, signups, notifier, clock):
    sign_up(client, body=GUEST)
    old = signups.find("event-1", GAIL).unsubscribe_token
    clock.current += timedelta(days=8)

    sign_up(client, body=GUEST)

    assert signups.find("event-1", GAIL).unsubscribe_token != old
    assert len(notifier.sent) == 2


def test_the_expiry_is_seven_days_from_signing_up(client, posted, signups, clock):
    sign_up(client, body=GUEST)
    assert signups.find("event-1", GAIL).expires_at == int(
        (clock.current + timedelta(days=7)).timestamp()
    )


def test_a_failing_confirmation_email_does_not_change_the_answer(client, posted, signups, notifier):
    notifier.send = lambda email: (_ for _ in ()).throw(OSError("down"))
    response = sign_up(client, body=GUEST)
    assert response.json() == PENDING
    assert signups.find("event-1", GAIL) is not None


def test_unsubscribing_works_for_a_pending_signup(client, posted, signups):
    sign_up(client, body=GUEST)
    token = signups.find("event-1", GAIL).unsubscribe_token
    assert client.post("/unsubscribe", json={"token": token}).status_code == 200
    assert signups.list_for_event("event-1") == []


# --- signed-in users ---------------------------------------------------------------------


def test_a_signed_in_user_is_confirmed_at_once_and_gets_their_own_signup(
    client, posted, other_user, signups, notifier
):
    response = client.post("/events/event-1/signups", headers=other_user)
    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "Sam Someone"
    assert body["email"] == "sam@example.org"
    assert "token" not in str(body).lower()
    [stored] = signups.list_for_event("event-1")
    assert (stored.user_id, stored.confirmed, stored.expires_at) == ("user-2", True, EXPIRES_AT)
    assert count(client) == 1
    assert notifier.sent == []  # no confirmation email needed


def test_repeating_it_returns_the_same_signup(client, posted, other_user, signups):
    first = client.post("/events/event-1/signups", headers=other_user).json()
    second = client.post("/events/event-1/signups", headers=other_user).json()
    assert first == second
    assert len(signups.list_for_event("event-1")) == 1


def test_an_account_overrides_what_the_body_claims(client, posted, other_user):
    response = sign_up(client, other_user, {"name": "Someone Else", "email": "x@example.org"})
    assert response.json()["email"] == "sam@example.org"


def test_signing_in_confirms_an_earlier_pending_guest_signup(
    client, posted, other_user, signups, notifier
):
    sign_up(client, body={"name": "Sam", "email": "SAM@example.org"})
    response = client.post("/events/event-1/signups", headers=other_user)
    assert response.status_code == 200
    assert signups.find("event-1", "sam@example.org").confirmed is True
    assert count(client) == 1


def test_a_bad_token_is_not_treated_as_a_guest(client, posted):
    response = sign_up(client, {"Authorization": "Bearer nope"}, GUEST)
    assert response.status_code == 401


# --- both ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("body", "fields"),
    [
        ({}, ["name", "email"]),
        ({"name": "  ", "email": "a@example.org"}, ["name"]),
        ({"name": "Gail", "email": "not-an-email"}, ["email"]),
        ({"name": "Gail", "email": "a b@example.org"}, ["email"]),
        ({"name": "G" * 101, "email": "a@example.org"}, ["name"]),
        ({"name": "Gail", "email": "a" * 250 + "@example.org"}, ["email"]),
        ({"name": "\x00​\n", "email": "a@example.org"}, ["name"]),
    ],
)
def test_guests_need_a_valid_name_and_email(client, posted, signups, body, fields):
    response = sign_up(client, body=body)
    assert response.status_code == 422
    assert [d["loc"] for d in response.json()["detail"]] == [["body", f] for f in fields]
    assert signups.list_for_event("event-1") == []


@pytest.mark.parametrize(
    "email",
    [
        "a,b@example.org",
        "a;b@example.org",
        "<a@example.org>",
        "Bob <a@example.org>",
        '"a"@example.org',
        "a@example.org, b@example.org",
        "a(b)@example.org",
        "a\\@example.org",
        "a@b@example.org",
        "a@example",
        "a@.example.org",
        "a@example..org",
        "a@-example.org",
        "a\x00@example.org",
        "a@exämple.org",
        ".@",
    ],
)
def test_addresses_that_could_mean_two_recipients_or_worse_are_refused(
    client, posted, signups, email
):
    response = sign_up(client, body={"name": "Gail", "email": email})
    assert response.status_code == 422, email
    assert signups.list_for_event("event-1") == []


@pytest.mark.parametrize(
    "email", ["a@example.org", "first.last+tag@sub.example.co.uk", "o'brien@example.org"]
)
def test_ordinary_addresses_are_accepted(client, posted, email):
    assert sign_up(client, body={"name": "Gail", "email": email}).status_code == 200


def test_names_have_control_characters_stripped(client, posted, signups, notifier):
    sign_up(client, body={"name": "Gail\r\nBcc: x\x00‮  Guest", "email": GAIL})
    [stored] = signups.list_for_event("event-1")
    assert stored.name == "Gail Bcc: x Guest"
    assert "\n" not in notifier.sent[0].text.split("\n")[0]
    assert notifier.sent[0].text.startswith("Hi Gail Bcc: x Guest,\n")


def test_the_same_person_cannot_be_signed_up_twice(client, posted, signups):
    sign_up(client, body=GUEST)
    sign_up(client, body={"name": "Gail Again", "email": " gail@EXAMPLE.org "})
    assert len(signups.list_for_event("event-1")) == 1
    assert signups.list_for_event("event-1")[0].signup_id == signup_id_for("event-1", GAIL)


def test_simultaneous_signups_create_one_signup_and_one_email(
    client, posted, signups, notifier, container
):
    """Both requests pass the "already there?" check; only one create wins."""
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=8) as pool:
        responses = list(pool.map(lambda _: sign_up(client, body=GUEST), range(8)))

    assert {r.status_code for r in responses} == {200}
    assert len(signups.list_for_event("event-1")) == 1
    assert len(notifier.sent) == 1


def test_a_lost_create_race_returns_the_winners_signup(container, signups, repository, clock):
    from app.application.use_cases import NewSignup
    from tests.test_notifications import make_signup

    class Racy:
        """Reports no sign-up on the first look, as if it had just been created elsewhere."""

        def __init__(self, inner):
            self._inner = inner
            self.looked = False

        def __getattr__(self, name):
            return getattr(self._inner, name)

        def find(self, event_id, email):
            if not self.looked:
                self.looked = True
                return None
            return self._inner.find(event_id, email)

    from app.application.use_cases import SignUp
    from app.domain import Event, EventStatus
    from tests.fakes import OTHER_USER, SequentialIds

    repository.add(
        Event(
            "e1",
            "T",
            "D",
            "L",
            "2027-02-01T10:00",
            EventStatus.UPCOMING,
            "2027-01-01T00:00:00+00:00",
        )
    )
    winner = make_signup("e1", "Sam Someone", "sam@example.org", "winner-token")
    signups.add(winner)
    racy = Racy(signups)
    use_case = SignUp(repository, racy, container.sign_up._notifications, clock, SequentialIds())

    assert use_case.execute("e1", NewSignup(), OTHER_USER) == winner


def test_the_same_email_can_join_different_events(client, posted, valid_body, organiser, signups):
    client.post("/events", json=valid_body, headers=organiser)
    confirmed_guest(client, signups, event_id="event-1")
    confirmed_guest(client, signups, event_id="event-2")
    assert count(client, "event-1") == 1
    assert count(client, "event-2") == 1


def test_the_count_is_public_and_counts_confirmed_people_only(client, posted, signups):
    assert count(client) == 0
    confirmed_guest(client, signups)
    sign_up(client, body={"name": "Gus", "email": "gus@example.org"})  # still pending
    assert count(client) == 1


def test_unknown_events_are_404(client):
    assert sign_up(client, body=GUEST, event_id="nope").status_code == 404
    assert client.get("/events/nope/signups/count").status_code == 404


@pytest.mark.parametrize("status", ["cancelled", "completed"])
def test_you_cant_sign_up_to_a_finished_or_cancelled_event(client, posted, moderator, status):
    client.patch("/events/event-1", json={"status": status}, headers=moderator)
    response = sign_up(client, body=GUEST)
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "event"]


def test_my_signups_lists_confirmed_events_soonest_first(
    client, posted, valid_body, organiser, other_user, signups
):
    later = {**valid_body, "title": "Later", "date_time": "2027-03-01T10:00"}
    client.post("/events", json=later, headers=organiser)  # event-2
    sign_up(client, other_user, event_id="event-2")
    sign_up(client, other_user, event_id="event-1")
    confirmed_guest(client, signups)  # someone else's

    mine = client.get("/me/signups", headers=other_user).json()

    assert [m["event"]["title"] for m in mine] == [posted["title"], "Later"]
    assert mine[0]["event"]["can_edit"] is False
    assert all("token" not in str(m).lower() for m in mine)
    assert client.get("/me/signups", headers=organiser).json() == []


def test_my_signups_includes_earlier_confirmed_guest_signups_with_the_same_email(
    client, posted, other_user, signups
):
    confirmed_guest(client, signups, {"name": "Sam", "email": "SAM@example.org"})
    assert len(client.get("/me/signups", headers=other_user).json()) == 1


def test_my_signups_leaves_out_unconfirmed_ones_and_gone_events(
    client, posted, other_user, signups, repository
):
    sign_up(client, body={"name": "Sam", "email": "sam@example.org"})  # pending
    assert client.get("/me/signups", headers=other_user).json() == []
    client.post("/events/event-1/signups", headers=other_user)  # confirms it
    assert len(client.get("/me/signups", headers=other_user).json()) == 1
    repository.delete("event-1")
    assert client.get("/me/signups", headers=other_user).json() == []


def test_unsubscribing_removes_only_that_signup(client, posted, signups):
    confirmed_guest(client, signups)
    confirmed_guest(client, signups, {"name": "Gus", "email": "gus@example.org"})
    token = signups.find("event-1", GAIL).unsubscribe_token

    response = client.post("/unsubscribe", json={"token": token})

    assert response.status_code == 200
    assert response.json() == {"event_id": "event-1", "event_title": posted["title"]}
    assert signups.find("event-1", GAIL) is None
    assert count(client) == 1


def test_unsubscribing_needs_no_account_and_a_real_token(client, posted):
    sign_up(client, body=GUEST)
    assert client.post("/unsubscribe", json={"token": "guess"}).status_code == 404
    assert client.post("/unsubscribe", json={"token": ""}).status_code == 404
    assert client.post("/unsubscribe", json={}).status_code == 422
    assert client.post("/unsubscribe", json={"token": "x" * 201}).status_code == 422


def test_a_used_token_stops_working(client, posted, signups):
    token = confirmed_guest(client, signups)
    assert client.post("/unsubscribe", json={"token": token}).status_code == 200
    assert client.post("/unsubscribe", json={"token": token}).status_code == 404
    assert client.post("/signups/confirm", json={"token": token}).status_code == 404


def test_after_unsubscribing_the_person_can_sign_up_again(client, posted, signups):
    token = confirmed_guest(client, signups)
    client.post("/unsubscribe", json={"token": token})
    assert sign_up(client, body=GUEST).json() == PENDING
    assert signups.find("event-1", GAIL).unsubscribe_token != token


def test_my_events_lists_only_what_i_organised_soonest_first(
    client, valid_body, organiser, other_user
):
    later = {**valid_body, "title": "Later", "date_time": "2027-03-01T10:00"}
    client.post("/events", json=later, headers=organiser)
    client.post("/events", json={**valid_body, "title": "Sooner"}, headers=organiser)
    client.post("/events", json={**valid_body, "title": "Not mine"}, headers=other_user)

    mine = client.get("/me/events", headers=organiser).json()

    assert [e["title"] for e in mine] == ["Sooner", "Later"]
    assert all(e["can_edit"] for e in mine)
    assert [e["title"] for e in client.get("/me/events", headers=other_user).json()] == ["Not mine"]


def test_my_events_is_empty_for_a_new_user_and_needs_sign_in(client, posted, moderator):
    assert client.get("/me/events", headers=moderator).json() == []
    response = client.get("/me/events")
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"


# --- guests, with REQUIRE_GUEST_CONFIRMATION off (SES sandbox stopgap) --------------------

ACCEPTED = {"status": "signed_up"}


def test_the_flag_defaults_to_on_so_guests_must_confirm(client, posted):
    assert sign_up(client, body=GUEST).json() == PENDING
    assert count(client) == 0


def test_a_guest_counts_at_once_and_is_sent_nothing(
    unconfirmed_guest_client, valid_body, organiser, signups, notifier
):
    client = unconfirmed_guest_client
    client.post("/events", json=valid_body, headers=organiser)
    response = sign_up(client, body=GUEST)
    assert response.status_code == 200
    assert response.json() == ACCEPTED
    assert count(client) == 1
    stored = signups.find("event-1", GAIL)
    assert stored.confirmed is True
    assert stored.expires_at == EXPIRES_AT
    assert notifier.sent == []


def test_guests_are_listed_for_the_organiser_by_name_only(
    unconfirmed_guest_client, valid_body, organiser
):
    client = unconfirmed_guest_client
    client.post("/events", json=valid_body, headers=organiser)
    sign_up(client, body=GUEST)
    attendees = client.get("/events/event-1/signups", headers=organiser).json()
    assert [(a["name"], a["guest"]) for a in attendees] == [("Gail Guest", True)]
    assert "gail" not in str(attendees).lower().replace("gail guest", "")


def test_a_repeat_guest_gets_the_same_answer_and_one_signup(
    unconfirmed_guest_client, valid_body, organiser, signups
):
    client = unconfirmed_guest_client
    client.post("/events", json=valid_body, headers=organiser)
    first = sign_up(client, body=GUEST)
    repeat = sign_up(client, body={"name": "Mallory", "email": "GAIL@example.org"})
    assert first.json() == repeat.json() == ACCEPTED
    assert len(signups.list_for_event("event-1")) == 1
    assert signups.find("event-1", GAIL).name == "Gail Guest"
    assert count(client) == 1


def test_an_earlier_pending_signup_is_counted_once_the_flag_is_off(
    client, unconfirmed_guest_client, valid_body, organiser, signups, notifier
):
    client.post("/events", json=valid_body, headers=organiser)
    assert sign_up(client, body=GUEST).json() == PENDING  # made while confirmation was required
    assert count(client) == 0
    notifier.sent.clear()
    assert sign_up(unconfirmed_guest_client, body=GUEST).json() == ACCEPTED
    assert signups.find("event-1", GAIL).confirmed is True
    assert notifier.sent == []


def test_signed_in_users_are_unaffected_by_the_flag(
    unconfirmed_guest_client, valid_body, organiser, other_user
):
    client = unconfirmed_guest_client
    client.post("/events", json=valid_body, headers=organiser)
    response = client.post("/events/event-1/signups", headers=other_user)
    assert response.json()["email"] == "sam@example.org"


def test_a_guest_still_needs_a_valid_name_and_email_with_the_flag_off(
    unconfirmed_guest_client, valid_body, organiser
):
    client = unconfirmed_guest_client
    client.post("/events", json=valid_body, headers=organiser)
    assert sign_up(client, body={"name": "Gail"}).status_code == 422
