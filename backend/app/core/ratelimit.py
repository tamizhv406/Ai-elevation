"""Simple per-process sliding-window rate limiter (per client IP).

For multi-instance deployments put a shared limiter (e.g. Redis or the reverse proxy) in front;
see docs/SECURITY.md.
"""
from __future__ import annotations

import threading
import time
from collections import OrderedDict, deque

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from app.core.config import get_settings


class SlidingWindow:
    """Thread-safe sliding-window rate limiter with TTL cleanup and bounded LRU key eviction."""

    def __init__(self, max_keys: int = 10_000, cleanup_interval: float = 60.0) -> None:
        self._max_keys = max(1, max_keys)
        self._cleanup_interval = max(0.0, cleanup_interval)
        self._hits: OrderedDict[str, deque[float]] = OrderedDict()
        self._expiry: dict[str, float] = {}
        self._last_cleanup = time.monotonic()
        self._lock = threading.Lock()

    def _evict_expired_locked(self, now: float) -> int:
        expired = [k for k, exp in self._expiry.items() if exp <= now]
        for k in expired:
            self._hits.pop(k, None)
            self._expiry.pop(k, None)
        self._last_cleanup = now
        return len(expired)

    def evict_expired(self, now: float | None = None) -> int:
        ts = time.monotonic() if now is None else now
        with self._lock:
            return self._evict_expired_locked(ts)

    def __len__(self) -> int:
        with self._lock:
            return len(self._hits)

    def hit(self, key: str, limit: int, window: float = 60.0) -> bool:
        now = time.monotonic()
        with self._lock:
            if now - self._last_cleanup >= self._cleanup_interval:
                self._evict_expired_locked(now)
            q = self._hits.get(key)
            if q is None:
                if len(self._hits) >= self._max_keys:
                    self._evict_expired_locked(now)
                while len(self._hits) >= self._max_keys:
                    old_key, _ = self._hits.popitem(last=False)
                    self._expiry.pop(old_key, None)
                q = deque()
                self._hits[key] = q
            else:
                self._hits.move_to_end(key)
            while q and now - q[0] > window:
                q.popleft()
            if len(q) >= limit:
                if not q:
                    self._hits.pop(key, None)
                    self._expiry.pop(key, None)
                else:
                    self._expiry[key] = q[-1] + window
                return False
            q.append(now)
            self._expiry[key] = now + window
            return True

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()
            self._expiry.clear()
            self._last_cleanup = time.monotonic()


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
