"""Provider-neutral streaming events used by the answer engine.

The Anthropic adapter and the offline mock both speak this vocabulary, so the engine, the SSE
protocol, persistence and the UI are exercised identically with or without an API key.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any, Protocol


@dataclass(slots=True)
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0

    def __iadd__(self, other: Usage) -> Usage:
        self.input_tokens += other.input_tokens
        self.output_tokens += other.output_tokens
        self.cache_read_tokens += other.cache_read_tokens
        self.cache_write_tokens += other.cache_write_tokens
        return self


@dataclass(slots=True)
class TextDelta:
    text: str


@dataclass(slots=True)
class CitationDelta:
    """Claude cited part of a search_result block in the current text block."""

    source: str
    title: str
    cited_text: str


@dataclass(slots=True)
class BlockStop:
    """A content block finished (citations attach to the text block that just ended)."""


@dataclass(slots=True)
class ToolCall:
    id: str
    name: str
    input: dict[str, Any]


@dataclass(slots=True)
class TurnResult:
    stop_reason: str | None
    model: str
    # Assistant content to append to the conversation verbatim before sending tool results.
    assistant_content: list[Any]
    tool_calls: list[ToolCall] = field(default_factory=list)
    usage: Usage = field(default_factory=Usage)
    refusal_category: str | None = None


TurnEvent = TextDelta | CitationDelta | BlockStop | TurnResult


class LLMClient(Protocol):
    is_mock: bool

    def stream_turn(
        self,
        *,
        model: str,
        system: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
    ) -> AsyncIterator[TurnEvent]:
        """Stream one assistant turn. The final event is always a TurnResult."""
        ...

    async def rewrite_query(
        self, *, model: str, history: list[tuple[str, str]], question: str
    ) -> tuple[str, Usage]: ...

    async def suggest_followups(
        self, *, model: str, question: str, answer: str, headings: list[str]
    ) -> tuple[list[str], Usage]: ...
