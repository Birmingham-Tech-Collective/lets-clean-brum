"""Real implementations of the Clock and IdGenerator ports."""

import secrets
import uuid
from datetime import datetime

from app.domain import BIRMINGHAM


class SystemClock:
    def now(self) -> datetime:
        return datetime.now(BIRMINGHAM)


class UuidGenerator:
    def new_id(self) -> str:
        return str(uuid.uuid4())

    def new_token(self) -> str:
        return secrets.token_urlsafe(32)
