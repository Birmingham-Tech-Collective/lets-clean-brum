"""The Lambda handler, driven by sample API Gateway HTTP API (v2.0) events: the API Gateway mock."""

import base64
import json

import pytest

from app.api.container import Container
from app.config import Settings
from app.infrastructure.auth import DevTokenVerifier
from app.infrastructure.memory_repository import InMemoryEventRepository, InMemorySignupRepository
from app.infrastructure.notifiers import InMemoryNotifier
from app.main import create_app
from tests.fakes import ORGANISER, FakeClock, SequentialIds, auth


def http_api_event(
    method: str, path: str, body: dict | None = None, headers: dict | None = None
) -> dict:
    """The shape API Gateway sends for an HTTP API with payload format 2.0."""
    raw = json.dumps(body) if body is not None else None
    return {
        "version": "2.0",
        "routeKey": "$default",
        "rawPath": path,
        "rawQueryString": "",
        "headers": {
            "accept": "application/json",
            "content-type": "application/json",
            "host": "abc123.execute-api.eu-west-2.amazonaws.com",
            "origin": "https://d111111abcdef8.cloudfront.net",
            "x-forwarded-proto": "https",
            "x-forwarded-port": "443",
            **{k.lower(): v for k, v in (headers or {}).items()},
        },
        "requestContext": {
            "accountId": "123456789012",
            "apiId": "abc123",
            "domainName": "abc123.execute-api.eu-west-2.amazonaws.com",
            "domainPrefix": "abc123",
            "http": {
                "method": method,
                "path": path,
                "protocol": "HTTP/1.1",
                "sourceIp": "203.0.113.10",
                "userAgent": "pytest",
            },
            "requestId": "req-1",
            "routeKey": "$default",
            "stage": "$default",
            "time": "04/Jan/2027:09:00:00 +0000",
            "timeEpoch": 1798362000000,
        },
        "body": raw,
        "isBase64Encoded": False,
    }


class FakeLambdaContext:
    function_name = "lets-clean-brum-dev-api"
    aws_request_id = "req-1"


@pytest.fixture
def handler():
    from mangum import Mangum

    container = Container.build(
        InMemoryEventRepository(),
        InMemorySignupRepository(),
        InMemoryNotifier(),
        DevTokenVerifier(),
        FakeClock(),
        SequentialIds(),
    )
    settings = Settings(
        _env_file=None,
        repository_backend="memory",
        cors_allow_origins="https://d111111abcdef8.cloudfront.net",
    )
    return Mangum(create_app(settings, container=container), lifespan="off")


def body_of(response: dict) -> object:
    raw = response["body"]
    if response.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode()
    return json.loads(raw) if raw else None


def test_module_exposes_a_mangum_handler():
    import lambda_handler

    assert callable(lambda_handler.handler)


def test_the_real_module_handler_answers_an_api_gateway_event():
    import lambda_handler

    response = lambda_handler.handler(http_api_event("GET", "/health"), FakeLambdaContext())
    assert response["statusCode"] == 200
    assert json.loads(response["body"]) == {"status": "ok"}


def test_create_and_read_through_api_gateway_events(handler):
    created = handler(
        http_api_event(
            "POST",
            "/events",
            {
                "title": "Canal pick",
                "description": "Gloves provided",
                "location": "Typhoo Wharf",
                "date_time": "2027-01-09T10:00",
            },
            headers=auth(ORGANISER),
        ),
        FakeLambdaContext(),
    )
    assert created["statusCode"] == 200
    assert body_of(created)["event_id"] == "event-1"

    listed = handler(http_api_event("GET", "/events"), FakeLambdaContext())
    assert listed["statusCode"] == 200
    assert [e["title"] for e in body_of(listed)] == ["Canal pick"]
    assert (
        listed["headers"]["access-control-allow-origin"] == "https://d111111abcdef8.cloudfront.net"
    )


def test_not_found_and_docs_through_api_gateway(handler):
    missing = handler(http_api_event("GET", "/events/nope"), FakeLambdaContext())
    assert missing["statusCode"] == 404
    assert body_of(missing) == {"detail": "Event not found"}

    docs = handler(http_api_event("GET", "/docs"), FakeLambdaContext())
    assert docs["statusCode"] == 200
    assert "swagger" in docs["body"].lower()

    schema = handler(http_api_event("GET", "/openapi.json"), FakeLambdaContext())
    assert "/events/{event_id}" in body_of(schema)["paths"]


def test_authorization_headers_reach_the_app_through_api_gateway(handler):
    refused = handler(http_api_event("GET", "/me"), FakeLambdaContext())
    assert refused["statusCode"] == 401

    me = handler(http_api_event("GET", "/me", headers=auth(ORGANISER)), FakeLambdaContext())
    assert body_of(me)["user_id"] == "organiser-1"


def test_reminders_handler_emails_todays_signups(monkeypatch):
    import lambda_handler
    from app.domain import Event, EventStatus, Signup

    events = InMemoryEventRepository(
        [
            Event(
                event_id="e1",
                title="Canal pick",
                description="Gloves provided",
                location="Typhoo Wharf",
                date_time="2027-01-04T14:00",  # FakeClock's today
                status=EventStatus.UPCOMING,
                created_at="2027-01-01T10:00:00+00:00",
            )
        ]
    )
    signups = InMemorySignupRepository(
        [Signup("s1", "e1", "Gail", "gail@example.org", None, "2027-01-02T10:00:00+00:00", "tok")]
    )
    notifier = InMemoryNotifier()
    container = Container.build(
        events, signups, notifier, DevTokenVerifier(), FakeClock(), SequentialIds()
    )
    monkeypatch.setattr(lambda_handler.app.state, "container", container)

    assert lambda_handler.reminders_handler({}, FakeLambdaContext()) == {"sent": 1}
    assert [e.to for e in notifier.sent] == ["gail@example.org"]
    # EventBridge may retry: the second run sends nothing.
    assert lambda_handler.reminders_handler({}, FakeLambdaContext()) == {"sent": 0}
    assert len(notifier.sent) == 1


def multipart_event(path: str, filename: str, content: bytes, headers: dict) -> dict:
    """API Gateway base64-encodes a binary body, multipart uploads included."""
    boundary = "----lcbtestboundary"
    body = (
        (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            "Content-Type: image/jpeg\r\n\r\n"
        ).encode()
        + content
        + f"\r\n--{boundary}--\r\n".encode()
    )
    event = http_api_event("POST", path, headers=headers)
    event["headers"]["content-type"] = f"multipart/form-data; boundary={boundary}"
    event["body"] = base64.b64encode(body).decode()
    event["isBase64Encoded"] = True
    return event


def test_a_photo_upload_arrives_base64_encoded_through_api_gateway(handler):
    from tests.pictures import jpeg_with_gps

    response = handler(
        multipart_event("/photos", "p.jpg", jpeg_with_gps(), auth(ORGANISER)), FakeLambdaContext()
    )

    assert response["statusCode"] == 200
    assert body_of(response) == {"photo_id": "event-1"}


def test_a_too_big_upload_through_api_gateway_is_a_413(handler):
    from app.application.report_use_cases import MAX_PHOTO_BYTES

    big = b"x" * (MAX_PHOTO_BYTES + 1)
    response = handler(
        multipart_event("/photos", "p.jpg", big, auth(ORGANISER)), FakeLambdaContext()
    )

    assert response["statusCode"] == 413
