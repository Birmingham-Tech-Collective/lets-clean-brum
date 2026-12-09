import pytest
from fastapi import FastAPI

from app.telemetry import configure_telemetry


def test_telemetry_is_off_without_an_otlp_endpoint(monkeypatch):
    monkeypatch.delenv("OTEL_EXPORTER_OTLP_ENDPOINT", raising=False)
    assert configure_telemetry(FastAPI()) is False


def test_telemetry_instruments_the_app_when_an_endpoint_is_set(monkeypatch):
    pytest.importorskip("opentelemetry.sdk")
    from opentelemetry import trace
    from opentelemetry.instrumentation.botocore import BotocoreInstrumentor
    from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor

    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4317")
    monkeypatch.setenv("OTEL_SERVICE_NAME", "api-test")
    app = FastAPI()
    try:
        assert configure_telemetry(app) is True
        assert getattr(app, "_is_instrumented_by_opentelemetry", False)
    finally:
        # Leave no global instrumentation or exporter behind for later tests.
        FastAPIInstrumentor.uninstrument_app(app)
        BotocoreInstrumentor().uninstrument()
        provider = trace.get_tracer_provider()
        if hasattr(provider, "shutdown"):
            provider.shutdown()
