import urllib.error

import pytest

from app.api.container import build_place_search
from app.application.use_cases import PLACE_SEARCHES_PER_DAY
from app.config import Settings
from app.domain import PlaceSearchUnavailable
from app.infrastructure.place_search import (
    GooglePlaceSearch,
    MockPlaceSearch,
    UnavailablePlaceSearch,
    parse_suggestions,
)

GOOGLE_ANSWER = {
    "suggestions": [
        {
            "placePrediction": {
                "place": "places/ChIJ-park",
                "placeId": "ChIJ-park",
                "text": {"text": "Cannon Hill Park, Edgbaston Road, Birmingham, UK"},
                "structuredFormat": {
                    "mainText": {"text": "Cannon Hill Park"},
                    "secondaryText": {"text": "Edgbaston Road, Birmingham, UK"},
                },
            }
        },
        {"queryPrediction": {"text": {"text": "cannon hill park cafe"}}},
        {"placePrediction": {"placeId": "", "text": {"text": "no id"}}},
    ]
}


# --- the Google adapter ------------------------------------------------------------------


def test_google_answers_become_suggestions_and_search_phrases_are_skipped():
    found = parse_suggestions(GOOGLE_ANSWER)
    assert [(p.place_id, p.text, p.main_text, p.secondary_text) for p in found] == [
        (
            "ChIJ-park",
            "Cannon Hill Park, Edgbaston Road, Birmingham, UK",
            "Cannon Hill Park",
            "Edgbaston Road, Birmingham, UK",
        )
    ]


def test_an_empty_or_odd_answer_is_no_suggestions():
    assert parse_suggestions({}) == []
    assert parse_suggestions({"suggestions": None}) == []
    assert parse_suggestions({"suggestions": ["x", 3, {"placePrediction": "x"}]}) == []


def test_the_request_biases_to_birmingham_and_puts_the_key_in_a_header_not_the_url():
    seen = {}

    def post(url, body, headers):
        seen.update(url=url, body=body, headers=headers)
        return GOOGLE_ANSWER

    search = GooglePlaceSearch("secret-key", "https://places.example/", post)
    search.autocomplete("cannon")
    assert seen["url"] == "https://places.example/v1/places:autocomplete"
    assert seen["headers"]["X-Goog-Api-Key"] == "secret-key"
    assert "secret-key" not in seen["url"]
    assert seen["body"]["input"] == "cannon"
    assert seen["body"]["includedRegionCodes"] == ["gb"]
    circle = seen["body"]["locationBias"]["circle"]
    assert circle["center"]["latitude"] == pytest.approx(52.4862)


@pytest.mark.parametrize(
    "failure",
    [urllib.error.URLError("down"), TimeoutError(), ValueError("not json"), OSError("reset")],
)
def test_a_failure_is_place_search_unavailable_and_never_logs_the_key(failure, caplog):
    def post(url, body, headers):
        raise failure

    search = GooglePlaceSearch("secret-key", "https://places.example", post)
    with pytest.raises(PlaceSearchUnavailable):
        search.autocomplete("cannon")
    assert "secret-key" not in caplog.text


# --- the other adapters and the settings -------------------------------------------------


def test_the_mock_finds_birmingham_places_containing_the_text():
    found = MockPlaceSearch().autocomplete("CANNON")
    assert [p.place_id for p in found] == ["mock-place-cannon-hill-park"]
    assert found[0].text == "Cannon Hill Park, Edgbaston Rd, Birmingham, UK"
    assert MockPlaceSearch().autocomplete("zzzz") == []


def test_unavailable_search_says_so():
    with pytest.raises(PlaceSearchUnavailable):
        UnavailablePlaceSearch().autocomplete("cannon")


def test_settings_choose_the_adapter():
    assert isinstance(build_place_search(Settings(place_search="none")), UnavailablePlaceSearch)
    assert isinstance(build_place_search(Settings(place_search="mock")), MockPlaceSearch)
    assert isinstance(
        build_place_search(Settings(place_search="google", google_places_api_key="k")),
        GooglePlaceSearch,
    )
    # No key: switched off rather than failing to start.
    assert isinstance(build_place_search(Settings(place_search="google")), UnavailablePlaceSearch)


def test_place_search_is_off_unless_asked_for():
    assert Settings().place_search == "none"
    assert Settings().google_places_api_key is None


# --- the endpoint ------------------------------------------------------------------------


@pytest.fixture
def searching(container, repository, signups, notifier, clock, accounts, reports, photo_storage):
    """The app with the mock place search switched on."""
    from fastapi.testclient import TestClient

    from app.api.container import Container
    from app.infrastructure.auth import DevTokenVerifier
    from app.main import create_app
    from tests.fakes import SequentialIds

    built = Container.build(
        repository,
        signups,
        notifier,
        DevTokenVerifier(),
        clock,
        SequentialIds(),
        accounts=accounts,
        reports=reports,
        photos=photo_storage,
        place_search=MockPlaceSearch(),
    )
    return TestClient(create_app(Settings(repository_backend="memory"), container=built))


def test_it_needs_an_account(searching):
    assert searching.get("/locations/autocomplete", params={"input": "cannon"}).status_code == 401


