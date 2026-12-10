"""Who can do what: guests get a 401 (sign in), the wrong user gets a 403 (not allowed)."""

import pytest

from app.domain import Event, EventStatus

BEARER_CHALLENGE = "Bearer"


@pytest.fixture
def posted(client, valid_body, organiser) -> dict:
    return client.post("/events", json=valid_body, headers=organiser).json()


# (who, expected status)
# The organiser owns event-1; "other" is a signed-in user who doesn't.
CREATE = [("guest", 401), ("other", 200), ("organiser", 200), ("moderator", 200)]
EDIT_DETAILS = [("guest", 401), ("other", 403), ("organiser", 200), ("moderator", 200)]
CANCEL = [("guest", 401), ("other", 403), ("organiser", 200), ("moderator", 200)]
OTHER_STATUS = [("guest", 401), ("other", 403), ("organiser", 403), ("moderator", 200)]
DELETE = [("guest", 401), ("other", 403), ("organiser", 403), ("moderator", 204)]


@pytest.fixture
def headers_for(organiser, other_user, moderator):
    people = {"guest": {}, "other": other_user, "organiser": organiser, "moderator": moderator}
    return people.__getitem__


@pytest.mark.parametrize(("who", "expected"), CREATE)
def test_creating_needs_an_account(client, valid_body, headers_for, who, expected):
    response = client.post("/events", json=valid_body, headers=headers_for(who))
    assert response.status_code == expected


@pytest.mark.parametrize(("who", "expected"), EDIT_DETAILS)
def test_editing_details(client, posted, headers_for, who, expected):
    response = client.patch("/events/event-1", json={"title": "New"}, headers=headers_for(who))
    assert response.status_code == expected


@pytest.mark.parametrize(("who", "expected"), CANCEL)
def test_cancelling(client, posted, headers_for, who, expected):
    response = client.patch(
        "/events/event-1", json={"status": "cancelled"}, headers=headers_for(who)
    )
    assert response.status_code == expected


@pytest.mark.parametrize("status", ["completed", "upcoming"])
@pytest.mark.parametrize(("who", "expected"), OTHER_STATUS)
def test_only_moderators_set_other_statuses(client, posted, headers_for, who, expected, status):
    response = client.patch("/events/event-1", json={"status": status}, headers=headers_for(who))
    assert response.status_code == expected


@pytest.mark.parametrize(("who", "expected"), DELETE)
def test_deleting(client, posted, headers_for, who, expected):
    assert client.delete("/events/event-1", headers=headers_for(who)).status_code == expected


def test_a_refused_change_changes_nothing(client, posted, other_user):
    client.patch("/events/event-1", json={"title": "Hijacked"}, headers=other_user)
    client.patch("/events/event-1", json={"status": "cancelled"}, headers=other_user)
    client.delete("/events/event-1", headers=other_user)
    event = client.get("/events/event-1").json()
    assert event["title"] == posted["title"]
    assert event["status"] == "upcoming"


def test_unauthenticated_responses_say_how_to_sign_in(client, posted):
    for response in (
        client.post("/events", json={}),
        client.patch("/events/event-1", json={"title": "x"}),
        client.delete("/events/event-1"),
        client.get("/me"),
        client.get("/me/signups"),
    ):
        assert response.status_code == 401
        assert response.headers["www-authenticate"] == BEARER_CHALLENGE


def test_a_bad_token_is_a_401_even_on_public_routes(client, posted):
    for path in ("/events", "/events/event-1"):
        response = client.get(path, headers={"Authorization": "Bearer garbage"})
        assert response.status_code == 401
        assert response.headers["www-authenticate"] == BEARER_CHALLENGE
    assert client.get("/events/event-1").status_code == 200


def test_an_unauthenticated_request_is_refused_before_it_is_validated_or_looked_up(client):
    assert client.post("/events", json={"title": "x"}).status_code == 401
    assert client.delete("/events/nope").status_code == 401


def test_organisers_are_per_event(client, posted, valid_body, other_user):
    mine = client.post("/events", json=valid_body, headers=other_user).json()
    edit_mine = client.patch(
        f"/events/{mine['event_id']}", json={"title": "Mine"}, headers=other_user
    )
    assert edit_mine.status_code == 200
    edit_theirs = client.patch("/events/event-1", json={"title": "Not"}, headers=other_user)
    assert edit_theirs.status_code == 403


def test_can_edit_reflects_the_caller(client, posted, organiser, other_user, moderator):
    def can_edit(headers):
        return client.get("/events/event-1", headers=headers).json()["can_edit"]

    assert can_edit({}) is False
    assert can_edit(other_user) is False
    assert can_edit(organiser) is True
    assert can_edit(moderator) is True
    listed = client.get("/events", headers=organiser).json()
    assert [e["can_edit"] for e in listed] == [True]


def test_legacy_events_can_only_be_edited_by_moderators(
    client, repository, valid_body, organiser, moderator
):
    repository.add(
        Event(
            event_id="old",
            status=EventStatus.UPCOMING,
            created_at="2026-12-01T10:00:00+00:00",
            **valid_body,
        )
    )
    assert client.patch("/events/old", json={"title": "x"}, headers=organiser).status_code == 403
    assert client.patch("/events/old", json={"title": "x"}, headers=moderator).status_code == 200
    assert client.get("/events/old", headers=organiser).json()["can_edit"] is False
    assert client.get("/events/old", headers=moderator).json()["can_edit"] is True


def test_me_describes_the_caller(client, organiser, moderator):
    assert client.get("/me", headers=organiser).json() == {
        "user_id": "organiser-1",
        "email": "olivia@example.org",
        "name": "Olivia Organiser",
        "is_moderator": False,
    }
    assert client.get("/me", headers=moderator).json()["is_moderator"] is True


@pytest.mark.parametrize("status", ["cancelled", "completed"])
def test_organisers_cannot_touch_an_event_that_is_no_longer_upcoming(
    client, posted, organiser, moderator, status
):
    client.patch("/events/event-1", json={"status": status}, headers=moderator)

    assert client.get("/events/event-1", headers=organiser).json()["can_edit"] is False
    assert (
        client.patch("/events/event-1", json={"title": "x"}, headers=organiser).status_code == 403
    )
    assert (
        client.patch("/events/event-1", json={"status": "cancelled"}, headers=organiser).status_code
        == 403
    )
    assert (
        client.patch("/events/event-1", json={"title": "x"}, headers=moderator).status_code == 200
    )
    assert client.get("/events/event-1", headers=moderator).json()["can_edit"] is True
