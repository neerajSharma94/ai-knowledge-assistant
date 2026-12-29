"""Content-addressed local file storage (a Docker volume shared by the API and the worker)."""

from __future__ import annotations

import contextlib
import hashlib
import uuid
from pathlib import Path

import anyio

from app.core.config import get_settings


def content_hash(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _root() -> Path:
    return Path(get_settings().upload_dir)


async def save_upload(workspace_id: uuid.UUID, digest: str, suffix: str, data: bytes) -> str:
    key = f"{workspace_id}/{digest}{suffix.lower()}"
    target = _root() / key
    await anyio.Path(target.parent).mkdir(parents=True, exist_ok=True)
    await anyio.Path(target).write_bytes(data)
    return key


async def read_upload(key: str) -> bytes:
    target = (_root() / key).resolve()
    if not target.is_relative_to(_root().resolve()):
        raise ValueError("storage key escapes upload directory")
    return await anyio.Path(target).read_bytes()


async def delete_upload(key: str) -> None:
    target = _root() / key
    with contextlib.suppress(FileNotFoundError):
        await anyio.Path(target).unlink()
