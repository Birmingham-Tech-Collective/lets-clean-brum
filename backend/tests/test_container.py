"""The composition root: settings decide which adapters get wired in."""

import boto3
import pytest
from fastapi.testclient import TestClient
from moto import mock_aws

from app.api.container import (
    UnsafeConfiguration,
    build_notifier,
    build_repositories,
    build_token_verifier,
)
from app.config import Settings
from app.domain import NotAuthenticated
from app.infrastructure.auth import CognitoTokenVerifier, DevTokenVerifier, RejectingTokenVerifier
from app.infrastructure.dynamodb_repository import DynamoDbEventRepository
from app.infrastructure.dynamodb_signup_repository import DynamoDbSignupRepository
from app.infrastructure.memory_repository import InMemoryEventRepository, InMemorySignupRepository
from app.infrastructure.notifiers import LoggingNotifier, SesNotifier, SmtpNotifier
from app.main import create_app
from tests.fakes import FakeClock


def settings(**overrides) -> Settings:
    return Settings(_env_file=None, **overrides)


def test_memory_mode_with_sample_data():
    events, signups = build_repositories(
        settings(repository_backend="memory", seed_sample_data=True), FakeClock()
    )
    assert isinstance(events, InMemoryEventRepository)
    assert isinstance(signups, InMemorySignupRepository)
    assert len(events.list_all()) == 6


def test_memory_mode_starts_empty_by_default():
    events, _ = build_repositories(settings(repository_backend="memory"), FakeClock())
    assert events.list_all() == []


def test_dynamodb_mode_creates_both_tables_when_asked(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        events, signups = build_repositories(
            settings(
                repository_backend="dynamodb",
                auto_create_table=True,
                events_table_name="TestEvents",
                signups_table_name="TestSignups",
            ),
            FakeClock(),
        )
        assert isinstance(events, DynamoDbEventRepository)
        assert isinstance(signups, DynamoDbSignupRepository)
        tables = boto3.client("dynamodb", region_name="eu-west-2").list_tables()["TableNames"]
        assert sorted(tables) == ["TestEvents", "TestSignups"]


def test_create_app_wires_a_working_app_from_settings():
    config = settings(
        repository_backend="memory",
        seed_sample_data=True,
        cors_allow_origins="https://a.example, https://b.example",
    )
    assert config.cors_origins == ["https://a.example", "https://b.example"]
    client = TestClient(create_app(config))
    assert len(client.get("/events").json()) == 6


def test_dev_auth_is_allowed_with_memory_and_with_dynamodb_local():
    assert isinstance(
        build_token_verifier(settings(auth_mode="dev", repository_backend="memory")),
        DevTokenVerifier,
    )
    local = settings(
        auth_mode="dev", repository_backend="dynamodb", dynamodb_endpoint="http://localhost:8001"
    )
    assert isinstance(build_token_verifier(local), DevTokenVerifier)


def test_dev_auth_refuses_to_start_against_real_dynamodb():
    with pytest.raises(UnsafeConfiguration, match="AUTH_MODE=dev"):
        build_token_verifier(settings(auth_mode="dev", repository_backend="dynamodb"))
    with pytest.raises(UnsafeConfiguration):
        create_app(settings(auth_mode="dev", repository_backend="dynamodb"))


def test_cognito_auth_is_the_default_and_needs_a_pool_and_client():
    configured = settings(cognito_user_pool_id="eu-west-2_abc", cognito_app_client_id="client")
    assert isinstance(build_token_verifier(configured), CognitoTokenVerifier)


def test_without_cognito_settings_nobody_can_sign_in_but_the_app_still_starts():
    verifier = build_token_verifier(settings())
    assert isinstance(verifier, RejectingTokenVerifier)
    with pytest.raises(NotAuthenticated):
        verifier.verify("dev:u:a@b.co:Name")
    client = TestClient(create_app(settings(repository_backend="memory")))
    assert client.get("/events").status_code == 200
    assert client.get("/me", headers={"Authorization": "Bearer dev:u:a@b.co:N"}).status_code == 401


def test_notifier_choice_follows_settings():
    assert isinstance(build_notifier(settings()), LoggingNotifier)
    assert isinstance(build_notifier(settings(notifier="ses")), SesNotifier)
    smtp = build_notifier(settings(notifier="smtp", smtp_host="localhost", smtp_port=1025))
    assert isinstance(smtp, SmtpNotifier)
    with pytest.raises(ValueError, match="SMTP_HOST"):
        build_notifier(settings(notifier="smtp"))


@pytest.mark.parametrize("variable", ["AWS_LAMBDA_FUNCTION_NAME", "AWS_EXECUTION_ENV"])
@pytest.mark.parametrize(
    "overrides",
    [
        {"repository_backend": "memory"},
        {"repository_backend": "dynamodb", "dynamodb_endpoint": "http://localhost:8001"},
    ],
)
def test_dev_auth_refuses_to_start_on_lambda_whatever_the_other_settings(
    monkeypatch, variable, overrides
):
    monkeypatch.setenv(variable, "something")
    with pytest.raises(UnsafeConfiguration, match="Lambda"):
        build_token_verifier(settings(auth_mode="dev", **overrides))
    with pytest.raises(UnsafeConfiguration):
        create_app(settings(auth_mode="dev", **overrides))


def test_cognito_mode_is_unaffected_by_running_on_lambda(monkeypatch):
    monkeypatch.setenv("AWS_LAMBDA_FUNCTION_NAME", "lets-clean-brum-dev-api")
    configured = settings(cognito_user_pool_id="eu-west-2_abc", cognito_app_client_id="client")
    assert isinstance(build_token_verifier(configured), CognitoTokenVerifier)
