from __future__ import annotations

from fastapi import APIRouter
from sqlalchemy import text

from app.api.deps import SessionDep
from app.core.config import get_settings

router = APIRouter(prefix="/api", tags=["meta"])


@router.get("/health")
async def health(session: SessionDep) -> dict[str, str]:
    await session.execute(text("SELECT 1"))
    return {"status": "ok"}


@router.get("/meta")
async def meta() -> dict[str, object]:
    settings = get_settings()
    return {
        "app_name": settings.app_name,
        "demo_mode": settings.use_mock_llm,
        "answer_model": settings.answer_model,
        "fast_model": settings.fast_model,
        "models": settings.allowed_answer_models,
        "embedding_model": settings.embedding_model,
        "rerank_enabled": settings.rerank_enabled and settings.embedding_backend != "hash",
        "max_upload_mb": settings.max_upload_mb,
    }
