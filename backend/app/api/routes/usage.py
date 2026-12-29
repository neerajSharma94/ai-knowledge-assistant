"""Owner-only cost and usage analytics, computed from per-call usage events."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, Query
from sqlalchemy import Date, case, cast, func, select

from app.api.deps import OwnerCtx, SessionDep
from app.api.schemas import UsageOut, UsageTotals
from app.db.models import (
    Conversation,
    Feedback,
    Message,
    MessageRole,
    MessageStatus,
    UsageEvent,
    User,
)

router = APIRouter(prefix="/api/workspaces/{workspace_id}", tags=["usage"])


@router.get("/usage", response_model=UsageOut)
async def usage(
    ctx: OwnerCtx, session: SessionDep, days: Annotated[int, Query(ge=1, le=365)] = 30
) -> UsageOut:
    since = datetime.now(UTC) - timedelta(days=days)
    in_range = (UsageEvent.workspace_id == ctx.id, UsageEvent.created_at >= since)

    totals_row = (
        await session.execute(
            select(
                func.coalesce(func.sum(UsageEvent.cost_usd), 0),
                func.coalesce(func.sum(UsageEvent.input_tokens), 0),
                func.coalesce(func.sum(UsageEvent.output_tokens), 0),
                func.coalesce(func.sum(UsageEvent.cache_read_tokens), 0),
                func.coalesce(func.sum(UsageEvent.cache_write_tokens), 0),
                func.count(),
            ).where(*in_range)
        )
    ).one()

    msg_scope = (
        select(Message)
        .join(Conversation, Conversation.id == Message.conversation_id)
        .where(
            Conversation.workspace_id == ctx.id,
            Message.role == MessageRole.assistant,
            Message.created_at >= since,
        )
        .subquery()
    )
    answers_row = (
        await session.execute(
            select(
                func.count(),
                func.coalesce(
                    func.sum(case((msg_scope.c.status == MessageStatus.refused.value, 1), else_=0)),
                    0,
                ),
                func.avg(msg_scope.c.latency_ms),
            )
        )
    ).one()

    fb_row = (
        await session.execute(
            select(
                func.coalesce(func.sum(case((Feedback.rating > 0, 1), else_=0)), 0),
                func.coalesce(func.sum(case((Feedback.rating < 0, 1), else_=0)), 0),
            )
            .join(Message, Message.id == Feedback.message_id)
            .join(Conversation, Conversation.id == Message.conversation_id)
            .where(Conversation.workspace_id == ctx.id, Feedback.created_at >= since)
        )
    ).one()

    cache_read, input_tokens, cache_write = (
        int(totals_row[3]),
        int(totals_row[1]),
        int(totals_row[4]),
    )
    prompt_tokens = cache_read + input_tokens + cache_write
    totals = UsageTotals(
        cost_usd=Decimal(totals_row[0]),
        input_tokens=input_tokens,
        output_tokens=int(totals_row[2]),
        cache_read_tokens=cache_read,
        cache_write_tokens=cache_write,
        llm_calls=int(totals_row[5]),
        answers=int(answers_row[0]),
        refusals=int(answers_row[1]),
        avg_latency_ms=int(answers_row[2]) if answers_row[2] is not None else None,
        thumbs_up=int(fb_row[0]),
        thumbs_down=int(fb_row[1]),
        cache_hit_rate=(cache_read / prompt_tokens) if prompt_tokens else None,
    )

    day = cast(UsageEvent.created_at, Date)
    daily_rows = (
        await session.execute(
            select(
                day,
                func.sum(UsageEvent.cost_usd),
                func.sum(
                    UsageEvent.input_tokens
                    + UsageEvent.cache_read_tokens
                    + UsageEvent.cache_write_tokens
                ),
                func.sum(UsageEvent.output_tokens),
                func.count(),
            )
            .where(*in_range)
            .group_by(day)
            .order_by(day)
        )
    ).all()
    by_day = {r[0]: r for r in daily_rows}
    daily = []
    for offset in range(days - 1, -1, -1):
        d = (datetime.now(UTC) - timedelta(days=offset)).date()
        r = by_day.get(d)
        daily.append(
            {
                "date": d.isoformat(),
                "cost_usd": str(r[1]) if r else "0",
                "input_tokens": int(r[2]) if r else 0,
                "output_tokens": int(r[3]) if r else 0,
                "calls": int(r[4]) if r else 0,
            }
        )

    async def grouped(column: Any) -> list[dict[str, Any]]:
        rows = (
            await session.execute(
                select(
                    column,
                    func.sum(UsageEvent.cost_usd),
                    func.sum(UsageEvent.input_tokens),
                    func.sum(UsageEvent.output_tokens),
                    func.sum(UsageEvent.cache_read_tokens),
                    func.count(),
                )
                .where(*in_range)
                .group_by(column)
                .order_by(func.sum(UsageEvent.cost_usd).desc())
            )
        ).all()
        return [
            {
                "key": r[0],
                "cost_usd": str(r[1]),
                "input_tokens": int(r[2]),
                "output_tokens": int(r[3]),
                "cache_read_tokens": int(r[4]),
                "calls": int(r[5]),
            }
            for r in rows
        ]

    user_rows = (
        await session.execute(
            select(
                User.name,
                User.email,
                func.sum(UsageEvent.cost_usd),
                func.count(func.distinct(UsageEvent.message_id)),
            )
            .join(User, User.id == UsageEvent.user_id)
            .where(*in_range)
            .group_by(User.id)
            .order_by(func.sum(UsageEvent.cost_usd).desc())
        )
    ).all()

    recent_rows = (
        await session.execute(
            select(Message, Conversation.title, User.name)
            .join(Conversation, Conversation.id == Message.conversation_id)
            .join(User, User.id == Conversation.user_id)
            .where(Conversation.workspace_id == ctx.id, Message.role == MessageRole.assistant)
            .order_by(Message.created_at.desc())
            .limit(25)
        )
    ).all()

    feedback_rows = (
        await session.execute(
            select(Feedback, Message.id, Conversation.title, User.name)
            .join(Message, Message.id == Feedback.message_id)
            .join(Conversation, Conversation.id == Message.conversation_id)
            .join(User, User.id == Feedback.user_id)
            .where(Conversation.workspace_id == ctx.id)
            .order_by(Feedback.created_at.desc())
            .limit(20)
        )
    ).all()

    return UsageOut(
        days=days,
        totals=totals,
        daily=daily,
        by_model=await grouped(UsageEvent.model),
        by_kind=await grouped(UsageEvent.kind),
        by_user=[
            {"name": r[0], "email": r[1], "cost_usd": str(r[2]), "answers": int(r[3])}
            for r in user_rows
        ],
        recent=[
            {
                "message_id": str(m.id),
                "conversation_id": str(m.conversation_id),
                "conversation_title": title,
                "user": name,
                "model": m.model,
                "status": m.status.value,
                "input_tokens": m.input_tokens,
                "output_tokens": m.output_tokens,
                "cache_read_tokens": m.cache_read_tokens,
                "cost_usd": str(m.cost_usd),
                "latency_ms": m.latency_ms,
                "tool_calls": len(m.tool_steps or []),
                "created_at": m.created_at.isoformat(),
            }
            for m, title, name in recent_rows
        ],
        feedback=[
            {
                "message_id": str(mid),
                "conversation_title": title,
                "user": name,
                "rating": f.rating,
                "comment": f.comment,
                "created_at": f.created_at.isoformat(),
            }
            for f, mid, title, name in feedback_rows
        ],
    )
