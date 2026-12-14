"""Simple per-process sliding-window rate limiter (per client IP).

For multi-instance deployments put a shared limiter (e.g. Redis or the reverse proxy) in front;
see docs/SECURITY.md.
"""
from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from app.core.config import get_settings


class SlidingWindow:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def hit(self, key: str, limit: int, window: float = 60.0) -> bool:
        now = time.monotonic()
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] > window:
                q.popleft()
            if len(q) >= limit:
                return False
            q.append(now)
            return True

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = SlidingWindow()


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        s = get_settings()
        path = request.url.path
        if path == f"{s.api_prefix}/health":
            return await call_next(request)
        ip = client_ip(request)
        sensitive = path.startswith(f"{s.api_prefix}/auth/") and request.method == "POST" and not path.endswith("/refresh")
        ok = limiter.hit(f"g:{ip}", s.rate_limit_general_per_minute)
        if ok and sensitive:
            ok = limiter.hit(f"a:{ip}", s.rate_limit_auth_per_minute)
        if not ok:
            return JSONResponse(
                status_code=429,
                content={"error": {"code": "rate_limited", "message": "Too many requests, slow down", "details": {}}},
                headers={"Retry-After": "60"},
            )
        return await call_next(request)
