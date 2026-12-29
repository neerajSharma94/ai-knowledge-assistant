from __future__ import annotations

import hashlib
import uuid
from pathlib import PurePath
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import or_, select
from sqlalchemy.orm import undefer

from app.api.deps import MemberCtx, SessionDep, WorkspaceContext
from app.api.schemas import (
    ChunkOut,
    DocumentDetailOut,
    DocumentOut,
    DocumentPatch,
    SearchIn,
    UploadResult,
    UrlIn,
)
from app.core.config import get_settings
from app.db.models import Chunk, Collection, Document, DocumentStatus, SourceType
from app.services.ingestion.extract import KIND_MIME, ExtractionError, detect_kind
from app.services.ingestion.storage import content_hash, delete_upload, read_upload, save_upload
from app.services.queue import enqueue_ingestion
from app.services.rag.engine import _retrieval_payload
from app.services.rag.retrieval import RetrievalFilters, retrieve

router = APIRouter(prefix="/api/workspaces/{workspace_id}", tags=["documents"])


async def _collection(
    session: SessionDep, ctx: WorkspaceContext, collection_id: uuid.UUID
) -> Collection:
    collection = await session.get(Collection, collection_id)
    if collection is None or collection.workspace_id != ctx.id:
        raise HTTPException(404, "Collection not found")
    return collection


async def _document(session: SessionDep, ctx: WorkspaceContext, document_id: uuid.UUID) -> Document:
    doc = await session.get(Document, document_id)
    if doc is None or doc.workspace_id != ctx.id:
        raise HTTPException(404, "Document not found")
    return doc


@router.get("/documents", response_model=list[DocumentOut])
async def list_documents(
    ctx: MemberCtx,
    session: SessionDep,
    collection_id: uuid.UUID | None = None,
    status_filter: Annotated[DocumentStatus | None, Query(alias="status")] = None,
    q: str | None = None,
) -> list[Document]:
    stmt = select(Document).where(Document.workspace_id == ctx.id)
    if collection_id:
        stmt = stmt.where(Document.collection_id == collection_id)
    if status_filter:
        stmt = stmt.where(Document.status == status_filter)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(Document.title.ilike(like), Document.filename.ilike(like)))
    return list(await session.scalars(stmt.order_by(Document.created_at.desc())))


@router.post("/documents", response_model=UploadResult, status_code=status.HTTP_201_CREATED)
async def upload_document(
    ctx: MemberCtx,
    session: SessionDep,
    response: Response,
    file: Annotated[UploadFile, File()],
    collection_id: Annotated[uuid.UUID, Form()],
) -> UploadResult:
    settings = get_settings()
    await _collection(session, ctx, collection_id)
    filename = PurePath(file.filename or "upload").name
    try:
        kind = detect_kind(filename, file.content_type)
    except ExtractionError as exc:
        raise HTTPException(415, str(exc)) from exc
    limit = settings.max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, f"File is larger than {settings.max_upload_mb} MB")
    if not data:
        raise HTTPException(400, "File is empty")

    digest = content_hash(data)
    existing = await session.scalar(
        select(Document).where(Document.workspace_id == ctx.id, Document.content_hash == digest)
    )
    if existing is not None:
        response.status_code = status.HTTP_200_OK
        return UploadResult(document=DocumentOut.model_validate(existing), duplicate=True)

    key = await save_upload(ctx.id, digest, PurePath(filename).suffix, data)
    doc = Document(
        workspace_id=ctx.id,
        collection_id=collection_id,
        uploaded_by=ctx.user.id,
        title=PurePath(filename).stem[:300],
        source_type=SourceType.upload,
        filename=filename,
        mime_type=KIND_MIME[kind],
        storage_key=key,
        content_hash=digest,
        size_bytes=len(data),
    )
    session.add(doc)
    await session.commit()
    await enqueue_ingestion(doc.id)
    return UploadResult(document=DocumentOut.model_validate(doc))


@router.post("/documents/url", response_model=UploadResult, status_code=status.HTTP_201_CREATED)
async def add_url(
    body: UrlIn, ctx: MemberCtx, session: SessionDep, response: Response
) -> UploadResult:
    await _collection(session, ctx, body.collection_id)
    url = str(body.url)
    placeholder = hashlib.sha256(f"url:{url}".encode()).hexdigest()
    existing = await session.scalar(
        select(Document).where(
            Document.workspace_id == ctx.id,
            or_(Document.content_hash == placeholder, Document.source_url == url),
        )
    )
    if existing is not None:
        response.status_code = status.HTTP_200_OK
        return UploadResult(document=DocumentOut.model_validate(existing), duplicate=True)
    doc = Document(
        workspace_id=ctx.id,
        collection_id=body.collection_id,
        uploaded_by=ctx.user.id,
        title=body.title or url,
        source_type=SourceType.url,
        source_url=url,
        mime_type="text/html",
        content_hash=placeholder,
    )
    session.add(doc)
    await session.commit()
    await enqueue_ingestion(doc.id)
    return UploadResult(document=DocumentOut.model_validate(doc))


