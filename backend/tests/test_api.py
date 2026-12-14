import pytest


@pytest.fixture
def posted(client, valid_body, organiser) -> dict:
    """An upcoming event posted by the organiser."""
    return client.post("/events", json=valid_body, headers=organiser).json()


def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_create_then_read_back(client, valid_body, organiser):
    created = client.post("/events", json=valid_body, headers=organiser)
    assert created.status_code == 200
    event = created.json()
    assert event == {
        **valid_body,
        "event_id": "event-1",
        "status": "upcoming",
        "created_at": "2027-01-04T09:00:00+00:00",
        "organiser_name": "Olivia Organiser",
        "report_id": None,
        "place_id": None,
        "whatsapp_url": None,
        "can_edit": True,
        "can_view_attendees": True,
    }

    # Guests see the same event, but can't edit it or see who's coming.
    guest = {"can_edit": False, "can_view_attendees": False}
    assert client.get("/events").json() == [{**event, **guest}]
    assert client.get("/events/event-1").json() == {**event, **guest}
    assert client.get("/events/event-1", headers=organiser).json() == event


def test_unknown_event_is_404(client):
    response = client.get("/events/nope")
    assert response.status_code == 404
    assert response.json() == {"detail": "Event not found"}


def test_validation_errors_are_422_with_field_locations(client, valid_body, organiser):
    response = client.post(
        "/events",
        json={**valid_body, "title": " ", "date_time": "2020-01-01T10:00"},
        headers=organiser,
    )
    assert response.status_code == 422
    assert response.json()["detail"] == [
        {"loc": ["body", "title"], "msg": "This field is required", "type": "value_error"},
        {"loc": ["body", "date_time"], "msg": "Must be in the future", "type": "value_error"},
    ]


def test_missing_fields_use_fastapis_422(client, organiser):
    response = client.post("/events", json={"title": "Only a title"}, headers=organiser)
    assert response.status_code == 422
    assert {tuple(d["loc"]) for d in response.json()["detail"]} >= {("body", "location")}


def test_cors_allows_the_configured_origin(client):
    response = client.options(
        "/events",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "POST"},
    )
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_cors_rejects_other_origins(client):
    response = client.options(
        "/events",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"},
    )
    assert "access-control-allow-origin" not in response.headers


