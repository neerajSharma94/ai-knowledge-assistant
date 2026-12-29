from __future__ import annotations

import uuid

from app.services.embeddings import HashEmbedder
from app.services.rag.retrieval import RetrievalFilters, parse_source, reciprocal_rank_fusion


def test_rrf_prefers_items_ranked_well_in_both_lists() -> None:
    a, b, c, d = (uuid.uuid4() for _ in range(4))
    scores = reciprocal_rank_fusion([[a, b, c], [c, a, d]], k=60)
    ranked = sorted(scores, key=lambda x: scores[x], reverse=True)
    assert ranked[0] == a  # 1st + 2nd beats 3rd + 1st
    assert ranked[1] == c
    assert set(ranked) == {a, b, c, d}
    assert scores[a] == 1 / 61 + 1 / 62


def test_rrf_handles_empty_rankings() -> None:
    item = uuid.uuid4()
    assert reciprocal_rank_fusion([[], [item]]) == {item: 1 / 61}


def test_parse_source_roundtrip() -> None:
    chunk = uuid.uuid4()
    assert parse_source(f"footnote://doc/{uuid.uuid4()}#chunk={chunk}") == chunk
    assert parse_source("https://example.com") is None
    assert parse_source("footnote://doc/x#chunk=not-a-uuid") is None


def test_filters_from_dict() -> None:
    cid = uuid.uuid4()
    f = RetrievalFilters.from_dict(
        {"collection_ids": [str(cid)], "date_from": "2026-01-01T00:00:00"}
    )
    assert f.collection_ids == [cid] and f.date_from is not None
    assert RetrievalFilters.from_dict(None) == RetrievalFilters()


def test_hash_embedder_is_deterministic_and_lexical() -> None:
    e = HashEmbedder(384)
    q = e.embed_query("parental leave weeks")
    near, far = e.embed_documents(["Parental leave is 20 weeks.", "Laptops need encryption."])

    def dot(x: list[float], y: list[float]) -> float:
        return sum(a * b for a, b in zip(x, y, strict=True))

    assert q == e.embed_query("parental leave weeks")
    assert dot(q, near) > dot(q, far)
    assert abs(dot(q, q) - 1.0) < 1e-9
