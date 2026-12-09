"""The composition root: settings decide which adapters get wired in."""

import boto3
from fastapi.testclient import TestClient
from moto import mock_aws

from app.api.container import build_repository
from app.config import Settings
from app.infrastructure.dynamodb_repository import DynamoDbEventRepository
from app.infrastructure.memory_repository import InMemoryEventRepository
from app.main import create_app
from tests.fakes import FakeClock


def test_memory_mode_with_sample_data():
    repository = build_repository(
        Settings(_env_file=None, repository_backend="memory", seed_sample_data=True), FakeClock()
    )
    assert isinstance(repository, InMemoryEventRepository)
    assert len(repository.list_all()) == 6


def test_memory_mode_starts_empty_by_default():
    repository = build_repository(
        Settings(_env_file=None, repository_backend="memory"), FakeClock()
    )
    assert repository.list_all() == []


def test_dynamodb_mode_creates_the_table_when_asked(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        settings = Settings(
            _env_file=None,
            repository_backend="dynamodb",
            auto_create_table=True,
            events_table_name="TestEvents",
        )
        repository = build_repository(settings, FakeClock())
        assert isinstance(repository, DynamoDbEventRepository)
        tables = boto3.client("dynamodb", region_name="eu-west-2").list_tables()["TableNames"]
        assert tables == ["TestEvents"]


def test_create_app_wires_a_working_app_from_settings():
    settings = Settings(
        _env_file=None,
        repository_backend="memory",
        seed_sample_data=True,
        cors_allow_origins="https://a.example, https://b.example",
    )
    assert settings.cors_origins == ["https://a.example", "https://b.example"]
    client = TestClient(create_app(settings))
    assert len(client.get("/events").json()) == 6
