"""Application settings, loaded from environment variables (and an optional .env file)."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "Footnote"
    environment: Literal["development", "test", "production"] = "development"
    log_level: str = "INFO"

    # Infrastructure
    database_url: str = "postgresql+asyncpg://footnote:footnote@localhost:5437/footnote"
    redis_url: str = "redis://localhost:6383/0"
    upload_dir: str = "./data/uploads"
    max_upload_mb: int = 25
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:3500"])
    public_base_url: str = "http://localhost:3500"

    # Auth
    jwt_secret: SecretStr = SecretStr("dev-only-change-me-dev-only-change-me")
    jwt_algorithm: str = "HS256"
    access_token_ttl_minutes: int = 15
    refresh_token_ttl_days: int = 14
    cookie_secure: bool = False

    # Embeddings / retrieval
    embedding_backend: Literal["fastembed", "hash"] = "fastembed"
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    embedding_dim: int = 384
    embedding_cache_dir: str | None = None
    rerank_enabled: bool = True
    rerank_model: str = "Xenova/ms-marco-MiniLM-L-6-v2"
    chunk_target_tokens: int = 220
    chunk_overlap_tokens: int = 40
    retrieval_candidates: int = 30
    retrieval_top_k: int = 8
    rrf_k: int = 60
    # Grounding gate: below these, we answer "not in the documents" without calling the LLM.
    # The rerank score is used when the cross-encoder runs; otherwise the best cosine similarity.
    # Unset means a default that suits the embedding backend (dense bge vs. feature hashing).
    min_vector_similarity: float | None = None
    min_rerank_score: float = -4.0

    # LLM
    anthropic_api_key: SecretStr | None = None
    llm_mode: Literal["auto", "anthropic", "mock"] = "auto"
    answer_model: str = "claude-sonnet-5-6"
    fast_model: str = "claude-haiku-5-5"
    answer_effort: Literal["low", "medium", "high", "xhigh", "max"] = "low"
    answer_max_tokens: int = 16000
    # Server-side refusal fallback: "default" routes by refusal category; "off" disables it.
    llm_fallbacks: Literal["default", "off"] = "default"
    max_tool_iterations: int = 4
    allowed_answer_models: list[str] = Field(
        default_factory=lambda: [
            "claude-sonnet-5-6",
            "claude-opus-5-6",
            "claude-haiku-5-5",
        ]
    )

    # Worker
    ingest_max_tries: int = 3
    run_ingestion_inline: bool = False  # tests / single-process demos
    allow_private_urls: bool = False
    mock_stream_delay_ms: int = 12

    @property
    def vector_gate(self) -> float:
        if self.min_vector_similarity is not None:
            return self.min_vector_similarity
        return 0.55 if self.embedding_backend == "fastembed" else 0.12

    @property
    def use_mock_llm(self) -> bool:
        if self.llm_mode == "mock":
            return True
        if self.llm_mode == "anthropic":
            return False
        return self.anthropic_api_key is None or not self.anthropic_api_key.get_secret_value()


@lru_cache
def get_settings() -> Settings:
    return Settings()
