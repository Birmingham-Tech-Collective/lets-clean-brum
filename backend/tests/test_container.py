"""The composition root: settings decide which adapters get wired in."""

from io import BytesIO

import boto3
import pytest
from fastapi.testclient import TestClient
from moto import mock_aws
from PIL import Image

from app.api.container import (
    Container,
    UnsafeConfiguration,
    build_container,
    build_notifier,
    build_photo_storage,
    build_repositories,
    build_token_verifier,
)
from app.config import Settings
from app.domain import NotAuthenticated
from app.infrastructure.auth import CognitoTokenVerifier, DevTokenVerifier, RejectingTokenVerifier
from app.infrastructure.dynamodb_contribution_repository import (
    DynamoDbContributionRepository,
)
from app.infrastructure.dynamodb_repository import DynamoDbEventRepository
from app.infrastructure.dynamodb_signup_repository import DynamoDbSignupRepository
from app.infrastructure.memory_repository import InMemoryEventRepository, InMemorySignupRepository
from app.infrastructure.notifiers import LoggingNotifier, SesNotifier, SmtpNotifier
from app.infrastructure.photo_storage import InMemoryPhotoStorage, LocalPhotoStorage, S3PhotoStorage
from app.main import create_app
from tests.fakes import ORGANISER, FakeClock, SequentialIds, auth
from tests.pictures import GPS_IFD, jpeg_with_gps


def settings(**overrides) -> Settings:
    return Settings(_env_file=None, **overrides)


def test_memory_mode_with_sample_data():
    events, signups, *_ = build_repositories(
        settings(repository_backend="memory", seed_sample_data=True), FakeClock()
    )
    assert isinstance(events, InMemoryEventRepository)
    assert isinstance(signups, InMemorySignupRepository)
    assert len(events.list_all()) == 6


def test_memory_mode_starts_empty_by_default():
    events, *_ = build_repositories(settings(repository_backend="memory"), FakeClock())
    assert events.list_all() == []


def test_dynamodb_mode_creates_every_table_when_asked(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        events, signups, *_, contributions = build_repositories(
            settings(
                repository_backend="dynamodb",
                auto_create_table=True,
                events_table_name="TestEvents",
                signups_table_name="TestSignups",
                reports_table_name="TestReports",
                contributions_table_name="TestContributions",
            ),
            FakeClock(),
        )
        assert isinstance(events, DynamoDbEventRepository)
        assert isinstance(signups, DynamoDbSignupRepository)
        assert isinstance(contributions, DynamoDbContributionRepository)
        client = boto3.client("dynamodb", region_name="eu-west-2")
        tables = client.list_tables()["TableNames"]
        assert sorted(tables) == ["TestContributions", "TestEvents", "TestReports", "TestSignups"]
        index = client.describe_table(TableName="TestContributions")["Table"][
            "GlobalSecondaryIndexes"
        ][0]
        assert index["IndexName"] == "by_item"
        assert index["Projection"]["ProjectionType"] == "KEYS_ONLY"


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


def test_photo_storage_follows_settings(tmp_path):
    assert isinstance(build_photo_storage(settings()), InMemoryPhotoStorage)
    assert isinstance(
        build_photo_storage(settings(photo_storage="local", photos_dir=str(tmp_path))),
        LocalPhotoStorage,
    )
    with pytest.raises(ValueError, match="PHOTOS_BUCKET"):
        build_photo_storage(settings(photo_storage="s3"))
    assert isinstance(
        build_photo_storage(settings(photo_storage="s3", photos_bucket="bucket")), S3PhotoStorage
    )


@pytest.mark.parametrize(
    ("setting", "expected"),
    [
        ("/", "/"),
        ("/api", "/api/"),
        ("/api/", "/api/"),
        ("https://d111.cloudfront.net", "https://d111.cloudfront.net/"),
    ],
)
def test_photo_urls_are_the_base_url_plus_the_key(setting, expected):
    container = build_container(settings(repository_backend="memory", photo_base_url=setting))
    assert container.photo_base_url == expected


def test_only_local_and_memory_storage_serve_photos_through_the_api():
    assert build_container(settings(repository_backend="memory")).get_photo is not None
    s3 = build_container(
        settings(repository_backend="memory", photo_storage="s3", photos_bucket="bucket")
    )
    assert s3.get_photo is None


def test_the_whole_thing_on_dynamodb_and_s3(monkeypatch):
    """Reports and photos end to end with the AWS adapters (moto standing in for AWS)."""
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        s3 = boto3.client("s3", region_name="eu-west-2")
        s3.create_bucket(
            Bucket="photos", CreateBucketConfiguration={"LocationConstraint": "eu-west-2"}
        )
        config = settings(
            repository_backend="dynamodb",
            auto_create_table=True,
            auth_mode="dev",
            dynamodb_endpoint="http://localhost:8001",
            photo_storage="s3",
            photos_bucket="photos",
            photo_base_url="https://cdn.example",
        )
        # Moto can't see the fake DynamoDB Local address, so wire the repositories to its table.
        events, signups, reports, quota, contributions = build_repositories(
            config.model_copy(update={"dynamodb_endpoint": None}), FakeClock()
        )
        container = Container.build(
            events,
            signups,
            LoggingNotifier(),
            DevTokenVerifier(),
            FakeClock(),
            SequentialIds(),
            reports=reports,
            photos=build_photo_storage(config),
            quota=quota,
            photo_base_url="https://cdn.example/",
            serve_photos=False,
            contributions=contributions,
        )
        client = TestClient(create_app(settings(repository_backend="memory"), container=container))
        headers = auth(ORGANISER)

        uploaded = client.post(
            "/photos", files={"file": ("a.jpg", jpeg_with_gps(), "image/jpeg")}, headers=headers
        ).json()
        created = client.post(
            "/reports",
            json={
                "title": "Dumped tyres",
                "description": "Six tyres",
                "location": "Canal towpath",
                "photo_ids": [uploaded["photo_id"]],
            },
            headers=headers,
        ).json()

        key = f"photos/{created['report_id']}/{uploaded['photo_id']}.jpg"
        assert created["photos"][0]["url"] == f"https://cdn.example/{key}"
        assert [o["Key"] for o in s3.list_objects_v2(Bucket="photos")["Contents"]] == [key]
        stored = Image.open(BytesIO(s3.get_object(Bucket="photos", Key=key)["Body"].read()))
        assert stored.getexif().get_ifd(GPS_IFD) == {}
        assert [r["title"] for r in client.get("/reports").json()] == ["Dumped tyres"]
        assert client.get("/me/reports", headers=headers).json()[0]["report_id"]
        assert client.get("/" + key).status_code == 404  # the CDN serves it, not the API

        assert client.delete(f"/reports/{created['report_id']}", headers=headers).status_code == 204
        assert "Contents" not in s3.list_objects_v2(Bucket="photos")
