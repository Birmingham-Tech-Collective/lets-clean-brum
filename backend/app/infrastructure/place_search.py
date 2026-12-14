"""PlaceSearch adapters: Google Places (New) in AWS, WireMock locally, a fixed list for mock mode,
and one that says searching isn't set up.

Only the text of a suggestion and Google's place id are kept: no coordinates, and no details call,
so each keystroke search is one Autocomplete request. Google asks for "Powered by Google" to be
shown next to the suggestions, which the frontend does.
"""

import json
import logging
import urllib.error
import urllib.request
from collections.abc import Callable
from typing import Any

from app.application.ports import PlaceSuggestion
from app.domain import PlaceSearchUnavailable

logger = logging.getLogger(__name__)

# Everything here is in Birmingham, so results near it come first (a bias, not a limit: a
# litter-picker can still find a street in Solihull).
BIRMINGHAM_CENTRE = {"latitude": 52.4862, "longitude": -1.8904}
BIAS_RADIUS_METRES = 30_000.0
MAX_SUGGESTIONS = 5

Post = Callable[[str, dict[str, Any], dict[str, str]], dict[str, Any]]


def _post_json(url: str, body: dict[str, Any], headers: dict[str, str]) -> dict[str, Any]:
    request = urllib.request.Request(  # noqa: S310  (https or the local mock, set by us)
        url, data=json.dumps(body).encode(), headers=headers, method="POST"
    )
    with urllib.request.urlopen(request, timeout=5) as response:  # noqa: S310
        parsed = json.loads(response.read())
    return parsed if isinstance(parsed, dict) else {}


class GooglePlaceSearch:
    """Places API (New): POST /v1/places:autocomplete. The key goes in a header, never the URL, so
    it can't end up in a log line."""

    def __init__(self, api_key: str, base_url: str, post: Post | None = None) -> None:
        self._api_key = api_key
        self._url = base_url.rstrip("/") + "/v1/places:autocomplete"
        self._post = post or _post_json

    def autocomplete(self, text: str) -> list[PlaceSuggestion]:
        body = {
            "input": text,
            "languageCode": "en-GB",
            "includedRegionCodes": ["gb"],
            "locationBias": {"circle": {"center": BIRMINGHAM_CENTRE, "radius": BIAS_RADIUS_METRES}},
        }
        headers = {"Content-Type": "application/json", "X-Goog-Api-Key": self._api_key}
        try:
            payload = self._post(self._url, body, headers)
        except urllib.error.HTTPError as error:
            # Google said no. Its reason (a status such as PERMISSION_DENIED and a sentence like
            # "Places API (New) has not been enabled") is what tells the owner what to fix.
            logger.warning(
                "Place search failed: Google answered HTTP %s: %s",
                error.code,
                _google_reason(error, self._api_key),
            )
            raise PlaceSearchUnavailable("Google Places refused the request") from None
        except (urllib.error.URLError, TimeoutError, ValueError, OSError) as error:
            # The reason is logged, the request (which carries the key) is not.
            logger.warning("Place search failed: %s", type(error).__name__)
            raise PlaceSearchUnavailable("Google Places didn't answer") from None
        return parse_suggestions(payload)


def _google_reason(error: urllib.error.HTTPError, api_key: str) -> str:
    """Google's own explanation from an error answer, short and with the key scrubbed out."""
    try:
        detail = json.loads(error.read(4096)).get("error", {})
        reason = f"{detail.get('status', '')} {detail.get('message', '')}".strip()
    except (ValueError, AttributeError, OSError):
        reason = ""
    return (reason or "no reason given").replace(api_key, "***")[:300]


def parse_suggestions(payload: dict[str, Any]) -> list[PlaceSuggestion]:
    found: list[PlaceSuggestion] = []
    for suggestion in payload.get("suggestions") or []:
        prediction = suggestion.get("placePrediction") if isinstance(suggestion, dict) else None
        if not isinstance(prediction, dict):
            continue  # a "query prediction" (a search phrase), not a place
        place_id = prediction.get("placeId")
        text = (prediction.get("text") or {}).get("text")
        if not isinstance(place_id, str) or not isinstance(text, str) or not place_id or not text:
            continue
        structured = prediction.get("structuredFormat") or {}
        main = (structured.get("mainText") or {}).get("text")
        secondary = (structured.get("secondaryText") or {}).get("text")
        found.append(
            PlaceSuggestion(
                place_id=place_id,
                text=text,
                main_text=main if isinstance(main, str) and main else text,
                secondary_text=secondary if isinstance(secondary, str) else "",
            )
        )
    return found[:MAX_SUGGESTIONS]


class UnavailablePlaceSearch:
    """Searching isn't set up (no key): the form just has a plain location box."""

    def autocomplete(self, text: str) -> list[PlaceSuggestion]:
        raise PlaceSearchUnavailable("Place search isn't set up")


_MOCK_PLACES = (
    ("mock-place-cannon-hill-park", "Cannon Hill Park", "Edgbaston Rd, Birmingham, UK"),
    ("mock-place-digbeth-high-street", "Digbeth High Street", "Digbeth, Birmingham, UK"),
    ("mock-place-typhoo-wharf", "Typhoo Wharf", "Digbeth, Birmingham B5, UK"),
    ("mock-place-selly-oak-park", "Selly Oak Park", "Gibbins Rd, Birmingham, UK"),
    ("mock-place-sutton-park", "Sutton Park", "Sutton Coldfield, UK"),
    ("mock-place-bullring", "Bullring & Grand Central", "Birmingham, UK"),
    ("mock-place-edgbaston-reservoir", "Edgbaston Reservoir", "Reservoir Rd, Birmingham, UK"),
)


class MockPlaceSearch:
    """A few fixed Birmingham places that contain what was typed. For running without a key."""

    def autocomplete(self, text: str) -> list[PlaceSuggestion]:
        needle = text.lower()
        return [
            PlaceSuggestion(place_id, f"{main}, {secondary}", main, secondary)
            for place_id, main, secondary in _MOCK_PLACES
            if needle in f"{main} {secondary}".lower()
        ][:MAX_SUGGESTIONS]
