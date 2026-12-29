"""Public, read-only access to conversations that were explicitly shared."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, HTTPException
from sqlalchemy import select

from app.api.deps import SessionDep
from app.api.routes.conversations import _messages_with_feedback
from app.api.schemas import ChunkOut, SharedConversationOut
from app.db.models import Chunk, Conversation, Message, Workspace

router = APIRouter(prefix="/api/shared", tags=["shared"])


async def _shared(session: SessionDep, token: str) -> Conversation:
    conv = await session.scalar(select(Conversation).where(Conversation.share_token == token))
    if conv is None:
        raise HTTPException(404, "This link is invalid or sharing was turned off")
    return conv


@router.get("/{token}", response_model=SharedConversationOut)
async def get_shared(token: str, session: SessionDep) -> SharedConversationOut:
    conv = await _shared(session, token)
    workspace = await session.get(Workspace, conv.workspace_id)
    messages = await _messages_with_feedback(session, conv.id, None)
    for m in messages:
        m.pop("feedback", None)
        m.pop("cost_usd", None)
        m.pop("filters", None)
    return SharedConversationOut(
        title=conv.title,
        shared_at=conv.shared_at,
        workspace_name=workspace.name if workspace else "",
        messages=messages,
    )


@router.get("/{token}/chunks/{chunk_id}", response_model=ChunkOut)
async def get_shared_chunk(token: str, chunk_id: uuid.UUID, session: SessionDep) -> Chunk:
    """Only passages actually cited in the shared conversation are readable."""
    conv = await _shared(session, token)
    cited = False
    for citations in await session.scalars(
        select(Message.citations).where(Message.conversation_id == conv.id)
    ):
        if any(c.get("chunk_id") == str(chunk_id) for c in citations or []):
            cited = True
            break
    chunk = await session.get(Chunk, chunk_id) if cited else None
    if chunk is None:
        raise HTTPException(404, "Passage not found")
    return chunk
