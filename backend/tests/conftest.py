import os

# Tests must never depend on the developer's shell or a local .env: pin every setting the app reads
# before app.main is imported (it builds the module-level app at import time).
SETTING_VARS = (
    "REPOSITORY_BACKEND",
    "EVENTS_TABLE_NAME",
    "DYNAMODB_ENDPOINT",
    "AWS_REGION",
    "AUTO_CREATE_TABLE",
    "SEED_SAMPLE_DATA",
    "CORS_ALLOW_ORIGINS",
    "SIGNUPS_TABLE_NAME",
    "REPORTS_TABLE_NAME",
    "CONTRIBUTIONS_TABLE_NAME",
    "PHOTO_STORAGE",
    "PHOTOS_BUCKET",
    "PHOTOS_DIR",
    "PHOTO_BASE_URL",
    "AUTH_MODE",
    "COGNITO_USER_POOL_ID",
    "COGNITO_APP_CLIENT_ID",
    "NOTIFIER",
    "SMTP_HOST",
    "SMTP_PORT",
    "NOTIFY_FROM_EMAIL",
    "SITE_URL",
    "REQUIRE_GUEST_CONFIRMATION",
    "PLACE_SEARCH",
    "GOOGLE_PLACES_API_KEY",
    "GOOGLE_PLACES_BASE_URL",
    "AWS_LAMBDA_FUNCTION_NAME",
    "AWS_EXECUTION_ENV",
    "OTEL_EXPORTER_OTLP_ENDPOINT",
)
for _name in SETTING_VARS:
    os.environ.pop(_name, None)
os.environ["REPOSITORY_BACKEND"] = "memory"

import pytest
from fastapi.testclient import TestClient

from app.api.container import Container
from app.application.contributions import Credits
from app.config import Settings, get_settings
from app.infrastructure.auth import DevTokenVerifier, InMemoryAccountDirectory
from app.infrastructure.memory_repository import (
    InMemoryContributionRepository,
    InMemoryEventRepository,
    InMemoryReportRepository,
    InMemorySignupRepository,
)
from app.infrastructure.notifiers import InMemoryNotifier
from app.infrastructure.photo_storage import InMemoryPhotoStorage
from app.main import create_app
from tests.fakes import MODERATOR, ORGANISER, OTHER_USER, FakeClock, SequentialIds, auth


@pytest.fixture(autouse=True)
def isolated_settings(monkeypatch):
    for name in SETTING_VARS:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("REPOSITORY_BACKEND", "memory")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture
def repository() -> InMemoryEventRepository:
    return InMemoryEventRepository()


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def signups() -> InMemorySignupRepository:
    return InMemorySignupRepository()


@pytest.fixture
def notifier() -> InMemoryNotifier:
    return InMemoryNotifier()


@pytest.fixture
def accounts() -> InMemoryAccountDirectory:
    return InMemoryAccountDirectory()


@pytest.fixture
def reports() -> InMemoryReportRepository:
    return InMemoryReportRepository()


@pytest.fixture
def contributions() -> InMemoryContributionRepository:
    return InMemoryContributionRepository()


@pytest.fixture
def credits(contributions, signups, clock) -> Credits:
    return Credits(contributions, signups, clock)


@pytest.fixture
def photo_storage() -> InMemoryPhotoStorage:
    return InMemoryPhotoStorage()


@pytest.fixture
def container(
    repository, signups, notifier, clock, accounts, reports, photo_storage, contributions
) -> Container:
    return Container.build(
        repository,
        signups,
        notifier,
        DevTokenVerifier(),
        clock,
        SequentialIds(),
        site_url="https://clean.example",
        accounts=accounts,
        reports=reports,
        photos=photo_storage,
        photo_base_url="https://cdn.example/",
        contributions=contributions,
    )


@pytest.fixture
def client(container: Container) -> TestClient:
    app = create_app(Settings(repository_backend="memory"), container=container)
    return TestClient(app)


@pytest.fixture
def unconfirmed_guest_client(
    repository, signups, notifier, clock, accounts, reports, photo_storage, contributions
) -> TestClient:
    """The same app with REQUIRE_GUEST_CONFIRMATION off: guests count at once and get no email."""
    container = Container.build(
        repository,
        signups,
        notifier,
        DevTokenVerifier(),
        clock,
        SequentialIds(),
        site_url="https://clean.example",
        accounts=accounts,
        reports=reports,
        photos=photo_storage,
        photo_base_url="https://cdn.example/",
        require_guest_confirmation=False,
        contributions=contributions,
    )
    return TestClient(create_app(Settings(repository_backend="memory"), container=container))


@pytest.fixture
def organiser() -> dict[str, str]:
    return auth(ORGANISER)


@pytest.fixture
def other_user() -> dict[str, str]:
    return auth(OTHER_USER)


@pytest.fixture
def moderator() -> dict[str, str]:
    return auth(MODERATOR)


@pytest.fixture
def valid_body() -> dict[str, str]:
    return {
        "title": "Cannon Hill Park litter pick",
        "description": "Gloves provided. About 2 hours.",
        "location": "Cannon Hill Park, main gate",
        "date_time": "2027-01-09T10:00",
    }
