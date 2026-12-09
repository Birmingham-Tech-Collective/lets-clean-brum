from fastapi import FastAPI

from app.telemetry import configure_telemetry


def test_telemetry_is_off_without_an_otlp_endpoint(monkeypatch):
    monkeypatch.delenv("OTEL_EXPORTER_OTLP_ENDPOINT", raising=False)
    assert configure_telemetry(FastAPI()) is False


def test_telemetry_instruments_the_app_when_an_endpoint_is_set(monkeypatch):
    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4317")
    monkeypatch.setenv("OTEL_SERVICE_NAME", "api-test")
    app = FastAPI()
    assert configure_telemetry(app) is True
    assert getattr(app, "_is_instrumented_by_opentelemetry", False)
