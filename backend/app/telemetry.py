"""Optional OpenTelemetry tracing.

Switched on only when OTEL_EXPORTER_OTLP_ENDPOINT is set, which Aspire does for local development.
The packages live in the `otel` dependency group, so a deployment that leaves them out still runs.
"""

import logging
import os

from fastapi import FastAPI

logger = logging.getLogger(__name__)


def configure_telemetry(app: FastAPI) -> bool:
    """Instrument the app if an OTLP endpoint is configured. Returns whether tracing is on."""
    if not os.getenv("OTEL_EXPORTER_OTLP_ENDPOINT"):
        return False
    try:
        from opentelemetry import trace
        from opentelemetry.instrumentation.botocore import BotocoreInstrumentor
        from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
        from opentelemetry.sdk.resources import Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor

        if os.getenv("OTEL_EXPORTER_OTLP_PROTOCOL", "grpc") == "grpc":
            from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter
        else:
            from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    except ImportError:
        logger.warning("OTEL_EXPORTER_OTLP_ENDPOINT is set but OpenTelemetry isn't installed")
        return False

    # Resource.create() reads OTEL_SERVICE_NAME and OTEL_RESOURCE_ATTRIBUTES.
    provider = TracerProvider(resource=Resource.create())
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
    trace.set_tracer_provider(provider)
    FastAPIInstrumentor.instrument_app(app, tracer_provider=provider)
    BotocoreInstrumentor().instrument(tracer_provider=provider)
    return True
