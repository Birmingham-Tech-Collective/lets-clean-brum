"""TokenVerifier adapters: Amazon Cognito in AWS, and a fake-user verifier for local development."""

import logging
from typing import Any

import boto3
import jwt
from jwt import PyJWKClient

from app.domain import AuthUnavailable, NotAuthenticated, Principal

logger = logging.getLogger(__name__)

MODERATORS_GROUP = "moderators"
JWKS_CACHE_SECONDS = 3600
CLOCK_SKEW_SECONDS = 60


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
        # The downloaded key set is cached for an hour, so most requests make no network call;
        # an unknown key id (after a key rotation) triggers a refresh, rate-limited by PyJWT.
        # The per-key cache stays off: it has no expiry, so a withdrawn key would stay trusted.
        self._jwk_client = jwk_client or PyJWKClient(
            f"{self._issuer}/.well-known/jwks.json",
            cache_keys=False,
            lifespan=JWKS_CACHE_SECONDS,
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
                leeway=CLOCK_SKEW_SECONDS,
                options={"require": ["exp", "iss", "aud", "sub"]},
            )
        except jwt.PyJWKClientConnectionError:
            # Our problem, not the user's: don't tell the client to sign in again.
            logger.error("Couldn't fetch Cognito's signing keys", exc_info=True)
            raise AuthUnavailable("Couldn't fetch signing keys") from None
        except jwt.PyJWTError as error:
            logger.info("Rejected token: %s", error)
            raise NotAuthenticated("Invalid token") from None
        if claims.get("token_use") != "id":
            raise NotAuthenticated("Not an ID token")
        # /me/signups and sign-ups match on email, so only a verified address may be used.
        if claims.get("email_verified") not in (True, "true"):
            raise NotAuthenticated("Email address isn't verified")
        email = str(claims.get("email", ""))
        name = str(claims.get("name") or email.split("@")[0] or "Someone")
        groups = claims.get("cognito:groups")
        if not isinstance(groups, list):  # a bare string would substring-match
            groups = []
        return Principal(
            user_id=str(claims["sub"]),
            email=email,
            name=name,
            is_moderator=MODERATORS_GROUP in groups,
            username=str(claims.get("cognito:username") or claims["sub"]),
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


class CognitoAccountDirectory:
    """Deletes accounts from the Cognito user pool. Needs `cognito-idp:AdminDeleteUser`."""

    def __init__(self, region: str, user_pool_id: str, client: Any = None) -> None:
        self._user_pool_id = user_pool_id
        self._client = client or boto3.client("cognito-idp", region_name=region)

    def delete_user(self, username: str) -> None:
        try:
            self._client.admin_delete_user(UserPoolId=self._user_pool_id, Username=username)
        except self._client.exceptions.UserNotFoundException:
            logger.info("Account %s was already deleted", username)


class InMemoryAccountDirectory:
    """Local development and tests: nothing to delete from, so it just remembers what was
    deleted."""

    def __init__(self) -> None:
        self.deleted: list[str] = []

    def delete_user(self, username: str) -> None:
        if username not in self.deleted:
            self.deleted.append(username)
        logger.info("Account %s deleted (nothing to delete it from in this mode)", username)
