"""The ingestion pipeline: extract -> chunk -> embed -> index, with progress reporting.

Runs inside the arq worker (or inline in tests). Each stage commits its progress in a short
transaction so the UI can poll per-document status while a large file is processing.
"""

from __future__ import annotations

import time
import uuid
from datetime import UTC, datetime
from pathlib import PurePath

import structlog
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import get_settings
from app.db.models import Chunk, Document, DocumentStatus, SourceType
from app.services.embeddings import embed_documents
from app.services.ingestion.chunking import chunk_document, embedding_text
from app.services.ingestion.extract import ExtractionError, detect_kind, extract
from app.services.ingestion.fetch import fetch_url
from app.services.ingestion.storage import content_hash, read_upload

log = structlog.get_logger(__name__)
EMBED_BATCH = 32


class PermanentIngestionError(Exception):
    """Errors that retrying will not fix (bad file, duplicate content, ...)."""


async def _update(
    sessionmaker: async_sessionmaker[AsyncSession], document_id: uuid.UUID, **fields: object
) -> None:
    async with sessionmaker() as session:
        doc = await session.get(Document, document_id)
        if doc is None:
            return
        for key, value in fields.items():
            setattr(doc, key, value)
        await session.commit()


def _title_is_placeholder(doc: Document) -> bool:
    if doc.source_type == SourceType.url:
        return doc.title == doc.source_url
    return bool(doc.filename) and doc.title in (doc.filename, PurePath(doc.filename or "").stem)


async def ingest_document(
    sessionmaker: async_sessionmaker[AsyncSession],
    document_id: uuid.UUID,
    *,
    final_attempt: bool = True,
) -> DocumentStatus:
    """Process one document. Raises on transient failure when a retry is still possible."""
    settings = get_settings()
    started = time.perf_counter()

    async with sessionmaker() as session:
        doc = await session.get(Document, document_id)
        if doc is None:
            log.warning("ingest.missing", document_id=str(document_id))
            return DocumentStatus.failed
        doc.status = DocumentStatus.processing
        doc.stage = "extracting"
        doc.progress = 5
        doc.attempts += 1
        doc.error = None
        await session.commit()
        source_type, storage_key, source_url = doc.source_type, doc.storage_key, doc.source_url
        filename, mime_type, workspace_id = doc.filename, doc.mime_type, doc.workspace_id
        collection_id, placeholder = doc.collection_id, _title_is_placeholder(doc)

    try:
        # 1. Load bytes ------------------------------------------------------------------
        if source_type == SourceType.url:
            assert source_url is not None
            fetched = await fetch_url(source_url, allow_private=settings.allow_private_urls)
            data, kind, mime_type = fetched.data, fetched.kind, fetched.mime_type
            digest = content_hash(data)
            async with sessionmaker() as session:
                clash = await session.scalar(
                    select(Document.id).where(
                        Document.workspace_id == workspace_id,
                        Document.content_hash == digest,
                        Document.id != document_id,
                    )
                )
                if clash is not None:
                    raise PermanentIngestionError(
                        "This page's content is identical to a document already in the workspace."
                    )
                doc = await session.get(Document, document_id)
                assert doc is not None
                doc.content_hash, doc.mime_type, doc.size_bytes = digest, mime_type, len(data)
                await session.commit()
        else:
            assert storage_key is not None
            data = await read_upload(storage_key)
            kind = detect_kind(filename, mime_type)

        # 2. Extract ---------------------------------------------------------------------
        fallback_title = PurePath(filename).stem if filename else (source_url or "Untitled")
        extracted = extract(data, kind=kind, fallback_title=fallback_title)
        await _update(sessionmaker, document_id, stage="chunking", progress=25)

        # 3. Chunk -----------------------------------------------------------------------
        drafts = chunk_document(
            extracted,
            target_tokens=settings.chunk_target_tokens,
            overlap_tokens=settings.chunk_overlap_tokens,
        )
        if not drafts:
            raise PermanentIngestionError("Document produced no indexable text.")
        await _update(sessionmaker, document_id, stage="embedding", progress=35)

        # 4. Embed (batched, with progress) ---------------------------------------------
        vectors: list[list[float]] = []
        texts = [embedding_text(extracted.title, d) for d in drafts]
        for i in range(0, len(texts), EMBED_BATCH):
            vectors.extend(await embed_documents(texts[i : i + EMBED_BATCH]))
            done = min(len(texts), i + EMBED_BATCH)
            await _update(sessionmaker, document_id, progress=35 + int(55 * done / len(texts)))

        # 5. Index (replace chunks atomically - this is also the re-ingest path) ---------
        async with sessionmaker() as session:
            await session.execute(delete(Chunk).where(Chunk.document_id == document_id))
            session.add_all(
                Chunk(
                    document_id=document_id,
                    workspace_id=workspace_id,
                    collection_id=collection_id,
                    ord=d.ord,
                    text=d.text,
                    heading_path=d.heading_path,
                    page_start=d.page_start,
                    page_end=d.page_end,
                    char_start=d.char_start,
                    char_end=d.char_end,
                    token_count=d.token_count,
                    embedding=vec,
                )
                for d, vec in zip(drafts, vectors, strict=True)
            )
            doc = await session.get(Document, document_id)
            assert doc is not None
            doc.content_text = extracted.text
            doc.chunk_count = len(drafts)
            doc.token_count = sum(d.token_count for d in drafts)
            doc.page_count = extracted.page_count
            if placeholder and extracted.title:
                doc.title = extracted.title[:300]
            doc.status = DocumentStatus.ready
            doc.stage = "ready"
            doc.progress = 100
            doc.processed_at = datetime.now(UTC)
            await session.commit()

        log.info(
            "ingest.done",
            document_id=str(document_id),
            chunks=len(drafts),
            ms=int((time.perf_counter() - started) * 1000),
        )
        return DocumentStatus.ready

    except (ExtractionError, PermanentIngestionError, IntegrityError) as exc:
        message = str(exc) if not isinstance(exc, IntegrityError) else "Duplicate content."
        log.info("ingest.failed", document_id=str(document_id), error=message)
        await _update(
            sessionmaker, document_id, status=DocumentStatus.failed, stage="failed", error=message
        )
        return DocumentStatus.failed
    except Exception as exc:
        message = f"{type(exc).__name__}: {exc}"[:2000]
        log.exception("ingest.error", document_id=str(document_id))
        if final_attempt:
            await _update(
                sessionmaker,
                document_id,
                status=DocumentStatus.failed,
                stage="failed",
                error=f"Failed after retries - {message}",
            )
            return DocumentStatus.failed
        await _update(
            sessionmaker,
            document_id,
            status=DocumentStatus.queued,
            stage="retrying",
            progress=0,
            error=f"Retrying - {message}",
        )
        raise