@router.get("/documents/{document_id}", response_model=DocumentDetailOut)
async def get_document(document_id: uuid.UUID, ctx: MemberCtx, session: SessionDep) -> Document:
    doc = await session.scalar(
        select(Document)
        .options(undefer(Document.content_text))
        .where(Document.id == document_id, Document.workspace_id == ctx.id)
    )
    if doc is None:
        raise HTTPException(404, "Document not found")
    return doc


@router.patch("/documents/{document_id}", response_model=DocumentOut)
async def update_document(
    document_id: uuid.UUID, body: DocumentPatch, ctx: MemberCtx, session: SessionDep
) -> Document:
    doc = await _document(session, ctx, document_id)
    if body.title:
        doc.title = body.title
    if body.collection_id and body.collection_id != doc.collection_id:
        await _collection(session, ctx, body.collection_id)
        doc.collection_id = body.collection_id
        for chunk in await session.scalars(select(Chunk).where(Chunk.document_id == doc.id)):
            chunk.collection_id = body.collection_id
    await session.commit()
    return doc


@router.get("/documents/{document_id}/chunks", response_model=list[ChunkOut])
async def list_chunks(document_id: uuid.UUID, ctx: MemberCtx, session: SessionDep) -> list[Chunk]:
    await _document(session, ctx, document_id)
    return list(
        await session.scalars(
            select(Chunk).where(Chunk.document_id == document_id).order_by(Chunk.ord)
        )
    )


@router.get("/documents/{document_id}/file")
async def download_original(
    document_id: uuid.UUID, ctx: MemberCtx, session: SessionDep
) -> Response:
    doc = await _document(session, ctx, document_id)
    if not doc.storage_key:
        raise HTTPException(404, "This document was added from a URL")
    data = await read_upload(doc.storage_key)
    disposition = f'inline; filename="{(doc.filename or "document").replace(chr(34), "")}"'
    return Response(data, media_type=doc.mime_type, headers={"Content-Disposition": disposition})


@router.post("/documents/{document_id}/retry", response_model=DocumentOut)
async def retry_document(document_id: uuid.UUID, ctx: MemberCtx, session: SessionDep) -> Document:
    doc = await _document(session, ctx, document_id)
    if doc.status != DocumentStatus.failed:
        raise HTTPException(409, "Only failed documents can be retried")
    doc.status, doc.stage, doc.progress, doc.error = DocumentStatus.queued, "queued", 0, None
    await session.commit()
    await enqueue_ingestion(doc.id)
    return doc


@router.post("/documents/{document_id}/reingest", response_model=DocumentOut)
async def reingest_document(
    document_id: uuid.UUID, ctx: MemberCtx, session: SessionDep
) -> Document:
    doc = await _document(session, ctx, document_id)
    if doc.status in (DocumentStatus.queued, DocumentStatus.processing):
        raise HTTPException(409, "Document is already being processed")
    doc.status, doc.stage, doc.progress, doc.error = DocumentStatus.queued, "queued", 0, None
    await session.commit()
    await enqueue_ingestion(doc.id)
    return doc


@router.delete("/documents/{document_id}", status_code=204)
async def delete_document(document_id: uuid.UUID, ctx: MemberCtx, session: SessionDep) -> None:
    doc = await _document(session, ctx, document_id)
    if not ctx.is_owner and doc.uploaded_by != ctx.user.id:
        raise HTTPException(403, "Only owners or the uploader can delete this document")
    key = doc.storage_key
    await session.delete(doc)
    await session.commit()
    if key:
        still_used = await session.scalar(select(Document.id).where(Document.storage_key == key))
        if still_used is None:
            await delete_upload(key)


@router.post("/search")
async def search(body: SearchIn, ctx: MemberCtx, session: SessionDep) -> dict[str, object]:
    """Retrieval only (no LLM): powers the retrieval inspector and the evaluation harness."""
    filters = RetrievalFilters.from_dict(body.filters.as_dict())
    result = await retrieve(
        session, ctx.id, body.query, filters, top_k=body.top_k, mode=body.mode, rerank=body.rerank
    )
    return _retrieval_payload(result)
