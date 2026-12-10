"""Who is making a request, once their token has been checked."""

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Principal:
    user_id: str
    email: str
    name: str
    is_moderator: bool = False
