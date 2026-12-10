from app.core.config import Settings


def test_postgres_urls_use_installed_psycopg_driver() -> None:
    settings = Settings(_env_file=None, database_url="postgresql://user:pass@localhost:5432/db")

    assert settings.database_url == "postgresql+psycopg://user:pass@localhost:5432/db"


def test_sqlite_url_is_unchanged() -> None:
    settings = Settings(_env_file=None, database_url="sqlite:///test.db")

    assert settings.database_url == "sqlite:///test.db"
