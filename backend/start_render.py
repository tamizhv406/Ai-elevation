"""Idempotent Render startup entrypoint: storage setup, Alembic migrations, optional demo seeding, and Uvicorn."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

_TRUTHY = {"1", "true", "yes", "on"}


def _is_truthy(value: str | None) -> bool:
    return (value or "").strip().lower() in _TRUTHY


def ensure_storage_dir() -> Path:
    """Create the configured STORAGE_DIR (and SQLite parent dir if needed) before boot."""
    from app.core.config import get_settings

    raw = os.environ.get("STORAGE_DIR")
    storage_dir = Path(raw) if raw else get_settings().storage_dir
    storage_dir.mkdir(parents=True, exist_ok=True)
    return storage_dir


def run_migrations() -> None:
    """Apply all pending Alembic migrations."""
    print("[start_render] Running database migrations (alembic upgrade head)...", flush=True)
    subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=BACKEND_DIR,
        check=True,
    )


def run_seed() -> None:
    """Seed reference data and (when AUTO_SEED_DEMO=true) demo accounts idempotently."""
    auto_demo = _is_truthy(os.environ.get("AUTO_SEED_DEMO"))
    cmd = [sys.executable, "-m", "app.seed"]
    if auto_demo:
        cmd.append("--demo")
    print(f"[start_render] Seeding database (demo={auto_demo})...", flush=True)
    subprocess.run(cmd, cwd=BACKEND_DIR, check=True)


def bootstrap() -> None:
    """Prepare filesystem, database schema, and seed data before starting the HTTP server."""
    storage_dir = ensure_storage_dir()
    print(f"[start_render] Storage directory ready: {storage_dir}", flush=True)
    run_migrations()
    run_seed()


def main() -> None:
    bootstrap()
    host = os.environ.get("HOST", "0.0.0.0")
    port = os.environ.get("PORT", "8000")
    cmd = [
        sys.executable,
        "-m",
        "uvicorn",
        "app.main:app",
        "--host",
        host,
        "--port",
        str(port),
        "--proxy-headers",
    ]
    print(f"[start_render] Launching Uvicorn on {host}:{port}...", flush=True)
    if os.name == "nt":
        raise SystemExit(subprocess.run(cmd, cwd=BACKEND_DIR).returncode)
    os.chdir(BACKEND_DIR)
    os.execv(sys.executable, cmd)


if __name__ == "__main__":
    main()