def test_cors_lets_the_authorization_header_through(client):
    response = client.options(
        "/events",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert response.status_code == 200
    assert "authorization" in response.headers["access-control-allow-headers"].lower()


def test_oversized_ids_are_rejected_before_reaching_the_database(client):
    assert client.get("/events/" + "x" * 101).status_code == 422


def test_list_is_soonest_first(client, valid_body, organiser):
    later = {**valid_body, "title": "Later", "date_time": "2027-02-01T10:00"}
    client.post("/events", json=later, headers=organiser)
    client.post("/events", json={**valid_body, "title": "Sooner"}, headers=organiser)
    assert [e["title"] for e in client.get("/events").json()] == ["Sooner", "Later"]


def test_patch_updates_the_status_and_it_shows_everywhere(client, posted, moderator):
    response = client.patch("/events/event-1", json={"status": "completed"}, headers=moderator)
    assert response.status_code == 200
    assert response.json()["status"] == "completed"
    assert client.get("/events/event-1").json()["status"] == "completed"
    assert client.get("/events").json()[0]["status"] == "completed"


def test_patch_rejects_mixing_status_and_details(client, posted, valid_body, moderator):
    response = client.patch(
        "/events/event-1", json={"status": "cancelled", "title": "Changed"}, headers=moderator
    )
    assert response.status_code == 422
    assert client.get("/events/event-1").json()["title"] == valid_body["title"]
    assert client.get("/events/event-1").json()["status"] == "upcoming"


def test_patch_rejects_empty_bodies_and_unknown_fields(client, posted, moderator):
    assert client.patch("/events/event-1", json={}, headers=moderator).status_code == 422
    response = client.patch("/events/event-1", json={"organiser_name": "Me"}, headers=moderator)
    assert response.status_code == 422


def test_patch_rejects_unknown_statuses_and_events(client, posted, moderator):
    assert (
        client.patch("/events/event-1", json={"status": "postponed"}, headers=moderator).status_code
        == 422
    )
    assert (
        client.patch("/events/nope", json={"status": "cancelled"}, headers=moderator).status_code
        == 404
    )
    assert client.patch("/events/nope", json={"title": "x"}, headers=moderator).status_code == 404


def test_patch_edits_details_and_trims_them(client, posted, organiser):
    response = client.patch(
        "/events/event-1",
        json={"title": "  Better title ", "date_time": "2027-01-10T11:30"},
        headers=organiser,
    )
    assert response.status_code == 200
    body = response.json()
    assert body["title"] == "Better title"
    assert body["date_time"] == "2027-01-10T11:30"
    assert body["location"] == posted["location"]
    assert client.get("/events/event-1").json()["title"] == "Better title"


def test_patch_details_use_the_same_validation_as_create(client, posted, organiser):
    response = client.patch(
        "/events/event-1",
        json={"title": " ", "date_time": "2020-01-01T10:00"},
        headers=organiser,
    )
    assert response.status_code == 422
    assert [d["loc"] for d in response.json()["detail"]] == [
        ["body", "title"],
        ["body", "date_time"],
    ]
    assert client.get("/events/event-1").json()["title"] == posted["title"]


def test_delete_removes_the_event_from_every_view(client, posted, moderator):
    response = client.delete("/events/event-1", headers=moderator)
    assert response.status_code == 204
    assert response.content == b""
    assert client.get("/events/event-1").status_code == 404
    assert client.get("/events").json() == []


def test_delete_unknown_event_is_404(client, moderator):
    assert client.delete("/events/nope", headers=moderator).status_code == 404


def test_legacy_events_without_an_organiser_are_still_served(client, repository, valid_body):
    from app.domain import Event, EventStatus

    repository.add(
        Event(
            event_id="old",
            status=EventStatus.UPCOMING,
            created_at="2026-12-01T10:00:00+00:00",
            **valid_body,
        )
    )
    event = client.get("/events/old").json()
    assert event["organiser_name"] is None
    assert event["can_edit"] is False


# --- the optional WhatsApp group link ---------------------------------------------------------

LINK = "https://chat.whatsapp.com/AbCdEfGh12345"


def test_an_event_can_carry_a_whatsapp_group_link(client, valid_body, organiser):
    created = client.post("/events", json={**valid_body, "whatsapp_url": LINK}, headers=organiser)
    assert created.status_code == 200
    assert created.json()["whatsapp_url"] == LINK
    # Public: a guest sees it too.
    assert client.get("/events/event-1").json()["whatsapp_url"] == LINK


@pytest.mark.parametrize("blank", [None, "", "   "])
def test_the_link_is_optional(client, valid_body, organiser, blank):
    created = client.post("/events", json={**valid_body, "whatsapp_url": blank}, headers=organiser)
    assert created.status_code == 200
    assert created.json()["whatsapp_url"] is None


def test_a_link_pasted_without_https_is_fixed_up(client, valid_body, organiser):
    body = {**valid_body, "whatsapp_url": "  chat.whatsapp.com/AbCdEfGh12345?mode=r_t "}
    created = client.post("/events", json=body, headers=organiser)
    assert created.json()["whatsapp_url"] == "https://chat.whatsapp.com/AbCdEfGh12345?mode=r_t"


@pytest.mark.parametrize(
    "bad",
    [
        "https://evil.example/AbCdEfGh12345",
        "https://chat.whatsapp.com.evil.example/AbCdEfGh12345",
        "https://chat.whatsapp.com/",
        "https://chat.whatsapp.com/short",
        "https://chat.whatsapp.com/AbCdEfGh12345 and more",
        "javascript:alert(1)",
        "https://wa.me/447700900123",
        "https://chat.whatsapp.com/AbCdEfGh12345\nX",
    ],
)
def test_only_whatsapp_group_invites_are_accepted(client, valid_body, organiser, bad):
    response = client.post("/events", json={**valid_body, "whatsapp_url": bad}, headers=organiser)
    assert response.status_code == 422
    assert "whatsapp_url" in response.text


def test_the_organiser_can_add_change_and_remove_the_link(client, valid_body, organiser):
    client.post("/events", json=valid_body, headers=organiser)
    added = client.patch("/events/event-1", json={"whatsapp_url": LINK}, headers=organiser)
    assert added.json()["whatsapp_url"] == LINK
    # Changing something else leaves it alone.
    renamed = client.patch("/events/event-1", json={"title": "New name"}, headers=organiser)
    assert renamed.json()["whatsapp_url"] == LINK
    removed = client.patch("/events/event-1", json={"whatsapp_url": ""}, headers=organiser)
    assert removed.status_code == 200
    assert removed.json()["whatsapp_url"] is None
    bad = client.patch(
        "/events/event-1", json={"whatsapp_url": "https://evil.example/x"}, headers=organiser
    )
    assert bad.status_code == 422


def test_someone_else_cannot_change_the_link(client, valid_body, organiser, other_user):
    client.post("/events", json={**valid_body, "whatsapp_url": LINK}, headers=organiser)
    response = client.patch("/events/event-1", json={"whatsapp_url": ""}, headers=other_user)
    assert response.status_code == 403
    assert client.get("/events/event-1").json()["whatsapp_url"] == LINK


def test_changing_the_link_emails_the_people_who_are_coming(
    client, valid_body, organiser, other_user, notifier
):
    client.post("/events", json=valid_body, headers=organiser)
    client.post("/events/event-1/signups", headers=other_user)
    notifier.sent.clear()
    client.patch("/events/event-1", json={"whatsapp_url": LINK}, headers=organiser)
    assert len(notifier.sent) == 1
    assert "WhatsApp group: none" in notifier.sent[0].text
    assert LINK in notifier.sent[0].text


def test_details_can_be_left_out_when_posting_and_cleared_when_editing(
    client, valid_body, organiser
):
    body = {k: v for k, v in valid_body.items() if k != "description"}
    created = client.post("/events", json=body, headers=organiser)
    assert created.status_code == 200
    assert created.json()["description"] == ""

    client.patch("/events/event-1", json={"description": "Bring gloves"}, headers=organiser)
    cleared = client.patch("/events/event-1", json={"description": ""}, headers=organiser)
    assert cleared.status_code == 200
    assert cleared.json()["description"] == ""
