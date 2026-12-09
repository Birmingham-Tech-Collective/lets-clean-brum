"""FastAPI application factory."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.container import Container, build_container
from app.api.errors import register_error_handlers
from app.api.routes import router
from app.config import Settings, get_settings
from app.telemetry import configure_telemetry


def create_app(settings: Settings | None = None, container: Container | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(title="Let's Clean Brum API", version="0.1.0")
    # Before the container is built, so start-up DynamoDB calls are traced too.
    configure_telemetry(app)
    app.state.container = container or build_container(settings)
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
