"""Tools Claude can call during an answer: search, read a section, list documents.

Search tools return ``search_result`` blocks inside the ``tool_result``, so passages found during
multi-step research are citable exactly like the initially retrieved ones.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Chunk, Collection, Document, DocumentStatus
from app.services.rag.retrieval import Passage, RetrievalFilters, retrieve


def _tool(
    name: str, description: str, properties: dict[str, Any], required: list[str]
) -> dict[str, Any]:
    return {
        "name": name,
        "description": description,
        "input_schema": {
            "type": "object",
            "properties": properties,
            "required": required,
            "additionalProperties": False,
        },
        # Stream tool inputs as they are generated; inputs are validated below before running.
        "eager_input_streaming": True,
    }


TOOL_DEFINITIONS: list[dict[str, Any]] = [
    _tool(
        "search_documents",
        "Hybrid (semantic + keyword) search over the workspace's documents. Use focused queries; "
        "call it several times for multi-part or comparative questions. Returns citable passages.",
        {
            "query": {"type": "string", "description": "A focused search query."},
            "collection": {
                "type": "string",
                "description": "Optional collection name to restrict the search to.",
            },
            "document_id": {
                "type": "string",
                "description": "Optional document id (from a result source) to search within.",
            },
        },
        ["query"],
    ),
    _tool(
        "get_document_section",
        "Read consecutive passages of one document, optionally starting at a heading. Use it when "
        "a search result is cut off or you need the surrounding context. Returns citable passages.",
        {
            "document_id": {
                "type": "string",
                "description": "Document id - the part after 'footnote://doc/' in a result source.",
            },
            "heading": {
                "type": "string",
                "description": "Optional heading text to start from (case-insensitive substring).",
            },
            "max_passages": {"type": "integer", "description": "1-8, default 4."},
        },
        ["document_id"],
    ),
    _tool(
        "list_documents",
        "List the documents available in this workspace (title, id, collection, size).",
        {"collection": {"type": "string", "description": "Optional collection name filter."}},
        [],
    ),
]


class SearchInput(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    collection: str | None = None
    document_id: uuid.UUID | None = None


class SectionInput(BaseModel):
    document_id: uuid.UUID
    heading: str | None = None
    max_passages: int = Field(default=4, ge=1, le=8)


class ListInput(BaseModel):
    collection: str | None = None


@dataclass(slots=True)
class ToolOutcome:
    content: list[dict[str, Any]] | str
    summary: str
    passages: list[Passage] = field(default_factory=list)
    is_error: bool = False
    duration_ms: int = 0


def passage_block(p: Passage) -> dict[str, Any]:
    return {
        "type": "search_result",
        "source": p.source,
        "title": p.title,
        "content": [{"type": "text", "text": p.text}],
        "citations": {"enabled": True},
    }


async def _collection_ids(
    session: AsyncSession, workspace_id: uuid.UUID, name: str | None, base: RetrievalFilters
) -> list[uuid.UUID] | None:
    if not name:
        return base.collection_ids
    ids = list(
        await session.scalars(
            select(Collection.id).where(
                Collection.workspace_id == workspace_id, func.lower(Collection.name) == name.lower()
            )
        )
    )
    if base.collection_ids:
        ids = [i for i in ids if i in base.collection_ids]
    return ids or None


async def execute_tool(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    name: str,
    raw_input: dict[str, Any],
    base_filters: RetrievalFilters,
) -> ToolOutcome:
    started = time.perf_counter()
    try:
        outcome = await _dispatch(session, workspace_id, name, raw_input, base_filters)
    except ValidationError as exc:
        outcome = ToolOutcome(
            content=f"INVALID_INPUT: {exc.errors(include_url=False)}",
            summary="Invalid tool input",
            is_error=True,
        )
    outcome.duration_ms = int((time.perf_counter() - started) * 1000)
    return outcome


async def _dispatch(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    name: str,
    raw_input: dict[str, Any],
    base: RetrievalFilters,
) -> ToolOutcome:
    if name == "search_documents":
        args = SearchInput.model_validate(raw_input)
        collections = await _collection_ids(session, workspace_id, args.collection, base)
        if collections is None:
            return ToolOutcome(f"No collection named {args.collection!r}.", "Unknown collection")
        filters = RetrievalFilters(
            collection_ids=collections,
            document_ids=[args.document_id] if args.document_id else base.document_ids,
            date_from=base.date_from,
            date_to=base.date_to,
        )
        result = await retrieve(session, workspace_id, args.query, filters, top_k=5)
        if not result.passages:
            return ToolOutcome("No matching passages found.", "No results")
        docs = len({p.document_id for p in result.passages})
        return ToolOutcome(
            [passage_block(p) for p in result.passages],
            f"{len(result.passages)} passages from {docs} document{'s' if docs != 1 else ''}",
            result.passages,
        )

    if name == "get_document_section":
        sargs = SectionInput.model_validate(raw_input)
        doc = await session.get(Document, sargs.document_id)
        if doc is None or doc.workspace_id != workspace_id:
            return ToolOutcome("Document not found.", "Document not found", is_error=True)
        if base.document_ids and doc.id not in base.document_ids:
            return ToolOutcome("Document is outside the current filter.", "Filtered out")
        chunks = list(
            await session.scalars(
                select(Chunk).where(Chunk.document_id == doc.id).order_by(Chunk.ord)
            )
        )
        start = 0
        if sargs.heading:
            needle = sargs.heading.lower()
            start = next((i for i, c in enumerate(chunks) if needle in c.heading_path.lower()), 0)
        selected = chunks[start : start + sargs.max_passages]
        collection = await session.get(Collection, doc.collection_id)
        passages = [
            Passage(
                chunk_id=c.id,
                document_id=doc.id,
                document_title=doc.title,
                collection_name=collection.name if collection else "",
                heading_path=c.heading_path,
                text=c.text,
                ord=c.ord,
                page_start=c.page_start,
                char_start=c.char_start,
                char_end=c.char_end,
            )
            for c in selected
        ]
        if not passages:
            return ToolOutcome("The document has no indexed passages.", "Empty document")
        return ToolOutcome(
            [passage_block(p) for p in passages],
            f"Read {len(passages)} passages of “{doc.title}”",
            passages,
        )

    if name == "list_documents":
        largs = ListInput.model_validate(raw_input)
        stmt = (
            select(Document, Collection.name)
            .join(Collection, Collection.id == Document.collection_id)
            .where(Document.workspace_id == workspace_id, Document.status == DocumentStatus.ready)
            .order_by(Collection.name, Document.title)
        )
        if largs.collection:
            stmt = stmt.where(func.lower(Collection.name) == largs.collection.lower())
        if base.collection_ids:
            stmt = stmt.where(Document.collection_id.in_(base.collection_ids))
        rows = (await session.execute(stmt)).all()
        if not rows:
            return ToolOutcome("No documents found.", "No documents")
        lines = [
            f"- {doc.title} (collection: {cname}; id: {doc.id}; {doc.chunk_count} passages)"
            for doc, cname in rows
        ]
        return ToolOutcome("\n".join(lines), f"{len(rows)} documents")

    return ToolOutcome(f"Unknown tool {name!r}.", "Unknown tool", is_error=True)
