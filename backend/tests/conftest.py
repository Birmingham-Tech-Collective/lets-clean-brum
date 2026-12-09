import pytest
from fastapi.testclient import TestClient

from app.api.container import Container
from app.config import Settings
from app.infrastructure.memory_repository import InMemoryEventRepository
from app.main import create_app
from tests.fakes import FakeClock, SequentialIds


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
