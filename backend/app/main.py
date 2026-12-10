"""FastAPI application factory."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.body_limit import BodyLimitMiddleware
from app.api.container import Container, build_container
from app.api.errors import register_error_handlers
from app.api.routes import router
from app.application.report_use_cases import MAX_PHOTO_BYTES, MAX_PHOTO_REQUEST_BYTES
from app.config import Settings, get_settings
from app.telemetry import configure_telemetry

MAX_JSON_BODY_BYTES = 256 * 1024
"""Every other request is a small JSON document."""


def create_app(settings: Settings | None = None, container: Container | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(title="Let's Clean Brum API", version="0.1.0")
    # Before the container is built, so start-up DynamoDB calls are traced too.
    configure_telemetry(app)
    app.state.container = container or build_container(settings)
    # Added before CORS so the CORS headers end up on its 413s too.
    app.add_middleware(
        BodyLimitMiddleware,
        default_limit=MAX_JSON_BODY_BYTES,
        path_limits={"/photos": MAX_PHOTO_REQUEST_BYTES},
        detail={"/photos": f"Pictures can be at most {MAX_PHOTO_BYTES // (1024 * 1024)} MB"},
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_error_handlers(app)
    app.include_router(router)
    return app


app = create_app()
