"""Token verification, with a locally generated RSA key and JWKS: no network."""

import json
import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt import PyJWKClient
from jwt.algorithms import RSAAlgorithm

from app.domain import AuthUnavailable, NotAuthenticated, Principal
from app.infrastructure.auth import CognitoTokenVerifier, DevTokenVerifier

REGION = "eu-west-2"
POOL = "eu-west-2_TestPool"
CLIENT_ID = "test-client-id"
ISSUER = f"https://cognito-idp.{REGION}.amazonaws.com/{POOL}"


def make_key():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


KEY = make_key()
OTHER_KEY = make_key()


def jwks_for(*keys_by_kid: tuple[str, rsa.RSAPrivateKey]) -> dict:
    keys = []
    for kid, key in keys_by_kid:
        jwk = json.loads(RSAAlgorithm.to_jwk(key.public_key()))
        keys.append({**jwk, "kid": kid, "use": "sig", "alg": "RS256"})
    return {"keys": keys}


class LocalJwks(PyJWKClient):
    """Serves a JWKS from memory instead of fetching it over HTTP."""

    def __init__(self, jwks: dict, **kwargs) -> None:
        super().__init__("https://not-fetched.invalid/jwks.json", **kwargs)
        self.jwks = jwks
        self.fetches = 0

    def fetch_data(self):
        self.fetches += 1
        return self.jwks


def claims(**overrides) -> dict:
    now = int(time.time())
    base = {
        "sub": "abc-123",
        "iss": ISSUER,
        "aud": CLIENT_ID,
        "token_use": "id",
        "email": "Olivia@example.org",
        "email_verified": True,
        "name": "Olivia Organiser",
        "iat": now,
        "exp": now + 3600,
    }
    base.update(overrides)
    return {k: v for k, v in base.items() if v is not None}


def token(payload: dict | None = None, key=KEY, kid="key-1", alg="RS256") -> str:
    return jwt.encode(payload or claims(), key, algorithm=alg, headers={"kid": kid})


@pytest.fixture
def jwks_client() -> LocalJwks:
    return LocalJwks(jwks_for(("key-1", KEY)))


@pytest.fixture
def verifier(jwks_client) -> CognitoTokenVerifier:
    return CognitoTokenVerifier(REGION, POOL, CLIENT_ID, jwk_client=jwks_client)


def test_a_valid_id_token_becomes_a_principal(verifier):
    assert verifier.verify(token()) == Principal(
        user_id="abc-123",
        email="Olivia@example.org",
        name="Olivia Organiser",
        is_moderator=False,
        username="abc-123",
    )


def test_the_cognito_username_claim_is_kept_for_account_deletion(verifier):
    principal = verifier.verify(token(claims(**{"cognito:username": "google_1234"})))
    assert principal.user_id == "abc-123"
    assert principal.account_username == "google_1234"


def test_members_of_the_moderators_group_are_moderators(verifier):
    principal = verifier.verify(token(claims(**{"cognito:groups": ["testers", "moderators"]})))
    assert principal.is_moderator is True


def test_other_groups_do_not_make_a_moderator(verifier):
    assert (
        verifier.verify(token(claims(**{"cognito:groups": ["moderators-fan-club"]}))).is_moderator
        is False
    )
    assert verifier.verify(token(claims(**{"cognito:groups": []}))).is_moderator is False


def test_the_name_falls_back_to_the_start_of_the_email(verifier):
    principal = verifier.verify(token(claims(name=None, email="sam@example.org")))
    assert principal.name == "sam"


@pytest.mark.parametrize(
    "payload",
    [
        claims(exp=int(time.time()) - 300),
        claims(iss="https://cognito-idp.eu-west-2.amazonaws.com/eu-west-2_Other"),
        claims(aud="someone-elses-client"),
        claims(aud=None),
        claims(exp=None),
        claims(sub=None),
        claims(token_use="access"),
        claims(token_use=None),
    ],
    ids=[
        "expired",
        "wrong-issuer",
        "wrong-audience",
        "no-aud",
        "no-exp",
        "no-sub",
        "access-token",
        "no-use",
    ],
)
def test_bad_claims_are_rejected(verifier, payload):
    with pytest.raises(NotAuthenticated):
        verifier.verify(token(payload))


def test_a_token_signed_by_a_different_key_is_rejected(verifier):
    with pytest.raises(NotAuthenticated):
        verifier.verify(token(key=OTHER_KEY))  # right kid, wrong signature


def test_an_unknown_key_id_is_rejected(verifier):
    with pytest.raises(NotAuthenticated):
        verifier.verify(token(kid="not-in-the-jwks"))


def test_unsigned_and_hs256_tokens_are_rejected(verifier):
    unsigned = jwt.encode(claims(), None, algorithm="none", headers={"kid": "key-1"})
    hmac = jwt.encode(
        claims(), "secret-secret-secret-secret-secret", algorithm="HS256", headers={"kid": "key-1"}
    )
    for bad in (unsigned, hmac):
        with pytest.raises(NotAuthenticated):
            verifier.verify(bad)


@pytest.mark.parametrize("bad", ["", "garbage", "a.b.c", "Bearer x"])
def test_garbage_is_rejected(verifier, bad):
    with pytest.raises(NotAuthenticated):
        verifier.verify(bad)


