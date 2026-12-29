"""Hybrid retrieval: pgvector cosine similarity + Postgres full-text search, fused with RRF,
optionally reranked by a local cross-encoder.

Why hybrid: dense vectors catch paraphrases ("time off" ~ "vacation"), full-text catches exact
identifiers that embeddings blur ("SOC 2", "error 429", policy numbers). Reciprocal rank fusion
combines the two rankings without having to calibrate their incomparable scores.
"""

from __future__ import annotations

import asyncio
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime
from typing import Any, Literal

from sqlalchemy import Select, Text, cast, func, select, text
from sqlalchemy.dialects.postgresql import TSQUERY
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import Chunk, Collection, Document, DocumentStatus
from app.services.embeddings import embed_query, get_reranker

RetrievalMode = Literal["hybrid", "vector", "fts"]


@dataclass(slots=True)
class RetrievalFilters:
    collection_ids: list[uuid.UUID] = field(default_factory=list)
    document_ids: list[uuid.UUID] = field(default_factory=list)
    date_from: datetime | None = None
    date_to: datetime | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any] | None) -> RetrievalFilters:
        if not data:
            return cls()
        return cls(
            collection_ids=[uuid.UUID(str(x)) for x in data.get("collection_ids") or []],
            document_ids=[uuid.UUID(str(x)) for x in data.get("document_ids") or []],
            date_from=datetime.fromisoformat(data["date_from"]) if data.get("date_from") else None,
            date_to=datetime.fromisoformat(data["date_to"]) if data.get("date_to") else None,
        )


@dataclass(slots=True)
class Passage:
    chunk_id: uuid.UUID
    document_id: uuid.UUID
    document_title: str
    collection_name: str
    heading_path: str
    text: str
    ord: int
    page_start: int | None
    char_start: int
    char_end: int
    vector_rank: int | None = None
    vector_similarity: float | None = None
    fts_rank: int | None = None
    fts_score: float | None = None
    rrf_score: float = 0.0
    rerank_score: float | None = None

    @property
    def source(self) -> str:
        """Stable identifier passed to Claude as the search_result `source`."""
        return f"footnote://doc/{self.document_id}#chunk={self.chunk_id}"

    @property
    def title(self) -> str:
        return (
            f"{self.document_title} › {self.heading_path}"
            if self.heading_path
            else (self.document_title)
        )

    def to_public(self, *, snippet_chars: int = 320) -> dict[str, Any]:
        data = asdict(self)
        data["chunk_id"] = str(self.chunk_id)
        data["document_id"] = str(self.document_id)
        data["snippet"] = self.text[:snippet_chars]
        del data["text"]
        return data


@dataclass(slots=True)
class RetrievalResult:
    query: str
    passages: list[Passage]
    confident: bool
    best_similarity: float | None
    best_rerank: float | None
    timings_ms: dict[str, int] = field(default_factory=dict)


def parse_source(source: str) -> uuid.UUID | None:
    """Map a search_result source back to a chunk id."""
    marker = "#chunk="
    if marker not in source:
        return None
    try:
        return uuid.UUID(source.split(marker, 1)[1])
    except ValueError:
        return None


def _apply_filters[*Ts](
    stmt: Select[*Ts], workspace_id: uuid.UUID, filters: RetrievalFilters
) -> Select[*Ts]:
    stmt = stmt.where(Chunk.workspace_id == workspace_id, Document.status == DocumentStatus.ready)
    if filters.collection_ids:
        stmt = stmt.where(Chunk.collection_id.in_(filters.collection_ids))
    if filters.document_ids:
        stmt = stmt.where(Chunk.document_id.in_(filters.document_ids))
    if filters.date_from:
        stmt = stmt.where(Document.created_at >= filters.date_from)
    if filters.date_to:
        stmt = stmt.where(Document.created_at <= filters.date_to)
    return stmt


async def _vector_search(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    query_vec: list[float],
    filters: RetrievalFilters,
    limit: int,
) -> list[tuple[uuid.UUID, float]]:
    # Filtered HNSW scans can return too few rows; pgvector >= 0.8 iterative scans fix that.
    await session.execute(text("SET LOCAL hnsw.ef_search = 100"))
    await session.execute(text("SET LOCAL hnsw.iterative_scan = relaxed_order"))
    distance = Chunk.embedding.cosine_distance(query_vec)
    stmt = select(Chunk.id, (1 - distance).label("similarity")).join(
        Document, Document.id == Chunk.document_id
    )
    stmt = _apply_filters(stmt, workspace_id, filters).order_by(distance).limit(limit)
    rows = (await session.execute(stmt)).all()
    return [(row[0], float(row[1])) for row in rows]


