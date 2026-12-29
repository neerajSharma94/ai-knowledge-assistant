from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, HTTPException
from sqlalchemy import func, select
from sse_starlette.sse import EventSourceResponse

from app.api.deps import MemberCtx, SessionDep, WorkspaceContext
from app.api.schemas import (
    AskIn,
    ConversationDetailOut,
    ConversationOut,
    ConversationPatch,
    FeedbackIn,
    FeedbackOut,
    RegenerateIn,
    ShareOut,
)
from app.core.config import get_settings
from app.core.security import new_share_token
from app.db.models import Conversation, Feedback, Message, MessageRole
from app.services.rag.engine import AnswerRequest, run_answer, serialize_message

router = APIRouter(prefix="/api/workspaces/{workspace_id}", tags=["conversations"])


async def _conversation(
    session: SessionDep, ctx: WorkspaceContext, conversation_id: uuid.UUID
) -> Conversation:
    conv = await session.get(Conversation, conversation_id)
    if conv is None or conv.workspace_id != ctx.id or conv.user_id != ctx.user.id:
        raise HTTPException(404, "Conversation not found")
    return conv


def _out(conv: Conversation, count: int = 0) -> ConversationOut:
    out = ConversationOut.model_validate(conv)
    out.message_count = count
    return out


async def _messages_with_feedback(
    session: SessionDep, conversation_id: uuid.UUID, user_id: uuid.UUID | None
) -> list[dict[str, object]]:
    msgs = list(
        await session.scalars(
            select(Message)
            .where(Message.conversation_id == conversation_id)
            .order_by(Message.created_at)
        )
    )
    feedback: dict[uuid.UUID, Feedback] = {}
    if user_id is not None and msgs:
        rows = await session.scalars(
            select(Feedback).where(
                Feedback.user_id == user_id, Feedback.message_id.in_([m.id for m in msgs])
            )
        )
        feedback = {f.message_id: f for f in rows}
    out = []
    for m in msgs:
        data = serialize_message(m)
        fb = feedback.get(m.id)
        data["feedback"] = {"rating": fb.rating, "comment": fb.comment} if fb else None
        out.append(data)
    return out


@router.get("/conversations", response_model=list[ConversationOut])
async def list_conversations(ctx: MemberCtx, session: SessionDep) -> list[ConversationOut]:
    counts = (
        select(Message.conversation_id, func.count().label("n"))
        .where(Message.role == MessageRole.user)
        .group_by(Message.conversation_id)
        .subquery()
    )
    rows = (
        await session.execute(
            select(Conversation, func.coalesce(counts.c.n, 0))
            .outerjoin(counts, counts.c.conversation_id == Conversation.id)
            .where(Conversation.workspace_id == ctx.id, Conversation.user_id == ctx.user.id)
            .order_by(Conversation.updated_at.desc())
            .limit(200)
        )
    ).all()
    return [_out(c, int(n)) for c, n in rows]


@router.post("/conversations", response_model=ConversationOut, status_code=201)
async def create_conversation(ctx: MemberCtx, session: SessionDep) -> ConversationOut:
    conv = Conversation(workspace_id=ctx.id, user_id=ctx.user.id)
    session.add(conv)
    await session.commit()
    return _out(conv)


@router.get("/conversations/{conversation_id}", response_model=ConversationDetailOut)
async def get_conversation(
    conversation_id: uuid.UUID, ctx: MemberCtx, session: SessionDep
) -> ConversationDetailOut:
    conv = await _conversation(session, ctx, conversation_id)
    messages = await _messages_with_feedback(session, conv.id, ctx.user.id)
    base = _out(conv, sum(1 for m in messages if m["role"] == "user"))
    return ConversationDetailOut(**base.model_dump(), messages=messages)


@router.patch("/conversations/{conversation_id}", response_model=ConversationOut)
async def rename_conversation(
    conversation_id: uuid.UUID, body: ConversationPatch, ctx: MemberCtx, session: SessionDep
) -> ConversationOut:
    conv = await _conversation(session, ctx, conversation_id)
    conv.title = body.title.strip()
    await session.commit()
    return _out(conv)


