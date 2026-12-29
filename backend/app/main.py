from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import auth, conversations, documents, meta, shared, usage, workspaces
from app.core.config import get_settings
from app.core.logging import configure_logging
from app.db.session import dispose_engine
from app.services.queue import close_pool


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    configure_logging(settings.log_level)
    warmup: asyncio.Task[None] | None = None
    if settings.embedding_backend == "fastembed" and settings.environment != "test":
        # Load the ONNX models in the background so the first question isn't slow; the API
        # is healthy (and can serve everything else) while they load.
        warmup = asyncio.create_task(asyncio.to_thread(_warm_models))
    yield
    if warmup is not None and not warmup.done():
        warmup.cancel()
    await close_pool()
    await dispose_engine()


def _warm_models() -> None:
    from app.services.embeddings import get_embedder, get_reranker

    get_embedder().embed_query("warm up")
    reranker = get_reranker()
    if reranker is not None:
        reranker.score("warm up", ["warm up"])


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=f"{settings.app_name} API",
        version="0.1.0",
        description="Grounded, cited answers over your team's documents.",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    for module in (meta, auth, workspaces, documents, conversations, shared, usage):
        app.include_router(module.router)
    return app


app = create_app()