async def _fts_search(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    query: str,
    filters: RetrievalFilters,
    limit: int,
) -> list[tuple[uuid.UUID, float]]:
    # OR the query terms together: natural-language questions rarely contain *all* their words
    # in one passage, and ts_rank_cd still rewards passages matching more (and closer) terms.
    tsquery = cast(
        func.replace(cast(func.plainto_tsquery("english", query), Text), "&", "|"), TSQUERY
    )
    rank = func.ts_rank_cd(Chunk.tsv, tsquery, 32).label("rank")
    stmt = (
        select(Chunk.id, rank)
        .join(Document, Document.id == Chunk.document_id)
        .where(Chunk.tsv.op("@@")(tsquery))
    )
    # Deterministic tie-break so equal ranks don't reorder between runs.
    stmt = (
        _apply_filters(stmt, workspace_id, filters)
        .order_by(rank.desc(), Document.title, Chunk.ord)
        .limit(limit)
    )
    rows = (await session.execute(stmt)).all()
    return [(row[0], float(row[1])) for row in rows]


def reciprocal_rank_fusion(rankings: list[list[uuid.UUID]], k: int = 60) -> dict[uuid.UUID, float]:
    scores: dict[uuid.UUID, float] = {}
    for ranking in rankings:
        for rank, item in enumerate(ranking, start=1):
            scores[item] = scores.get(item, 0.0) + 1.0 / (k + rank)
    return scores


async def _load_passages(
    session: AsyncSession, chunk_ids: list[uuid.UUID]
) -> dict[uuid.UUID, Passage]:
    if not chunk_ids:
        return {}
    stmt = (
        select(Chunk, Document.title, Collection.name)
        .join(Document, Document.id == Chunk.document_id)
        .join(Collection, Collection.id == Chunk.collection_id)
        .where(Chunk.id.in_(chunk_ids))
    )
    out: dict[uuid.UUID, Passage] = {}
    for chunk, title, collection_name in (await session.execute(stmt)).all():
        out[chunk.id] = Passage(
            chunk_id=chunk.id,
            document_id=chunk.document_id,
            document_title=title,
            collection_name=collection_name,
            heading_path=chunk.heading_path,
            text=chunk.text,
            ord=chunk.ord,
            page_start=chunk.page_start,
            char_start=chunk.char_start,
            char_end=chunk.char_end,
        )
    return out


async def retrieve(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    query: str,
    filters: RetrievalFilters | None = None,
    *,
    top_k: int | None = None,
    mode: RetrievalMode = "hybrid",
    rerank: bool | None = None,
) -> RetrievalResult:
    import time

    settings = get_settings()
    filters = filters or RetrievalFilters()
    top_k = top_k or settings.retrieval_top_k
    n = settings.retrieval_candidates
    timings: dict[str, int] = {}

    t0 = time.perf_counter()
    vector_hits: list[tuple[uuid.UUID, float]] = []
    fts_hits: list[tuple[uuid.UUID, float]] = []
    if mode in ("hybrid", "vector"):
        query_vec = await embed_query(query)
        timings["embed"] = int((time.perf_counter() - t0) * 1000)
        vector_hits = await _vector_search(session, workspace_id, query_vec, filters, n)
    t1 = time.perf_counter()
    if mode in ("hybrid", "fts"):
        fts_hits = await _fts_search(session, workspace_id, query, filters, n)
    timings["search"] = int((time.perf_counter() - t1) * 1000)

    fused = reciprocal_rank_fusion(
        [[cid for cid, _ in vector_hits], [cid for cid, _ in fts_hits]], k=settings.rrf_k
    )
    ordered = sorted(fused, key=lambda cid: fused[cid], reverse=True)[:n]
    passages_by_id = await _load_passages(session, ordered)
    for rank, (cid, sim) in enumerate(vector_hits, start=1):
        if cid in passages_by_id:
            passages_by_id[cid].vector_rank, passages_by_id[cid].vector_similarity = rank, sim
    for rank, (cid, score) in enumerate(fts_hits, start=1):
        if cid in passages_by_id:
            passages_by_id[cid].fts_rank, passages_by_id[cid].fts_score = rank, score
    passages = [passages_by_id[cid] for cid in ordered if cid in passages_by_id]
    for p in passages:
        p.rrf_score = fused[p.chunk_id]

    reranker = get_reranker() if (rerank is None or rerank) else None
    best_rerank: float | None = None
    if reranker is not None and passages:
        t2 = time.perf_counter()
        candidates = passages[:20]
        docs = [f"{p.title}\n{p.text}" for p in candidates]
        scores = await asyncio.to_thread(reranker.score, query, docs)
        for p, s in zip(candidates, scores, strict=True):
            p.rerank_score = s
        candidates.sort(key=lambda p: p.rerank_score or 0.0, reverse=True)
        passages = candidates + passages[20:]
        best_rerank = candidates[0].rerank_score
        timings["rerank"] = int((time.perf_counter() - t2) * 1000)

    best_similarity = max((sim for _, sim in vector_hits), default=None)
    if best_rerank is not None:
        confident = best_rerank >= settings.min_rerank_score
    elif best_similarity is not None:
        confident = best_similarity >= settings.vector_gate
    else:
        confident = bool(fts_hits)
    timings["total"] = int((time.perf_counter() - t0) * 1000)
    return RetrievalResult(
        query=query,
        passages=passages[:top_k],
        confident=confident and bool(passages),
        best_similarity=best_similarity,
        best_rerank=best_rerank,
        timings_ms=timings,
    )
