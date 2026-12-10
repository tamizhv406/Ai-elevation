from __future__ import annotations

import os
import shutil
import tempfile
from pathlib import Path

_TMP = Path(tempfile.mkdtemp(prefix="aes-test-"))
os.environ.update({
    "ENV": "test",
    "DATABASE_URL": f"sqlite:///{(_TMP / 'test.db').as_posix()}",
    "STORAGE_DIR": str(_TMP / "storage"),
    "RUN_INLINE_WORKER": "false",
    "SECRET_KEY": "test-secret-key-0123456789abcdef",
    "RATE_LIMIT_AUTH_PER_MINUTE": "1000",
    "RATE_LIMIT_GENERAL_PER_MINUTE": "100000",
    "STABILITY_API_KEY": "",
})

import pytest  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from alembic import command  # noqa: E402

BACKEND = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="session", autouse=True)
def _db():
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    command.upgrade(cfg, "head")  # exercises the real migrations
    from app.db.session import SessionLocal
    from app.seed import seed_demo, seed_reference

    with SessionLocal() as db:
        seed_reference(db)
        seed_demo(db)
    yield
    from app.db.session import engine

    engine.dispose()
    shutil.rmtree(_TMP, ignore_errors=True)


@pytest.fixture
def client():
    from app.core.ratelimit import limiter
    from app.main import app

    limiter.reset()
    with TestClient(app) as c:
        yield c


@pytest.fixture
def db():
    from app.db.session import SessionLocal

    with SessionLocal() as s:
        yield s


def run_jobs():
    from app.db.session import SessionLocal
    from app.services.jobs import run_pending

    with SessionLocal() as s:
        return run_pending(s)


_counter = {"n": 0}


def unique_email(prefix="user"):
    _counter["n"] += 1
    return f"{prefix}{_counter['n']}_{os.getpid()}@example.com"


def register_designer(client, name="Test Designer"):
    email = unique_email("designer")
    r = client.post("/api/auth/register", json={"email": email, "password": "Passw0rd!x", "full_name": name})
    assert r.status_code == 201, r.text
    r = client.post("/api/auth/login", json={"email": email, "password": "Passw0rd!x"})
    assert r.status_code == 200, r.text
    client.cookies.clear()  # tests use bearer tokens explicitly
    return {"Authorization": f"Bearer {r.json()['access_token']}"}, r.json()


def login(client, email, password="Elevation123"):
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    client.cookies.clear()
    return {"Authorization": f"Bearer {r.json()['access_token']}"}
