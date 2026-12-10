"""The Signup entity: someone who says they're coming to a clean-up. Pure Python."""

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Signup:
    signup_id: str
    event_id: str
    name: str
    email: str
    """Lower-cased. There is one sign-up per (event_id, email)."""
    user_id: str | None
    """The account that signed up, or None for a guest."""
    created_at: str
    """UTC, ISO 8601 with offset."""
    unsubscribe_token: str
    """Random and secret: whoever holds it can cancel this sign-up. Never shown in the API."""
    reminded_on: str | None = None
    """The date (YYYY-MM-DD, Birmingham time) the "happening today" email was last sent."""
