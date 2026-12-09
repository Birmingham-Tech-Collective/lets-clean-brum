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

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_allow_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
