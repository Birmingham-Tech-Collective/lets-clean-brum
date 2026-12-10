"""Who is making a request, once their token has been checked."""

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Principal:
    user_id: str
    email: str
    name: str
    is_moderator: bool = False
    username: str | None = None
    """What the sign-in provider calls this account (Cognito's `cognito:username`), which can differ
    from `user_id`. Needed to delete the account; falls back to `user_id`."""

    @property
    def account_username(self) -> str:
        return self.username or self.user_id