def test_keys_are_cached_between_requests(verifier, jwks_client):
    for _ in range(3):
        verifier.verify(token())
    assert jwks_client.fetches == 1


def test_an_unverified_email_is_rejected(verifier):
    for value in (False, None, "false"):
        with pytest.raises(NotAuthenticated):
            verifier.verify(token(claims(email_verified=value)))
    assert verifier.verify(token(claims(email_verified="true"))).email == "Olivia@example.org"


def test_a_string_in_place_of_the_groups_list_is_not_a_moderator(verifier):
    # "moderators" in "not-moderators" is True for a string, which must not count.
    payload = claims(**{"cognito:groups": "not-moderators"})
    assert verifier.verify(token(payload)).is_moderator is False


def test_small_clock_differences_are_tolerated_but_not_large_ones(verifier):
    now = int(time.time())
    assert verifier.verify(token(claims(exp=now - 30))).user_id == "abc-123"
    with pytest.raises(NotAuthenticated):
        verifier.verify(token(claims(exp=now - 300)))
    assert verifier.verify(token(claims(iat=now + 30, nbf=now + 30))).user_id == "abc-123"


def test_a_rotated_key_is_picked_up_without_waiting_for_the_cache_to_expire():
    client = LocalJwks(jwks_for(("old", KEY)), cooldown_duration=0)
    verifier = CognitoTokenVerifier(REGION, POOL, CLIENT_ID, jwk_client=client)
    assert verifier.verify(token(kid="old"))
    client.jwks = jwks_for(("new", OTHER_KEY))
    assert verifier.verify(token(key=OTHER_KEY, kid="new")).user_id == "abc-123"
    with pytest.raises(NotAuthenticated):  # the withdrawn key is no longer trusted
        verifier.verify(token(kid="old"))


def test_the_default_key_cache_expires_and_does_not_pin_keys_forever():
    client = CognitoTokenVerifier(REGION, POOL, CLIENT_ID)._jwk_client
    assert client.jwk_set_cache.lifespan == 3600
    # Per-key caching has no expiry, so it stays off (the attribute would be an lru_cache).
    assert not hasattr(client.get_signing_key, "cache_info")


def test_an_unreachable_jwks_is_a_503_not_a_sign_out():
    class Broken(LocalJwks):
        def fetch_data(self):
            raise jwt.PyJWKClientConnectionError("no network")

    verifier = CognitoTokenVerifier(REGION, POOL, CLIENT_ID, jwk_client=Broken({}))
    with pytest.raises(AuthUnavailable):
        verifier.verify(token())


def test_the_jwks_url_is_derived_from_the_pool():
    verifier = CognitoTokenVerifier(REGION, POOL, CLIENT_ID)
    assert verifier._jwk_client.uri == f"{ISSUER}/.well-known/jwks.json"


def test_the_api_accepts_a_cognito_token_end_to_end(
    container, repository, signups, notifier, clock
):
    from dataclasses import replace

    from fastapi.testclient import TestClient

    from app.config import Settings
    from app.main import create_app

    verifier = CognitoTokenVerifier(
        REGION, POOL, CLIENT_ID, jwk_client=LocalJwks(jwks_for(("key-1", KEY)))
    )
    client = TestClient(
        create_app(
            Settings(repository_backend="memory"), replace(container, token_verifier=verifier)
        )
    )
    good = {"Authorization": f"Bearer {token(claims(**{'cognito:groups': ['moderators']}))}"}
    assert client.get("/me", headers=good).json()["is_moderator"] is True
    assert (
        client.get("/me", headers={"Authorization": f"Bearer {token(key=OTHER_KEY)}"}).status_code
        == 401
    )
    # A dev token is just garbage to the real verifier.
    assert (
        client.get("/me", headers={"Authorization": "Bearer dev:u:a@b.co:Name"}).status_code == 401
    )


def test_the_api_answers_503_when_the_keys_cant_be_fetched(container):
    from dataclasses import replace

    from fastapi.testclient import TestClient

    from app.config import Settings
    from app.main import create_app

    class Broken(LocalJwks):
        def fetch_data(self):
            raise jwt.PyJWKClientConnectionError("no network")

    verifier = CognitoTokenVerifier(REGION, POOL, CLIENT_ID, jwk_client=Broken({}))
    client = TestClient(
        create_app(
            Settings(repository_backend="memory"), replace(container, token_verifier=verifier)
        )
    )
    response = client.get("/me", headers={"Authorization": f"Bearer {token()}"})
    assert response.status_code == 503


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("dev:u1:a@example.org:Ann Example", Principal("u1", "a@example.org", "Ann Example")),
        ("dev:u1:a@example.org:Ann:moderator", Principal("u1", "a@example.org", "Ann", True)),
    ],
)
def test_dev_tokens(raw, expected):
    assert DevTokenVerifier().verify(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "u1:a@example.org:Ann",
        "dev:",
        "dev:u1",
        "dev:u1:a@example.org",
        "dev:u1::Ann",
        "dev::a@example.org:Ann",
        "dev:u1:a@example.org:Ann:admin",
        "dev:u1:a@example.org:Ann:moderator:extra",
        "dev:u1:a@example.org:",
    ],
)
def test_malformed_dev_tokens_are_rejected(raw):
    with pytest.raises(NotAuthenticated):
        DevTokenVerifier().verify(raw)
