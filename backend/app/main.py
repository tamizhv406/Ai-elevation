"""AI Elevation Studio API."""
from __future__ import annotations

import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import (
    admin,
    auth,
    collaboration,
    customers,
    elevations,
    exports,
    interiors,
    jobs,
    materials,
    projects,
    realtime,
    structures,
    uploads,
)
from app.core.config import get_settings
from app.core.errors import install_error_handlers
from app.core.logging import reset_request_id, resolve_request_id, set_request_id, setup_logging
from app.core.observability import setup_observability
from app.core.ratelimit import RateLimitMiddleware

log = logging.getLogger("app.http")


@asynccontextmanager
async def lifespan(_: FastAPI):
    setup_logging()
    s = get_settings()
    stop = None
    if s.run_inline_worker and s.env != "test":
        from app.worker import start_inline_worker

        stop = start_inline_worker()
        log.info("Inline background worker started")
    yield
    if stop:
        stop.set()


def create_app() -> FastAPI:
    setup_logging()
    s = get_settings()
    app = FastAPI(title=s.app_name, version="1.0.0", lifespan=lifespan,
                  description="REST API for AI Elevation Studio. Authenticate with `Authorization: Bearer <token>` "
                              "(mobile/API clients) or the httpOnly session cookie (web, requires `X-Requested-With`).",
                  docs_url=f"{s.api_prefix}/docs", openapi_url=f"{s.api_prefix}/openapi.json", redoc_url=None)
    install_error_handlers(app)
    app.add_middleware(RateLimitMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=s.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["Authorization", "Content-Type", "X-Requested-With", "X-Request-ID"],
        expose_headers=["X-Request-ID"],
    )

    @app.middleware("http")
    async def access_log(request: Request, call_next):
        start = time.perf_counter()
        request_id = resolve_request_id(request.headers.get("x-request-id"))
        request.state.request_id = request_id
        token = set_request_id(request_id)
        try:
            response = await call_next(request)
            duration_ms = round((time.perf_counter() - start) * 1000, 2)
            response.headers["X-Request-ID"] = request_id
            response.headers.setdefault("X-Content-Type-Options", "nosniff")
            response.headers.setdefault("Referrer-Policy", "same-origin")
            response.headers.setdefault("X-Frame-Options", "DENY")
            if request.url.path.startswith(s.api_prefix) and not request.url.path.endswith("/health"):
                log.info(
                    "%s %s %s %.0fms",
                    request.method,
                    request.url.path,
                    response.status_code,
                    duration_ms,
                    extra={
                        "request_id": request_id,
                        "method": request.method,
                        "path": request.url.path,
                        "status": response.status_code,
                        "duration_ms": duration_ms,
                    },
                )
            return response
        finally:
            reset_request_id(token)

    for r in (auth.router, customers.router, projects.router, projects.dash, uploads.router, structures.router, elevations.router,
              interiors.router, collaboration.router, jobs.router, materials.router, exports.router, realtime.router, admin.router, admin.issues):
        app.include_router(r, prefix=s.api_prefix)

    from app.db.session import engine

    setup_observability(app, s, engine=engine)

    @app.get(f"{s.api_prefix}/health", tags=["health"])
    def health():
        from sqlalchemy import text

        from app.db.session import engine

        with engine.connect() as c:
            c.execute(text("SELECT 1"))
        return {"status": "ok"}

    return app


app = create_app()
