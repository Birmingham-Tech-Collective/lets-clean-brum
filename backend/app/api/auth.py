"""FastAPI dependencies that turn `Authorization: Bearer <token>` into a Principal."""

from typing import Annotated

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.api.container import Container, get_container
from app.domain import NotAllowed, NotAuthenticated, Principal

# auto_error is off so a missing header is ours to handle (guests are fine on many routes).
bearer = HTTPBearer(auto_error=False, description="A Cognito ID token")


def _unauthorised(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def optional_principal(
    container: Annotated[Container, Depends(get_container)],
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> Principal | None:
    """None for a guest. A token that is present but bad or expired is a 401, not a guest, so
    the client knows to sign in again."""
    if credentials is None:
        return None
    try:
        return container.token_verifier.verify(credentials.credentials)
    except NotAuthenticated:
        raise _unauthorised("Invalid or expired token") from None


def require_principal(
    principal: Annotated[Principal | None, Depends(optional_principal)],
) -> Principal:
    if principal is None:
        raise _unauthorised("Sign in to do this")
    return principal


def require_moderator(principal: Annotated[Principal, Depends(require_principal)]) -> Principal:
    if not principal.is_moderator:
        raise NotAllowed("Only moderators can do this")
    return principal


OptionalPrincipal = Annotated[Principal | None, Depends(optional_principal)]
RequiredPrincipal = Annotated[Principal, Depends(require_principal)]
ModeratorPrincipal = Annotated[Principal, Depends(require_moderator)]
