"""Enqueue background jobs (or run them inline for tests and single-process demos)."""

from __future__ import annotations

import asyncio
import uuid

from arq import create_pool
from arq.connections import ArqRedis, RedisSettings

from app.core.config import get_settings
from app.db.session import get_sessionmaker
from app.services.ingestion.pipeline import ingest_document

_pool: ArqRedis | None = None
_background: set[asyncio.Task[object]] = set()


async def get_pool() -> ArqRedis:
    global _pool
    if _pool is None:
        _pool = await create_pool(RedisSettings.from_dsn(get_settings().redis_url))
    return _pool


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.aclose()
    _pool = None


async def enqueue_ingestion(document_id: uuid.UUID) -> None:
    settings = get_settings()
    if settings.run_ingestion_inline:
        task = asyncio.create_task(ingest_document(get_sessionmaker(), document_id))
        _background.add(task)
        task.add_done_callback(_background.discard)
        return
    pool = await get_pool()
    # A unique job id per attempt-series prevents double-enqueueing the same document.
    await pool.enqueue_job(
        "ingest", str(document_id), _job_id=f"ingest:{document_id}:{uuid.uuid4()}"
    )


async def drain_inline_jobs() -> None:
    """Test helper: wait for inline ingestion tasks to finish."""
    while _background:
        await asyncio.gather(*list(_background), return_exceptions=True)
