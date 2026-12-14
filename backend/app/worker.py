"""Background worker process: `python -m app.worker`."""
from __future__ import annotations

import logging
import signal
import threading
import time

from app.core.config import get_settings
from app.core.logging import setup_logging
from app.db.session import SessionLocal
from app.services.jobs import requeue_stale, run_maintenance, run_pending

log = logging.getLogger("app.worker")
_stop = threading.Event()
STALE_CHECK_INTERVAL_SECONDS = 60.0
PURGE_INTERVAL_SECONDS = 3600.0


def loop(
    stop: threading.Event = _stop,
    stale_check_interval: float = STALE_CHECK_INTERVAL_SECONDS,
    purge_interval: float = PURGE_INTERVAL_SECONDS,
) -> None:
    s = get_settings()
    with SessionLocal() as db:
        n = requeue_stale(db)
        if n:
            log.info("Re-queued %d stale job(s)", n)
    last_stale_check = time.monotonic()
    last_purge = last_stale_check
    while not stop.is_set():
        try:
            now = time.monotonic()
            if now - last_stale_check >= stale_check_interval:
                last_stale_check = now
                with SessionLocal() as db:
                    n = requeue_stale(db)
                    if n:
                        log.info("Re-queued %d stale job(s)", n)
            if now - last_purge >= purge_interval:
                last_purge = now
                with SessionLocal() as db:
                    stats = run_maintenance(db)
                    if stats["expired_tokens"] or stats["purged_blobs"]:
                        log.info(
                            "Maintenance purge: %d expired token(s), %d orphaned blob(s)",
                            stats["expired_tokens"],
                            stats["purged_blobs"],
                        )
            with SessionLocal() as db:
                processed = run_pending(db, limit=10)
        except Exception:  # noqa: BLE001
            log.exception("Worker iteration failed")
            processed = 0
        if not processed:
            stop.wait(s.worker_poll_seconds)


def start_inline_worker() -> threading.Event:
    stop = threading.Event()
    threading.Thread(target=loop, args=(stop,), name="inline-worker", daemon=True).start()
    return stop


def main() -> None:
    setup_logging()
    signal.signal(signal.SIGINT, lambda *_: _stop.set())
    signal.signal(signal.SIGTERM, lambda *_: _stop.set())
    log.info("Worker started")
    loop()
    log.info("Worker stopped")


if __name__ == "__main__":
    main()
