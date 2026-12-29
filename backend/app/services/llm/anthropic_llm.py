"""Claude adapter built on the official Anthropic Python SDK.

Notes on the request shape:

* **Streaming** via ``messages.stream`` - text deltas and ``citations_delta`` events are forwarded
  to the browser as they arrive; ``get_final_message()`` assembles content, tool calls and usage.
* **Citations** come from ``search_result`` blocks (retrieved passages) that we send in the user
  turn and inside ``tool_result`` blocks. Each passage's ``source`` encodes the chunk id, so
  every citation maps back to an exact stored passage.
* **Prompt caching**: an explicit breakpoint on the (stable) system prompt - tools render before
  it, so tool definitions are cached too - plus top-level automatic caching, which moves the
  breakpoint forward through the tool-use loop so each iteration re-reads the previous prefix.
* **Adaptive thinking** with a configurable effort (``low`` by default for chat latency).
* **Refusals**: ``stop_reason == "refusal"`` is checked before content is trusted. On models that
  support it, the server-side ``fallbacks: "default"`` option reroutes a declined request.
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any

import anthropic
import structlog

from app.core.config import Settings
from app.services.llm.base import (
    BlockStop,
    CitationDelta,
    TextDelta,
    ToolCall,
    TurnEvent,
    TurnResult,
    Usage,
)

log = structlog.get_logger(__name__)

FALLBACK_BETA = "server-side-fallback-2026-07-01"
# Models that accept server-side `fallbacks` (Haiku has no server-side fallback).
FALLBACK_MODELS = frozenset(
    {
        "claude-sonnet-5-6",
        "claude-opus-5-6",
        "claude-opus-5",
        "claude-sonnet-5-5",
        "claude-opus-5-5",
        "claude-fable-5-1",
        "claude-fable-5-2",
    }
)
MODEL_INTERNAL_BLOCKS = frozenset({"thinking", "redacted_thinking", "tool_use"})

REWRITE_SYSTEM = (
    "You rewrite follow-up questions into standalone search queries for a document search engine. "
    "Use the conversation only to resolve references (pronouns, 'that policy', 'the second one'). "
    "Keep names, numbers and terminology from the conversation. If the question is already "
    "standalone, return it unchanged. Reply with the query only - no quotes, no preamble."
)

SUGGEST_SYSTEM = (
    "You propose follow-up questions a teammate might ask next about their company documents. "
    "Each must be answerable from documents like the ones cited, under 90 characters, and not a "
    "repeat of the original question."
)

SUGGEST_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {"questions": {"type": "array", "items": {"type": "string"}}},
    "required": ["questions"],
    "additionalProperties": False,
}


def _usage_from(message: Any) -> Usage:
    """Sum usage across fallback attempts when present (top-level covers only the last one)."""
    usage = message.usage
    iterations = getattr(usage, "iterations", None) or []
    entries = iterations if iterations else [usage]
    total = Usage()
    for entry in entries:
        total += Usage(
            input_tokens=getattr(entry, "input_tokens", 0) or 0,
            output_tokens=getattr(entry, "output_tokens", 0) or 0,
            cache_read_tokens=getattr(entry, "cache_read_input_tokens", 0) or 0,
            cache_write_tokens=getattr(entry, "cache_creation_input_tokens", 0) or 0,
        )
    return total


def _sanitize_after_fallback(content: list[Any]) -> list[Any]:
    """After a mid-output fallback, drop model-internal blocks preceding the last fallback block
    (they belong to the declined attempt); keep the fallback block itself in place."""
    last = max((i for i, b in enumerate(content) if b.type == "fallback"), default=-1)
    if last < 0:
        return content
    return [b for i, b in enumerate(content) if i >= last or b.type not in MODEL_INTERNAL_BLOCKS]


def describe_error(exc: BaseException) -> str:
    if isinstance(exc, anthropic.AuthenticationError):
        return "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY."
    if isinstance(exc, anthropic.PermissionDeniedError):
        return "The API key does not have access to this model."
    if isinstance(exc, anthropic.NotFoundError):
        return "The configured Claude model was not found."
    if isinstance(exc, anthropic.RateLimitError):
        return "Claude is rate limited right now. Please try again in a moment."
    if isinstance(exc, anthropic.BadRequestError):
        return f"The request to Claude was rejected: {exc.message}"
    if isinstance(exc, anthropic.APIStatusError):
        if exc.status_code >= 500 or exc.status_code == 200:
            return "Claude is temporarily unavailable (overloaded). Please retry."
        return f"Claude API error ({exc.status_code})."
    if isinstance(exc, anthropic.APIConnectionError):
        return "Could not reach the Claude API (network error)."
    return "Something went wrong while generating the answer."


class AnthropicLLM:
    is_mock = False

    def __init__(self, settings: Settings) -> None:
        assert settings.anthropic_api_key is not None
        self._settings = settings
        self._client = anthropic.AsyncAnthropic(
            api_key=settings.anthropic_api_key.get_secret_value(), max_retries=2
        )

    async def stream_turn(
        self,
        *,
        model: str,
        system: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
    ) -> AsyncIterator[TurnEvent]:
        params: dict[str, Any] = {
            "model": model,
            "max_tokens": self._settings.answer_max_tokens,
            "system": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            "messages": messages,
            "tools": tools,
            "thinking": {"type": "adaptive"},
            "output_config": {"effort": self._settings.answer_effort},
            "cache_control": {"type": "ephemeral"},
        }
        use_fallbacks = self._settings.llm_fallbacks == "default" and model in FALLBACK_MODELS

        for attempt in range(3):
            emitted = False
            try:
                if use_fallbacks:
                    manager: Any = self._client.beta.messages.stream(
                        betas=[FALLBACK_BETA], fallbacks="default", **params
                    )
                else:
                    manager = self._client.messages.stream(**params)
                async with manager as stream:
                    async for event in stream:
                        if event.type == "content_block_delta":
                            delta = event.delta
                            if delta.type == "text_delta":
                                emitted = True
                                yield TextDelta(delta.text)
                            elif delta.type == "citations_delta":
                                cite = delta.citation
                                if cite.type == "search_result_location":
                                    yield CitationDelta(
                                        source=cite.source,
                                        title=cite.title or "",
                                        cited_text=cite.cited_text,
                                    )
                        elif event.type == "content_block_stop":
                            yield BlockStop()
                    final = await stream.get_final_message()
                break
            except ValueError:
                # Eager tool-input streaming: the SDK could not parse a tool input at all. Re-issue
                # the turn (bounded) if nothing has been shown to the user yet.
                if emitted or attempt == 2:
                    raise
                log.warning("anthropic.tool_json_retry", attempt=attempt)

        tool_calls: list[ToolCall] = []
        if final.stop_reason == "tool_use":
            for block in final.content:
                if block.type == "tool_use":
                    raw = block.input
                    parsed = raw if isinstance(raw, dict) else {}
                    tool_calls.append(ToolCall(id=block.id, name=block.name, input=parsed))

        refusal_category = None
        if final.stop_reason == "refusal":
            details = getattr(final, "stop_details", None)
            refusal_category = getattr(details, "category", None) if details else None

        yield TurnResult(
            stop_reason=final.stop_reason,
            model=final.model,
            assistant_content=_sanitize_after_fallback(list(final.content)),
            tool_calls=tool_calls,
            usage=_usage_from(final),
            refusal_category=refusal_category,
        )

    async def rewrite_query(
        self, *, model: str, history: list[tuple[str, str]], question: str
    ) -> tuple[str, Usage]:
        transcript = "\n".join(f"{role.upper()}: {text[:1200]}" for role, text in history[-6:])
        response = await self._client.messages.create(
            model=model,
            max_tokens=1024,
            output_config={"effort": "low"},
            system=REWRITE_SYSTEM,
            messages=[
                {
                    "role": "user",
                    "content": f"<conversation>\n{transcript}\n</conversation>\n\n"
                    f"<follow_up>{question}</follow_up>",
                }
            ],
        )
        usage = _usage_from(response)
        if response.stop_reason == "refusal":
            return question, usage
        text = "".join(b.text for b in response.content if b.type == "text").strip()
        return (text or question)[:500], usage

    async def suggest_followups(
        self, *, model: str, question: str, answer: str, headings: list[str]
    ) -> tuple[list[str], Usage]:
        topics = "\n".join(f"- {h}" for h in headings[:8])
        response = await self._client.messages.create(
            model=model,
            max_tokens=1024,
            output_config={
                "effort": "low",
                "format": {"type": "json_schema", "schema": SUGGEST_SCHEMA},
            },
            system=SUGGEST_SYSTEM,
            messages=[
                {
                    "role": "user",
                    "content": f"<question>{question}</question>\n<answer>{answer[:3000]}</answer>"
                    f"\n<related_sections>\n{topics}\n</related_sections>\n\n"
                    "Suggest exactly 3 follow-up questions.",
                }
            ],
        )
        usage = _usage_from(response)
        if response.stop_reason != "end_turn":
            return [], usage
        text = next((b.text for b in response.content if b.type == "text"), "{}")
        try:
            questions = json.loads(text).get("questions", [])
        except json.JSONDecodeError:
            return [], usage
        return [q.strip() for q in questions if isinstance(q, str) and q.strip()][:3], usage
