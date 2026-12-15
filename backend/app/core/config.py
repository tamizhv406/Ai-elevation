"""Environment-based configuration. All secrets come from environment variables / .env."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", env_file_encoding="utf-8", extra="ignore")

    env: Literal["development", "test", "production"] = "development"
    app_name: str = "AI Elevation Studio"
    api_prefix: str = "/api"

    # Database: PostgreSQL in production, SQLite allowed for local development / tests.
    database_url: str = f"sqlite:///{(BACKEND_DIR / 'dev.db').as_posix()}"

    @field_validator("database_url")
    @classmethod
    def use_psycopg_driver(cls, value: str) -> str:
        if value.startswith(("postgres://", "postgresql://")):
            return value.replace("postgres://", "postgresql://", 1).replace(
                "postgresql://", "postgresql+psycopg://", 1
            )
        return value

    # Auth
    secret_key: str = Field(default="dev-insecure-change-me", min_length=16)
    access_token_minutes: int = 15
    refresh_token_days: int = 30
    email_token_hours: int = 48
    require_email_verification: bool = False
    cookie_secure: bool = False
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:3000", "http://127.0.0.1:3000"]

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, str):
            raw = value.strip()
            if not raw:
                return []
            items = json.loads(raw) if raw.startswith("[") else raw.split(",")
        else:
            items = list(value)
        return [str(origin).strip().rstrip("/") for origin in items if str(origin).strip()]

    # Storage
    storage_dir: Path = BACKEND_DIR / "storage"
    max_upload_mb: int = 50
    max_image_mb: int = 20

    # Background worker
    run_inline_worker: bool = True  # dev convenience; run `python -m app.worker` in production
    worker_poll_seconds: float = 1.0

    # Rate limiting (in-memory, per process)
    rate_limit_auth_per_minute: int = 20
    rate_limit_general_per_minute: int = 600

    # Email (SMTP). When unset in development, emails are written to storage/outbox.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str = "AI Elevation Studio <no-reply@example.com>"
    public_web_url: str = "http://localhost:3000"

    # Optional AI image provider for photoreal concept previews
    stability_api_key: str | None = None
    stability_api_url: str = "https://api.stability.ai/v2beta/stable-image/control/structure"

    # Optional facade segmentation backend: "off" (default, Render 512 MB safe), "hf_api", or "local"
    facade_seg_backend: Literal["off", "hf_api", "local"] = "off"
    hf_token: str = ""
    hf_facade_model: str = "Marco333/segformer-b0-facade-cmp"

    # Optional LLM natural-language intent parser for AI Copilot (strict-JSON only, never writes 3D coords)
    llm_copilot_enabled: bool = False
    llm_provider: Literal["gemini", "anthropic"] = "gemini"
    gemini_api_key: str = ""
    anthropic_api_key: str = ""
    llm_model: str = "gemini-2.5-flash"
    llm_timeout_seconds: int = 20
    llm_max_prompt_chars: int = 500
    llm_daily_user_limit: int = 50

    # Optional observability (Sentry & OpenTelemetry)
    sentry_dsn: str | None = None
    sentry_traces_sample_rate: float = 0.1
    otel_exporter_otlp_endpoint: str | None = None
    otel_service_name: str = "ai-elevation-studio"

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    @property
    def expose_dev_tokens(self) -> bool:
        """Return email tokens in API responses only in development without SMTP (for local testing)."""
        return self.env in ("development", "test") and not self.smtp_host

    def validate_for_production(self) -> None:
        if self.env == "production":
            if self.secret_key.startswith("dev-") or len(self.secret_key) < 32:
                raise RuntimeError("SECRET_KEY must be set to a strong value (>=32 chars) in production")
            if self.is_sqlite:
                raise RuntimeError("Use PostgreSQL (DATABASE_URL) in production")


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.validate_for_production()
    s.storage_dir.mkdir(parents=True, exist_ok=True)
    return s
