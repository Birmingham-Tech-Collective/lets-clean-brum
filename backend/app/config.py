"""Settings read from environment variables."""

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    repository_backend: Literal["dynamodb", "memory"] = "dynamodb"
    events_table_name: str = "Events"
    dynamodb_endpoint: str | None = None
    aws_region: str = "eu-west-2"
    auto_create_table: bool = False
    seed_sample_data: bool = False
    cors_allow_origins: str = "http://localhost:5173"
    signups_table_name: str = "Signups"
    reports_table_name: str = "Reports"
    contributions_table_name: str = "Contributions"

    # Where report photos live: "s3" (AWS), "local" (files under PHOTOS_DIR) or "memory" (lost on
    # restart: mock mode and tests).
    photo_storage: Literal["s3", "local", "memory"] = "memory"
    photos_bucket: str | None = None
    photos_dir: str = ".local/photos"
    # A photo's public address is this plus its key (`photos/<report_id>/<photo_id>.jpg`). In AWS
    # that is the CloudFront address, whose `photos/*` behaviour serves the bucket; locally the
    # API serves `GET /photos/...` itself, and "/" or "/api/" (behind the Vite proxy) reaches it.
    photo_base_url: str = "/"

    # "cognito" checks real ID tokens; "dev" accepts fake ones and is for local development only.
    auth_mode: Literal["cognito", "dev"] = "cognito"
    cognito_user_pool_id: str | None = None
    cognito_app_client_id: str | None = None

    # Searching for a place as someone types a location. "none": switched off, the location is just
    # typed. "google": Google Places (needs GOOGLE_PLACES_API_KEY). "mock": a few fixed Birmingham
    # places, for running locally without a key.
    place_search: Literal["none", "google", "mock"] = "none"
    google_places_api_key: str | None = None
    # Aspire points this at a WireMock container locally (see wiremock/ at the repo root).
    google_places_base_url: str = "https://places.googleapis.com"

    notifier: Literal["log", "smtp", "ses"] = "log"
    smtp_host: str | None = None
    smtp_port: int = 1025
    notify_from_email: str = "noreply@lets-clean-brum.local"
    site_url: str = "http://localhost:5173"
    # Guests prove their email by clicking a link before they count. Set
    # REQUIRE_GUEST_CONFIRMATION=false only while SES can't email the public (its sandbox):
    # guests then count at once and are sent nothing.
    require_guest_confirmation: bool = True

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_allow_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
