import pytest


@pytest.fixture
def posted(client, valid_body, organiser) -> dict:
    return client.post("/events", json=valid_body, headers=organiser).json()


GUEST = {"name": "Gail Guest", "email": "Gail@Example.org"}


def sign_up(client, headers=None, body=None, event_id="event-1"):
    return client.post(f"/events/{event_id}/signups", json=body or {}, headers=headers or {})


def test_a_guest_can_sign_up_with_a_name_and_email(client, posted, signups):
    response = sign_up(client, body=GUEST)
    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "Gail Guest"
    assert body["email"] == "gail@example.org"  # lower-cased
    assert body["event_id"] == "event-1"
    assert "unsubscribe_token" not in body
    assert "token" not in str(body).lower()
    [stored] = signups.list_for_event("event-1")
    assert stored.user_id is None
    assert stored.unsubscribe_token


def test_a_signed_in_user_signs_up_with_one_click(client, posted, other_user, signups):
    response = client.post("/events/event-1/signups", headers=other_user)
    assert response.status_code == 200
    assert response.json()["name"] == "Sam Someone"
    assert response.json()["email"] == "sam@example.org"
    assert signups.list_for_event("event-1")[0].user_id == "user-2"


def test_an_account_overrides_what_the_body_claims(client, posted, other_user):
    response = sign_up(client, other_user, {"name": "Someone Else", "email": "x@example.org"})
    assert response.json()["email"] == "sam@example.org"


@pytest.mark.parametrize(
    ("body", "fields"),
    [
        ({}, ["name", "email"]),
        ({"name": "  ", "email": "a@example.org"}, ["name"]),
        ({"name": "Gail", "email": "not-an-email"}, ["email"]),
        ({"name": "Gail", "email": "a b@example.org"}, ["email"]),
        ({"name": "G" * 101, "email": "a@example.org"}, ["name"]),
        ({"name": "Gail", "email": "a" * 250 + "@example.org"}, ["email"]),
    ],
)
def test_guests_need_a_valid_name_and_email(client, posted, signups, body, fields):
    response = sign_up(client, body=body)
    assert response.status_code == 422
    assert [d["loc"] for d in response.json()["detail"]] == [["body", f] for f in fields]
    assert signups.list_for_event("event-1") == []


def test_signing_up_twice_is_harmless(client, posted, signups):
    first = sign_up(client, body=GUEST).json()
    second = sign_up(client, body={"name": "Gail Again", "email": " gail@EXAMPLE.org "}).json()
    assert second == first
    assert len(signups.list_for_event("event-1")) == 1
    assert client.get("/events/event-1/signups/count").json() == {"count": 1}


def test_the_same_email_can_join_different_events(client, posted, valid_body, organiser):
    client.post("/events", json=valid_body, headers=organiser)
    sign_up(client, body=GUEST, event_id="event-1")
    sign_up(client, body=GUEST, event_id="event-2")
    assert client.get("/events/event-1/signups/count").json() == {"count": 1}
    assert client.get("/events/event-2/signups/count").json() == {"count": 1}


def test_a_guest_who_later_signs_in_is_not_counted_twice(client, posted, other_user):
    sign_up(client, body={"name": "Sam", "email": "sam@example.org"})
    sign_up(client, other_user)
    assert client.get("/events/event-1/signups/count").json() == {"count": 1}


def test_the_count_is_public(client, posted):
    assert client.get("/events/event-1/signups/count").json() == {"count": 0}
    sign_up(client, body=GUEST)
    sign_up(client, body={"name": "Gus", "email": "gus@example.org"})
    assert client.get("/events/event-1/signups/count").json() == {"count": 2}


def test_unknown_events_are_404(client):
    assert sign_up(client, body=GUEST, event_id="nope").status_code == 404
    assert client.get("/events/nope/signups/count").status_code == 404


@pytest.mark.parametrize("status", ["cancelled", "completed"])
def test_you_cant_sign_up_to_a_finished_or_cancelled_event(client, posted, moderator, status):
    client.patch("/events/event-1", json={"status": status}, headers=moderator)
    response = sign_up(client, body=GUEST)
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "event"]


def test_a_bad_token_is_not_treated_as_a_guest(client, posted):
    response = sign_up(client, {"Authorization": "Bearer nope"}, GUEST)
    assert response.status_code == 401


def test_my_signups_lists_events_soonest_first(client, posted, valid_body, organiser, other_user):
    later = {**valid_body, "title": "Later", "date_time": "2027-03-01T10:00"}
    client.post("/events", json=later, headers=organiser)  # event-2
    sign_up(client, other_user, event_id="event-2")
    sign_up(client, other_user, event_id="event-1")
    sign_up(client, body=GUEST)  # someone else's

    mine = client.get("/me/signups", headers=other_user).json()

    assert [m["event"]["title"] for m in mine] == [posted["title"], "Later"]
    assert mine[0]["event"]["can_edit"] is False
    assert all("token" not in str(m).lower() for m in mine)
    assert client.get("/me/signups", headers=organiser).json() == []


def test_my_signups_includes_earlier_guest_signups_with_the_same_email(client, posted, other_user):
    sign_up(client, body={"name": "Sam", "email": "SAM@example.org"})
    assert len(client.get("/me/signups", headers=other_user).json()) == 1


def test_my_signups_skips_events_that_have_gone(client, posted, other_user, repository):
    sign_up(client, other_user)
    repository.delete("event-1")
    assert client.get("/me/signups", headers=other_user).json() == []


def test_unsubscribing_removes_only_that_signup(client, posted, signups):
    sign_up(client, body=GUEST)
    sign_up(client, body={"name": "Gus", "email": "gus@example.org"})
    token = signups.find("event-1", "gail@example.org").unsubscribe_token

    response = client.post("/unsubscribe", json={"token": token})

    assert response.status_code == 200
    assert response.json() == {"event_id": "event-1", "event_title": posted["title"]}
    assert signups.find("event-1", "gail@example.org") is None
    assert client.get("/events/event-1/signups/count").json() == {"count": 1}


def test_unsubscribing_needs_no_account_and_a_real_token(client, posted):
    sign_up(client, body=GUEST)
    assert client.post("/unsubscribe", json={"token": "guess"}).status_code == 404
    assert client.post("/unsubscribe", json={"token": ""}).status_code == 404
    assert client.post("/unsubscribe", json={}).status_code == 422
    assert client.post("/unsubscribe", json={"token": "x" * 201}).status_code == 422


def test_a_used_token_stops_working(client, posted, signups):
    sign_up(client, body=GUEST)
    token = signups.find("event-1", "gail@example.org").unsubscribe_token
    assert client.post("/unsubscribe", json={"token": token}).status_code == 200
    assert client.post("/unsubscribe", json={"token": token}).status_code == 404


def test_after_unsubscribing_the_person_can_sign_up_again(client, posted, signups):
    sign_up(client, body=GUEST)
    token = signups.find("event-1", "gail@example.org").unsubscribe_token
    client.post("/unsubscribe", json={"token": token})
    again = sign_up(client, body=GUEST)
    assert again.status_code == 200
    assert signups.find("event-1", "gail@example.org").unsubscribe_token != token


def test_my_events_lists_only_what_i_organised_soonest_first(
    client, valid_body, organiser, other_user
):
    client.post(
        "/events",
        json={**valid_body, "title": "Later", "date_time": "2027-03-01T10:00"},
        headers=organiser,
    )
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
