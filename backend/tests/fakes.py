from datetime import datetime
from itertools import count

from app.domain import BIRMINGHAM, Principal

NOW = datetime(2027, 1, 4, 9, 0, tzinfo=BIRMINGHAM)  # a Monday

ORGANISER = Principal("organiser-1", "olivia@example.org", "Olivia Organiser")
OTHER_USER = Principal("user-2", "sam@example.org", "Sam Someone")
MODERATOR = Principal("mod-1", "mo@example.org", "Mo Derator", is_moderator=True)


def dev_token(principal: Principal) -> str:
    token = f"dev:{principal.user_id}:{principal.email}:{principal.name}"
    return token + ":moderator" if principal.is_moderator else token


def auth(principal: Principal) -> dict[str, str]:
    """Request headers for a signed-in dev user."""
    return {"Authorization": f"Bearer {dev_token(principal)}"}


class FakeClock:
    def __init__(self, now: datetime = NOW) -> None:
        self.current = now

    def now(self) -> datetime:
        return self.current


class SequentialIds:
    def __init__(self) -> None:
        self._counter = count(1)
        self._tokens = count(1)

    def new_id(self) -> str:
        return f"event-{next(self._counter)}"

    def new_token(self) -> str:
        return f"token-{next(self._tokens)}"
