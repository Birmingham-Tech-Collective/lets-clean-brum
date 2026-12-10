"""TokenVerifier adapters: Amazon Cognito in AWS, and a fake-user verifier for local development."""

import logging

import jwt
from jwt import PyJWKClient

from app.domain import NotAuthenticated, Principal

logger = logging.getLogger(__name__)

MODERATORS_GROUP = "moderators"


class CognitoTokenVerifier:
    """Checks a Cognito ID token: an RS256 signature from the user pool's published keys, the
    right issuer and audience (this app's client), token_use=id, and not expired."""

    def __init__(
        self,
        region: str,
        user_pool_id: str,
        app_client_id: str,
        jwk_client: PyJWKClient | None = None,
    ) -> None:
        self._issuer = f"https://cognito-idp.{region}.amazonaws.com/{user_pool_id}"
        self._app_client_id = app_client_id
        # PyJWKClient caches the downloaded keys, so most requests make no network call.
        self._jwk_client = jwk_client or PyJWKClient(
            f"{self._issuer}/.well-known/jwks.json", cache_keys=True
        )

    def verify(self, token: str) -> Principal:
        try:
            key = self._jwk_client.get_signing_key_from_jwt(token)
            claims = jwt.decode(
                token,
                key.key,
                algorithms=["RS256"],
                audience=self._app_client_id,
                issuer=self._issuer,
                options={"require": ["exp", "iss", "aud", "sub"]},
            )
        except jwt.PyJWTError as error:
            logger.info("Rejected token: %s", error)
            raise NotAuthenticated("Invalid token") from None
        if claims.get("token_use") != "id":
            raise NotAuthenticated("Not an ID token")
        email = str(claims.get("email", ""))
        name = str(claims.get("name") or email.split("@")[0] or "Someone")
        groups = claims.get("cognito:groups") or []
        return Principal(
            user_id=str(claims["sub"]),
            email=email,
            name=name,
            is_moderator=MODERATORS_GROUP in groups,
        )


class DevTokenVerifier:
    """Local development only. Accepts `dev:<user_id>:<email>:<name>[:moderator]` with no
    signature check, so anyone can claim to be anyone. build_token_verifier refuses to create
    it in AWS."""

    PREFIX = "dev:"

    def verify(self, token: str) -> Principal:
        if not token.startswith(self.PREFIX):
            raise NotAuthenticated("Invalid token")
        parts = token[len(self.PREFIX) :].split(":")
        is_moderator = len(parts) == 4 and parts[3] == "moderator"
        if len(parts) != 3 and not is_moderator:
            raise NotAuthenticated("Invalid token")
        user_id, email, name = (part.strip() for part in parts[:3])
        if not (user_id and email and name):
            raise NotAuthenticated("Invalid token")
        return Principal(user_id=user_id, email=email, name=name, is_moderator=is_moderator)


class RejectingTokenVerifier:
    """Used when Cognito isn't configured: nobody can sign in, but browsing still works."""

    def verify(self, token: str) -> Principal:
        raise NotAuthenticated("Sign-in isn't configured")
