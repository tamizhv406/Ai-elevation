"""Private file storage. Files are never served statically; access goes through authorised endpoints.

The LocalStorage backend writes under STORAGE_DIR with random keys. A cloud backend (S3-compatible) can be
added by implementing the same interface; see docs/ARCHITECTURE.md.
"""
from __future__ import annotations

import hashlib
import os
import uuid
from pathlib import Path

from app.core.config import get_settings


class LocalStorage:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def path(self, key: str) -> Path:
        p = (self.root / key).resolve()
        if self.root not in p.parents:
            raise ValueError("Invalid storage key")
        return p

    def new_key(self, prefix: str, ext: str) -> str:
        return f"{prefix}/{uuid.uuid4().hex}.{ext.lstrip('.').lower()}"

    def save_bytes(self, key: str, data: bytes) -> str:
        p = self.path(key)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(p.suffix + ".tmp")
        tmp.write_bytes(data)
        os.replace(tmp, p)
        return hashlib.sha256(data).hexdigest()

    def read_bytes(self, key: str) -> bytes:
        return self.path(key).read_bytes()

    def exists(self, key: str) -> bool:
        try:
            return self.path(key).exists()
        except ValueError:
            return False

    def delete(self, key: str) -> None:
        try:
            self.path(key).unlink(missing_ok=True)
        except ValueError:
            pass


_storage: LocalStorage | None = None


def get_storage() -> LocalStorage:
    global _storage
    if _storage is None:
        _storage = LocalStorage(get_settings().storage_dir / "files")
    return _storage


def reset_storage() -> None:
    global _storage
    _storage = None
