"""Background worker process: `python -m app.worker`."""
from __future__ import annotations

import logging
import signal
import threading

from app.core.config import get_settings
from app.core.logging import setup_logging
from app.db.session import SessionLocal
from app.services.jobs import requeue_stale, run_pending

log = logging.getLogger("app.worker")
_stop = threading.Event()


def loop(stop: threading.Event = _stop) -> None:
    s = get_settings()
    with SessionLocal() as db:
        n = requeue_stale(db)
        if n:
            log.info("Re-queued %d stale job(s)", n)
    while not stop.is_set():
        try:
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
