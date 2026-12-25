from functools import lru_cache
from typing import Any

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables or .env files."""

    model_config = SettingsConfigDict(
        env_file=("../.env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    supabase_url: str = ""
    supabase_publishable_key: str = ""
    database_url: str = "postgresql+asyncpg://trackit:trackit_dev@localhost:5432/trackit"
    database_url_sync: str = "postgresql+psycopg://trackit:trackit_dev@localhost:5432/trackit"
    default_base_currency: str = "EUR"
    secret_key: str = "change-me-in-production"
    byok_encryption_key: str = "change-me-generate-fernet-key"
    auth_required: bool = False
    beta_invite_required: bool = True
    admin_emails: str = ""
    cors_origins: str = "http://localhost:5173"

    @field_validator(
        "supabase_url",
        "supabase_publishable_key",
        "database_url",
        "database_url_sync",
        "secret_key",
        "byok_encryption_key",
        "admin_emails",
        "cors_origins",
        mode="before",
    )
    @classmethod
    def _strip_whitespace(cls, v: Any) -> Any:
        return v.strip() if isinstance(v, str) else v

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def admin_emails_set(self) -> set[str]:
        return {e.strip().lower() for e in self.admin_emails.split(",") if e.strip()}


@lru_cache
def get_settings() -> Settings:
    """Return a cached Settings instance."""
    return Settings()
