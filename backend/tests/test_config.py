from app.core.config import Settings


def test_postgres_urls_use_installed_psycopg_driver() -> None:
    settings = Settings(_env_file=None, database_url="postgresql://user:pass@localhost:5432/db")

    assert settings.database_url == "postgresql+psycopg://user:pass@localhost:5432/db"


def test_sqlite_url_is_unchanged() -> None:
    settings = Settings(_env_file=None, database_url="sqlite:///test.db")

    assert settings.database_url == "sqlite:///test.db"


def test_cors_origins_parses_comma_separated_and_json(monkeypatch) -> None:
    monkeypatch.setenv("CORS_ORIGINS", "https://web-beige-rho-79.vercel.app/, http://localhost:3000 ")
    settings = Settings(_env_file=None)
    assert settings.cors_origins == ["https://web-beige-rho-79.vercel.app", "http://localhost:3000"]

    monkeypatch.setenv("CORS_ORIGINS", '["https://example.com/", "http://127.0.0.1:3000"]')
    settings_json = Settings(_env_file=None)
    assert settings_json.cors_origins == ["https://example.com", "http://127.0.0.1:3000"]
