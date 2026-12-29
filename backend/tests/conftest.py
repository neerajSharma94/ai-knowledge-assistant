"""Shared test configuration.

Unit tests need nothing external. Integration tests use a real Postgres + pgvector (the compose
`db` service locally, a service container in CI) and the deterministic mock LLM, so no test ever
needs an Anthropic API key or a model download.
"""

from __future__ import annotations

import os
import tempfile

_TEST_DB = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+asyncpg://footnote:footnote@localhost:5437/footnote_test"
)
os.environ.update(
    {
        "DATABASE_URL": _TEST_DB,
        "ENVIRONMENT": "test",
        "EMBEDDING_BACKEND": "hash",
        "RERANK_ENABLED": "false",
        "LLM_MODE": "mock",
        "ANTHROPIC_API_KEY": "",
        "RUN_INGESTION_INLINE": "true",
        "MOCK_STREAM_DELAY_MS": "0",
        "UPLOAD_DIR": tempfile.mkdtemp(prefix="footnote-test-"),
        "LOG_LEVEL": "WARNING",
        # The hash embedder's similarity scale differs from bge; calibrate the gate for it.
        "MIN_VECTOR_SIMILARITY": "0.12",
    }
)
