def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_create_then_read_back(client, valid_body):
    created = client.post("/events", json=valid_body)
    assert created.status_code == 200
    event = created.json()
    assert event == {
        **valid_body,
        "event_id": "event-1",
        "status": "upcoming",
        "created_at": "2027-01-04T09:00:00+00:00",
    }

    assert client.get("/events").json() == [event]
    assert client.get("/events/event-1").json() == event


def test_unknown_event_is_404(client):
    response = client.get("/events/nope")
    assert response.status_code == 404
    assert response.json() == {"detail": "Event not found"}


def test_validation_errors_are_422_with_field_locations(client, valid_body):
    response = client.post(
        "/events", json={**valid_body, "title": " ", "date_time": "2020-01-01T10:00"}
    )
    assert response.status_code == 422
    assert response.json()["detail"] == [
        {"loc": ["body", "title"], "msg": "This field is required", "type": "value_error"},
        {"loc": ["body", "date_time"], "msg": "Must be in the future", "type": "value_error"},
    ]


def test_missing_fields_use_fastapis_422(client):
    response = client.post("/events", json={"title": "Only a title"})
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


def test_oversized_ids_are_rejected_before_reaching_the_database(client):
    assert client.get("/events/" + "x" * 101).status_code == 422


def test_list_is_soonest_first(client, valid_body):
    client.post("/events", json={**valid_body, "title": "Later", "date_time": "2027-02-01T10:00"})
    client.post("/events", json={**valid_body, "title": "Sooner"})
    assert [e["title"] for e in client.get("/events").json()] == ["Sooner", "Later"]


def test_patch_updates_the_status_and_it_shows_everywhere(client, valid_body):
    client.post("/events", json=valid_body)
    response = client.patch("/events/event-1", json={"status": "completed"})
    assert response.status_code == 200
    assert response.json()["status"] == "completed"
    assert client.get("/events/event-1").json()["status"] == "completed"
    assert client.get("/events").json()[0]["status"] == "completed"


def test_patch_only_allows_the_status(client, valid_body):
    client.post("/events", json=valid_body)
    response = client.patch("/events/event-1", json={"status": "cancelled", "title": "Changed"})
    assert response.status_code == 422
    assert client.get("/events/event-1").json()["title"] == valid_body["title"]
    assert client.get("/events/event-1").json()["status"] == "upcoming"


def test_patch_rejects_unknown_statuses_and_events(client, valid_body):
    client.post("/events", json=valid_body)
    assert client.patch("/events/event-1", json={"status": "postponed"}).status_code == 422
    assert client.patch("/events/nope", json={"status": "cancelled"}).status_code == 404


def test_delete_removes_the_event_from_every_view(client, valid_body):
    client.post("/events", json=valid_body)
    response = client.delete("/events/event-1")
    assert response.status_code == 204
    assert response.content == b""
    assert client.get("/events/event-1").status_code == 404
    assert client.get("/events").json() == []


def test_delete_unknown_event_is_404(client):
    assert client.delete("/events/nope").status_code == 404