def test_it_suggests_places(searching, organiser):
    response = searching.get(
        "/locations/autocomplete", params={"input": "cannon"}, headers=organiser
    )
    assert response.status_code == 200
    assert response.json() == [
        {
            "place_id": "mock-place-cannon-hill-park",
            "text": "Cannon Hill Park, Edgbaston Rd, Birmingham, UK",
            "main_text": "Cannon Hill Park",
            "secondary_text": "Edgbaston Rd, Birmingham, UK",
        }
    ]


@pytest.mark.parametrize("text", ["", "  ", "ca", " c a "])
def test_short_searches_are_empty_and_not_counted(searching, organiser, text, signups):
    assert (
        searching.get("/locations/autocomplete", params={"input": text}, headers=organiser).json()
        == []
    )


def test_a_very_long_search_is_refused(searching, organiser):
    response = searching.get(
        "/locations/autocomplete", params={"input": "x" * 101}, headers=organiser
    )
    assert response.status_code == 422


def test_when_search_is_not_set_up_the_answer_is_503(client, organiser):
    response = client.get("/locations/autocomplete", params={"input": "cannon"}, headers=organiser)
    assert response.status_code == 503


def test_searches_are_limited_per_person_per_day(searching, organiser, other_user):
    params = {"input": "cannon"}
    for _ in range(PLACE_SEARCHES_PER_DAY):
        assert (
            searching.get("/locations/autocomplete", params=params, headers=organiser).status_code
            == 200
        )
    assert (
        searching.get("/locations/autocomplete", params=params, headers=organiser).status_code
        == 429
    )
    # Someone else is unaffected.
    assert (
        searching.get("/locations/autocomplete", params=params, headers=other_user).status_code
        == 200
    )


# --- the place on an event ---------------------------------------------------------------

PLACE = "ChIJ-park_1"


def test_an_event_keeps_the_place_it_was_picked_from(client, valid_body, organiser):
    created = client.post("/events", json={**valid_body, "place_id": PLACE}, headers=organiser)
    assert created.json()["place_id"] == PLACE
    assert client.get("/events/event-1").json()["place_id"] == PLACE


@pytest.mark.parametrize("bad", ["x", "has space", "a/b/c/d/e", "https://evil.example", "x" * 301])
def test_a_place_id_must_look_like_one(client, valid_body, organiser, bad):
    response = client.post("/events", json={**valid_body, "place_id": bad}, headers=organiser)
    assert response.status_code == 422


def test_the_place_is_forgotten_when_the_location_is_typed_over(client, valid_body, organiser):
    client.post("/events", json={**valid_body, "place_id": PLACE}, headers=organiser)
    same = client.patch("/events/event-1", json={"title": "New name"}, headers=organiser)
    assert same.json()["place_id"] == PLACE
    typed = client.patch("/events/event-1", json={"location": "By the lake"}, headers=organiser)
    assert typed.json()["place_id"] is None


def test_a_new_location_can_come_with_its_place(client, valid_body, organiser):
    client.post("/events", json=valid_body, headers=organiser)
    picked = client.patch(
        "/events/event-1",
        json={"location": "Sutton Park", "place_id": "ChIJ-sutton"},
        headers=organiser,
    )
    assert (picked.json()["location"], picked.json()["place_id"]) == ("Sutton Park", "ChIJ-sutton")
    cleared = client.patch("/events/event-1", json={"place_id": ""}, headers=organiser)
    assert cleared.json()["place_id"] is None


def test_changing_only_the_place_does_not_email_anyone(
    client, valid_body, organiser, other_user, notifier
):
    client.post("/events", json=valid_body, headers=organiser)
    client.post("/events/event-1/signups", headers=other_user)
    notifier.sent.clear()
    client.patch("/events/event-1", json={"place_id": "ChIJ-park_1"}, headers=organiser)
    assert notifier.sent == []
    assert client.get("/events/event-1").json()["place_id"] == "ChIJ-park_1"


def test_when_google_refuses_the_log_says_why_without_the_key(caplog):
    import io

    body = (
        b'{"error": {"code": 403, "status": "PERMISSION_DENIED", "message": '
        b'"Places API (New) has not been used in project 123 or it is disabled. key=secret-key"}}'
    )

    def post(url, body_, headers):
        raise urllib.error.HTTPError(url, 403, "Forbidden", {}, io.BytesIO(body))

    search = GooglePlaceSearch("secret-key", "https://places.example", post)
    with caplog.at_level("WARNING"), pytest.raises(PlaceSearchUnavailable):
        search.autocomplete("cannon")
    assert "HTTP 403" in caplog.text
    assert "PERMISSION_DENIED" in caplog.text
    assert "has not been used in project" in caplog.text
    assert "secret-key" not in caplog.text


def test_a_refusal_with_no_readable_reason_is_still_logged(caplog):
    import io

    def post(url, body, headers):
        raise urllib.error.HTTPError(url, 500, "Oops", {}, io.BytesIO(b"<html>"))

    with caplog.at_level("WARNING"), pytest.raises(PlaceSearchUnavailable):
        GooglePlaceSearch("k", "https://places.example", post).autocomplete("cannon")
    assert "HTTP 500" in caplog.text
