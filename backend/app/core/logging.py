from __future__ import annotations

import json
import logging
import re
import sys
import uuid
from contextvars import ContextVar, Token
from datetime import datetime, timezone
from typing import Any

_REQUEST_ID_VAR: ContextVar[str | None] = ContextVar("request_id", default=None)
_VALID_REQUEST_ID = re.compile(r"^[A-Za-z0-9._:/-]{1,128}$")


def get_request_id() -> str | None:
    return _REQUEST_ID_VAR.get()


def set_request_id(request_id: str | None) -> Token[str | None]:
    return _REQUEST_ID_VAR.set(request_id)


def reset_request_id(token: Token[str | None]) -> None:
    _REQUEST_ID_VAR.reset(token)


def resolve_request_id(header_value: str | None) -> str:
    if header_value:
        candidate = header_value.strip()
        if _VALID_REQUEST_ID.match(candidate):
            return candidate
    return uuid.uuid4().hex


class RequestIdFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        if getattr(record, "request_id", None) is None:
            record.request_id = get_request_id()
        return True


class JsonLogFormatter(logging.Formatter):
    """Formats log records as single-line structured JSON objects."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.fromtimestamp(record.created, tz=timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        request_id = getattr(record, "request_id", None) or get_request_id()
        payload["request_id"] = request_id
        for field in ("method", "path", "status", "duration_ms", "user_id"):
            val = getattr(record, field, None)
            if val is not None:
                payload[field] = val
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        if record.stack_info:
            payload["stack"] = self.formatStack(record.stack_info)
        return json.dumps(payload, default=str, ensure_ascii=False)


def setup_logging(level: str = "INFO") -> None:
    root = logging.getLogger()
    existing = next((h for h in root.handlers if getattr(h, "_aes", False)), None)
    if existing is not None:
        existing.setFormatter(JsonLogFormatter())
        if not any(isinstance(f, RequestIdFilter) for f in existing.filters):
            existing.addFilter(RequestIdFilter())
        root.setLevel(level)
        return
    h = logging.StreamHandler(sys.stdout)
    h._aes = True  # type: ignore[attr-defined]
    h.addFilter(RequestIdFilter())
    h.setFormatter(JsonLogFormatter())
    root.addHandler(h)
    root.setLevel(level)