@router.delete("/conversations/{conversation_id}", status_code=204)
async def delete_conversation(
    conversation_id: uuid.UUID, ctx: MemberCtx, session: SessionDep
) -> None:
    conv = await _conversation(session, ctx, conversation_id)
    await session.delete(conv)
    await session.commit()


@router.post("/conversations/{conversation_id}/share", response_model=ShareOut)
async def share_conversation(
    conversation_id: uuid.UUID, ctx: MemberCtx, session: SessionDep
) -> ShareOut:
    conv = await _conversation(session, ctx, conversation_id)
    if not conv.share_token:
        conv.share_token = new_share_token()
        conv.shared_at = datetime.now(UTC)
        await session.commit()
    url = f"{get_settings().public_base_url}/share/{conv.share_token}"
    return ShareOut(share_token=conv.share_token, url=url)


@router.delete("/conversations/{conversation_id}/share", status_code=204)
async def unshare_conversation(
    conversation_id: uuid.UUID, ctx: MemberCtx, session: SessionDep
) -> None:
    conv = await _conversation(session, ctx, conversation_id)
    conv.share_token = None
    conv.shared_at = None
    await session.commit()


@router.post("/conversations/{conversation_id}/messages")
async def ask(
    conversation_id: uuid.UUID, body: AskIn, ctx: MemberCtx, session: SessionDep
) -> EventSourceResponse:
    """Ask a question; the answer streams back as Server-Sent Events."""
    conv = await _conversation(session, ctx, conversation_id)
    request = AnswerRequest(
        workspace_id=ctx.id,
        user_id=ctx.user.id,
        conversation_id=conv.id,
        question=body.content,
        filters=body.filters.as_dict(),
        model=body.model,
    )
    return EventSourceResponse(_encode(run_answer(request)), ping=15)


@router.post("/conversations/{conversation_id}/messages/{message_id}/regenerate")
async def regenerate(
    conversation_id: uuid.UUID,
    message_id: uuid.UUID,
    body: RegenerateIn,
    ctx: MemberCtx,
    session: SessionDep,
) -> EventSourceResponse:
    """Answer the same question again (optionally with a different model) as a new variant."""
    conv = await _conversation(session, ctx, conversation_id)
    message = await session.get(Message, message_id)
    if message is None or message.conversation_id != conv.id:
        raise HTTPException(404, "Message not found")
    user_message_id = message.id if message.role == MessageRole.user else message.reply_to_id
    if user_message_id is None:
        raise HTTPException(400, "Cannot regenerate this message")
    request = AnswerRequest(
        workspace_id=ctx.id,
        user_id=ctx.user.id,
        conversation_id=conv.id,
        question="",
        model=body.model,
        reply_to_id=user_message_id,
    )
    return EventSourceResponse(_encode(run_answer(request)), ping=15)


async def _encode(events: AsyncIterator[dict[str, Any]]) -> AsyncIterator[dict[str, str]]:
    async for event in events:
        yield {"event": event["event"], "data": json.dumps(event["data"], default=str)}


@router.put("/messages/{message_id}/feedback", response_model=FeedbackOut)
async def put_feedback(
    message_id: uuid.UUID, body: FeedbackIn, ctx: MemberCtx, session: SessionDep
) -> FeedbackOut:
    message = await session.get(Message, message_id)
    conv = await session.get(Conversation, message.conversation_id) if message else None
    if (
        message is None
        or conv is None
        or conv.workspace_id != ctx.id
        or message.role != MessageRole.assistant
    ):
        raise HTTPException(404, "Message not found")
    feedback = await session.scalar(
        select(Feedback).where(Feedback.message_id == message_id, Feedback.user_id == ctx.user.id)
    )
    if feedback is None:
        feedback = Feedback(message_id=message_id, user_id=ctx.user.id, rating=body.rating)
        session.add(feedback)
    feedback.rating = body.rating
    feedback.comment = body.comment
    await session.commit()
    return FeedbackOut.model_validate(feedback)


@router.delete("/messages/{message_id}/feedback", status_code=204)
async def delete_feedback(message_id: uuid.UUID, ctx: MemberCtx, session: SessionDep) -> None:
    feedback = await session.scalar(
        select(Feedback).where(Feedback.message_id == message_id, Feedback.user_id == ctx.user.id)
    )
    if feedback is not None:
        await session.delete(feedback)
        await session.commit()
