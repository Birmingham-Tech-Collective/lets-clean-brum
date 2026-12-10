"""Request bodies are capped before they are parsed (and even when no length is declared)."""

import pytest

from app.application.report_use_cases import (
    MAX_PHOTO_BYTES,
    MAX_PHOTO_REQUEST_BYTES,
    UploadPhoto,
)
from app.main import MAX_JSON_BODY_BYTES
from tests.fakes import OTHER_USER, auth
from tests.pictures import jpeg

MULTIPART = {"content-type": "multipart/form-data; boundary=x"}


@pytest.fixture
def route_not_reached(monkeypatch):
    def fail(*args, **kwargs):
        raise AssertionError("the route ran: the body should have been refused first")

    monkeypatch.setattr(UploadPhoto, "execute", fail)


def test_an_oversize_content_length_is_refused_before_anything_is_read(
    client, organiser, route_not_reached
):
    body = b"x" * (MAX_PHOTO_REQUEST_BYTES + 1)

    response = client.post("/photos", content=body, headers={**organiser, **MULTIPART})

    assert response.status_code == 413
    assert response.json() == {"detail": "Pictures can be at most 4 MB"}
    assert response.headers["content-type"] == "application/json"


def test_a_body_without_a_content_length_is_counted_as_it_arrives(
    client, organiser, route_not_reached
):
    """No `Content-Length`: a chunked upload is counted as it arrives."""

    def chunks():
        yield (
            b'--x\r\nContent-Disposition: form-data; name="file"; filename="a.jpg"\r\n'
            b"Content-Type: image/jpeg\r\n\r\n"
        )
        for _ in range(MAX_PHOTO_REQUEST_BYTES // 8192 + 2):
            yield b"x" * 8192

    response = client.post("/photos", content=chunks(), headers={**organiser, **MULTIPART})

    assert response.status_code == 413
    assert response.json() == {"detail": "Pictures can be at most 4 MB"}


def test_the_413_carries_the_cors_headers_the_browser_needs(client, organiser):
    response = client.post(
        "/photos",
        content=b"x" * (MAX_PHOTO_REQUEST_BYTES + 1),
        headers={**organiser, **MULTIPART, "origin": "http://localhost:5173"},
    )
    assert response.status_code == 413
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_a_normal_upload_just_under_the_limit_gets_through_to_be_checked(client, organiser):
    files = {"file": ("a.jpg", b"x" * (MAX_PHOTO_BYTES - 1000), "image/jpeg")}
    response = client.post("/photos", files=files, headers=organiser)
    assert response.status_code == 422  # read and looked at, just not a picture


def test_a_real_picture_is_unaffected(client, organiser):
    files = {"file": ("a.jpg", jpeg(size=(1500, 1000)), "image/jpeg")}
    assert client.post("/photos", files=files, headers=organiser).status_code == 200


def test_other_requests_have_a_small_cap_too(client, organiser):
    body = b'{"title": "' + b"x" * (MAX_JSON_BODY_BYTES + 1) + b'"}'
    headers = {**organiser, "content-type": "application/json"}
    for method, path in (("post", "/reports"), ("patch", "/reports/x"), ("post", "/events")):
        response = getattr(client, method)(path, content=body, headers=headers)
        assert response.status_code == 413
        assert response.json() == {"detail": "That request is too large"}


def test_small_json_and_reads_are_untouched(client, organiser, valid_body):
    assert client.post("/events", json=valid_body, headers=organiser).status_code == 200
    assert client.get("/events").status_code == 200
    assert client.delete("/me", headers=auth(OTHER_USER)).status_code == 204
