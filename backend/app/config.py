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

    # "cognito" checks real ID tokens; "dev" accepts fake ones and is for local development only.
    auth_mode: Literal["cognito", "dev"] = "cognito"
    cognito_user_pool_id: str | None = None
    cognito_app_client_id: str | None = None

    notifier: Literal["log", "smtp", "ses"] = "log"
    smtp_host: str | None = None
    smtp_port: int = 1025
    notify_from_email: str = "noreply@lets-clean-brum.local"
    site_url: str = "http://localhost:5173"

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_allow_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
