"""The Signup entity: someone who says they're coming to a clean-up. Pure Python."""

import hashlib
from dataclasses import dataclass


def signup_id_for(event_id: str, email: str) -> str:
    """One sign-up per person per event, so the id is derived from both (email lower-cased).
    That makes "has this person already signed up?" a key lookup, and a conditional write
    enough to stop two simultaneous requests creating two."""
    return hashlib.sha256(f"{event_id}\n{email}".encode()).hexdigest()[:32]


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
    """The date (YYYY-MM-DD, Birmingham time) the "happening today" email was last sent (or is
    being sent: it is claimed before sending, so overlapping runs can't both send)."""
    confirmed: bool = True
    """Guests start unconfirmed and only count, and get emails, once they click the link in the
    confirmation email. Signed-in users are confirmed straight away."""
    expires_at: int | None = None
    """Unix time after which the sign-up is dropped (also a DynamoDB TTL attribute). An
    unconfirmed sign-up lasts 7 days; a confirmed one is kept until 30 days after the clean-up
    starts."""
    confirmation_sent_at: str | None = None
    """UTC, ISO 8601: when the confirmation email last went out, to limit re-sends."""
