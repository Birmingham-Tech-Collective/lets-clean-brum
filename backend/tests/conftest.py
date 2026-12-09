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
    "OTEL_EXPORTER_OTLP_ENDPOINT",
)
for _name in SETTING_VARS:
    os.environ.pop(_name, None)
os.environ["REPOSITORY_BACKEND"] = "memory"

import pytest
from fastapi.testclient import TestClient

from app.api.container import Container
from app.config import Settings, get_settings
from app.infrastructure.memory_repository import InMemoryEventRepository
from app.main import create_app
from tests.fakes import FakeClock, SequentialIds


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
def client(repository: InMemoryEventRepository, clock: FakeClock) -> TestClient:
    container = Container.build(repository, clock, SequentialIds())
    app = create_app(Settings(repository_backend="memory"), container=container)
    return TestClient(app)


@pytest.fixture
def valid_body() -> dict[str, str]:
    return {
        "title": "Cannon Hill Park litter pick",
        "description": "Gloves provided. About 2 hours.",
        "location": "Cannon Hill Park, main gate",
        "date_time": "2027-01-09T10:00",
    }
