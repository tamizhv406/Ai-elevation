"""Private file storage. Files are never served statically; access goes through authorised endpoints.

The LocalStorage backend writes under STORAGE_DIR with random keys. A cloud backend (S3-compatible) can be
added by implementing the same interface; see docs/ARCHITECTURE.md.
"""
from __future__ import annotations

import hashlib
import os
import time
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

    def list_keys(self) -> list[str]:
        if not self.root.exists():
            return []
        keys: list[str] = []
        for entry in self.root.rglob("*"):
            if entry.is_file():
                keys.append(entry.relative_to(self.root).as_posix())
        return keys

    def prune_empty_dirs(self) -> int:
        if not self.root.exists():
            return 0
        removed = 0
        # Walk bottom-up so nested empty directories collapse in one pass.
        for dirpath, _dirnames, _filenames in os.walk(self.root, topdown=False):
            p = Path(dirpath)
            if p == self.root:
                continue
            try:
                if not any(p.iterdir()):
                    p.rmdir()
                    removed += 1
            except OSError:
                pass
        return removed

    def purge_unreferenced(
        self,
        referenced_keys: set[str],
        *,
        min_age_seconds: float = 300.0,
        now: float | None = None,
    ) -> int:
        ts = time.time() if now is None else now
        deleted = 0
        for key in self.list_keys():
            if key in referenced_keys:
                continue
            try:
                p = self.path(key)
                if min_age_seconds > 0:
                    age = ts - p.stat().st_mtime
                    if age < min_age_seconds:
                        continue
            except (ValueError, OSError):
                continue
            self.delete(key)
            deleted += 1
        if deleted:
            self.prune_empty_dirs()
        return deleted


_storage: LocalStorage | None = None


def get_storage() -> LocalStorage:
    global _storage
    if _storage is None:
        _storage = LocalStorage(get_settings().storage_dir / "files")
    return _storage


def reset_storage() -> None:
    global _storage
    _storage = None
