"""arq worker: background document ingestion with retries and exponential backoff.

Run with ``arq app.worker.WorkerSettings``.
"""

from __future__ import annotations

import uuid
from typing import Any, ClassVar

from arq import Retry
from arq.connections import RedisSettings

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.db.session import dispose_engine, get_sessionmaker
from app.services.embeddings import get_embedder, get_reranker
from app.services.ingestion.pipeline import ingest_document


async def ingest(ctx: dict[str, Any], document_id: str) -> str:
    settings = get_settings()
    attempt: int = ctx.get("job_try", 1)
    final = attempt >= settings.ingest_max_tries
    try:
        status = await ingest_document(
            get_sessionmaker(), uuid.UUID(document_id), final_attempt=final
        )
    except Exception as exc:
        # Transient failure: arq re-queues the job with exponential backoff (2s, 8s, ...).
        raise Retry(defer=2 * 4 ** (attempt - 1)) from exc
    return status.value


async def startup(ctx: dict[str, Any]) -> None:
    configure_logging(get_settings().log_level)
    # Warm the models once per worker process so the first document isn't slow.
    get_embedder()
    get_reranker()


async def shutdown(ctx: dict[str, Any]) -> None:
    await dispose_engine()


class WorkerSettings:
    functions: ClassVar[list[Any]] = [ingest]
    on_startup = startup
    on_shutdown = shutdown
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
    max_tries = get_settings().ingest_max_tries
    max_jobs = 4
    job_timeout = 600
