"""Local embeddings and reranking (no second API key needed).

* ``fastembed`` runs ONNX models on CPU: ``BAAI/bge-small-en-v1.5`` (384-d) for embeddings and a
  MiniLM cross-encoder for reranking. Models are downloaded once and cached.
* ``hash`` is a deterministic feature-hashing embedder used in unit tests, so the test suite needs
  neither model downloads nor network access. It still captures lexical similarity.
"""

from __future__ import annotations

import asyncio
import hashlib
import itertools
import math
import re
import threading
from collections.abc import Sequence
from functools import lru_cache
from typing import Any, Protocol

from app.core.config import get_settings


class Embedder(Protocol):
    dim: int

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]: ...

    def embed_query(self, text: str) -> list[float]: ...


class Reranker(Protocol):
    def score(self, query: str, documents: Sequence[str]) -> list[float]: ...


_TOKEN = re.compile(r"[a-z0-9]+")
_STOP = frozenset(
    """
    a an the of to in on for and or is are was were be by with as at from this that it its
    do does did how what when where which who why can i we you our your my me
    """.split()
)


def _normalize(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / norm for v in vec]


class HashEmbedder:
    """Feature hashing over unigrams + bigrams with crude stemming. Deterministic and fast."""

    def __init__(self, dim: int = 384) -> None:
        self.dim = dim

    def _features(self, text: str) -> list[str]:
        words = [w[:6] for w in _TOKEN.findall(text.lower()) if w not in _STOP]
        return words + [f"{a}_{b}" for a, b in itertools.pairwise(words)]

    def _embed(self, text: str) -> list[float]:
        vec = [0.0] * self.dim
        for feature in self._features(text):
            digest = hashlib.blake2b(feature.encode(), digest_size=8).digest()
            index = int.from_bytes(digest[:4], "little") % self.dim
            sign = 1.0 if digest[4] & 1 else -1.0
            vec[index] += sign * (0.5 if "_" in feature else 1.0)
        return _normalize(vec)

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        return [self._embed(t) for t in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._embed(text)


class FastEmbedEmbedder:
    def __init__(self, model_name: str, cache_dir: str | None, dim: int) -> None:
        from fastembed import TextEmbedding

        self.dim = dim
        self._model: Any = TextEmbedding(model_name=model_name, cache_dir=cache_dir)
        self._lock = threading.Lock()  # ONNX sessions are thread-safe, but batching is cheaper

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        with self._lock:
            return [v.tolist() for v in self._model.passage_embed(list(texts), batch_size=32)]

    def embed_query(self, text: str) -> list[float]:
        with self._lock:
            return next(iter(self._model.query_embed([text]))).tolist()  # type: ignore[no-any-return]


class FastEmbedReranker:
    def __init__(self, model_name: str, cache_dir: str | None) -> None:
        from fastembed.rerank.cross_encoder import TextCrossEncoder

        self._model: Any = TextCrossEncoder(model_name=model_name, cache_dir=cache_dir)
        self._lock = threading.Lock()

    def score(self, query: str, documents: Sequence[str]) -> list[float]:
        with self._lock:
            return [float(s) for s in self._model.rerank(query, list(documents), batch_size=16)]


@lru_cache
def get_embedder() -> Embedder:
    settings = get_settings()
    if settings.embedding_backend == "hash":
        return HashEmbedder(settings.embedding_dim)
    return FastEmbedEmbedder(
        settings.embedding_model, settings.embedding_cache_dir, settings.embedding_dim
    )


@lru_cache
def get_reranker() -> Reranker | None:
    settings = get_settings()
    if not settings.rerank_enabled or settings.embedding_backend == "hash":
        return None
    return FastEmbedReranker(settings.rerank_model, settings.embedding_cache_dir)


async def embed_query(text: str) -> list[float]:
    return await asyncio.to_thread(get_embedder().embed_query, text)


async def embed_documents(texts: Sequence[str]) -> list[list[float]]:
    return await asyncio.to_thread(get_embedder().embed_documents, texts)
