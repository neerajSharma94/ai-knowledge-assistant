"""LLM adapters: the deterministic mock, and the Anthropic adapter against a mocked SDK client."""

from __future__ import annotations

import json
from types import SimpleNamespace as NS
from typing import Any

import anthropic
import pytest

from app.core.config import Settings
from app.services.llm.anthropic_llm import AnthropicLLM, describe_error
from app.services.llm.base import BlockStop, CitationDelta, TextDelta, TurnResult
from app.services.llm.mock_llm import MockLLM, split_question
from app.services.rag.tools import TOOL_DEFINITIONS


def _result(source: str, text: str) -> dict[str, Any]:
    return {
        "type": "search_result",
        "source": source,
        "title": "Handbook › Time off",
        "content": [{"type": "text", "text": text}],
        "citations": {"enabled": True},
    }


def _user(question: str, *results: dict[str, Any]) -> dict[str, Any]:
    return {
        "role": "user",
        "content": [*results, {"type": "text", "text": f"<question>{question}</question>"}],
    }


async def _collect(stream: Any) -> list[Any]:
    return [event async for event in stream]


# ---------------------------------------------------------------- mock
async def test_mock_cites_exact_sentences() -> None:
    passage = (
        "Employees receive 25 days of paid vacation per year. Unused days carry over up to 5 days."
    )
    events = await _collect(
        MockLLM(0).stream_turn(
            model="claude-sonnet-5-6",
            system="s",
            messages=[
                _user(
                    "How many vacation days per year?", _result("footnote://doc/a#chunk=b", passage)
                )
            ],
            tools=TOOL_DEFINITIONS,
        )
    )
    citations = [e for e in events if isinstance(e, CitationDelta)]
    assert citations and citations[0].cited_text in passage
    assert "25 days" in "".join(e.text for e in events if isinstance(e, TextDelta))
    final = events[-1]
    assert isinstance(final, TurnResult) and final.stop_reason == "end_turn"
    # Each citation is followed by a block stop so the engine can attach markers.
    idx = events.index(citations[0])
    assert isinstance(events[idx + 1], BlockStop)


async def test_mock_says_not_found_for_unrelated_question() -> None:
    events = await _collect(
        MockLLM(0).stream_turn(
            model="m",
            system="s",
            messages=[
                _user(
                    "Who won the 1998 world cup?",
                    _result("s#chunk=x", "Laptops must be encrypted."),
                )
            ],
            tools=[],
        )
    )
    text = "".join(e.text for e in events if isinstance(e, TextDelta))
    assert "couldn't find" in text


async def test_mock_plans_tool_calls_for_multi_part_questions() -> None:
    events = await _collect(
        MockLLM(0).stream_turn(
            model="m",
            system="s",
            messages=[_user("What is the meal reimbursement limit and how are webhooks retried?")],
            tools=TOOL_DEFINITIONS,
        )
    )
    final = events[-1]
    assert isinstance(final, TurnResult) and final.stop_reason == "tool_use"
    assert [c.input["query"] for c in final.tool_calls] == [
        "What is the meal reimbursement limit",
        "how are webhooks retried",
    ]


def test_split_question_ignores_trivial_conjunctions() -> None:
    assert split_question("Pros and cons?") == []
    assert (
        len(split_question("Compare the parental leave policy versus the vacation carryover rules"))
        == 2
    )


async def test_mock_rewrite_and_suggestions() -> None:
    llm = MockLLM(0)
    rewritten, _ = await llm.rewrite_query(
        model="m",
        history=[("user", "What is the API rate limit?"), ("assistant", "600/min")],
        question="What if I exceed it?",
    )
    assert "rate" in rewritten and "limit" in rewritten
    unchanged, _ = await llm.rewrite_query(
        model="m", history=[], question="What is the PTO policy?"
    )
    assert unchanged == "What is the PTO policy?"
    suggestions, _ = await llm.suggest_followups(
        model="m",
        question="vacation?",
        answer="25 days",
        headings=["Handbook > Time off > Parental leave", "Handbook > Expenses"],
    )
    assert suggestions == [
        "What do the docs say about parental leave?",
        "What do the docs say about expenses?",
    ]


# ---------------------------------------------------------------- anthropic (mocked SDK)
class FakeStream:
    def __init__(self, events: list[Any], final: Any) -> None:
        self._events, self._final = events, final

    async def __aenter__(self) -> FakeStream:
        return self

    async def __aexit__(self, *exc: object) -> bool:
        return False

    def __aiter__(self) -> Any:
        async def gen() -> Any:
            for e in self._events:
                yield e

        return gen()

    async def get_final_message(self) -> Any:
        return self._final


def _usage(**kw: int) -> Any:
    base = {
        "input_tokens": 100,
        "output_tokens": 20,
        "cache_read_input_tokens": 900,
        "cache_creation_input_tokens": 0,
    }
    base.update(kw)
    return NS(**base, iterations=None)


@pytest.fixture
def adapter() -> tuple[AnthropicLLM, dict[str, Any]]:
    settings = Settings(anthropic_api_key="test-placeholder", llm_mode="anthropic")
    llm = AnthropicLLM(settings)
    calls: dict[str, Any] = {}
    cite = NS(
        type="search_result_location",
        source="footnote://doc/d#chunk=c",
        title="T",
        cited_text="20 weeks",
    )
    events = [
        NS(type="content_block_start", content_block=NS(type="text")),
        NS(
            type="content_block_delta",
            delta=NS(type="text_delta", text="Primary caregivers get 20 weeks"),
        ),
        NS(type="content_block_delta", delta=NS(type="citations_delta", citation=cite)),
        NS(type="content_block_stop"),
    ]
    final = NS(
        stop_reason="tool_use",
        model="claude-sonnet-5-6",
        content=[
            NS(type="thinking"),
            NS(type="text"),
            NS(type="tool_use", id="toolu_1", name="search_documents", input={"query": "leave"}),
        ],
        usage=_usage(),
        stop_details=None,
    )

    def stream(**kwargs: Any) -> FakeStream:
        calls["stream"] = kwargs
        return FakeStream(events, final)

    async def create(**kwargs: Any) -> Any:
        calls.setdefault("create", []).append(kwargs)
        if "format" in kwargs.get("output_config", {}):
            text = json.dumps({"questions": ["A?", "B?", "C?", "D?"]})
        else:
            text = "parental leave policy primary caregiver weeks"
        return NS(stop_reason="end_turn", content=[NS(type="text", text=text)], usage=_usage())

    fake = NS(messages=NS(stream=stream, create=create), beta=NS(messages=NS(stream=stream)))
    llm._client = fake  # type: ignore[assignment]
    return llm, calls


async def test_anthropic_stream_turn_request_and_events(
    adapter: tuple[AnthropicLLM, dict[str, Any]],
) -> None:
    llm, calls = adapter
    events = await _collect(
        llm.stream_turn(
            model="claude-sonnet-5-6", system="SYS", messages=[_user("q")], tools=TOOL_DEFINITIONS
        )
    )
    req = calls["stream"]
    assert req["model"] == "claude-sonnet-5-6"
    assert req["thinking"] == {"type": "adaptive"}
    assert req["output_config"] == {"effort": "low"}
    assert req["cache_control"] == {"type": "ephemeral"}  # automatic caching through the tool loop
    assert req["system"][0]["cache_control"] == {"type": "ephemeral"}
    assert req["fallbacks"] == "default" and req["betas"] == ["server-side-fallback-2026-07-01"]
    assert all(t["eager_input_streaming"] for t in req["tools"])
    assert "temperature" not in req

    assert isinstance(events[0], TextDelta)
    assert isinstance(events[1], CitationDelta) and events[1].cited_text == "20 weeks"
    final = events[-1]
    assert isinstance(final, TurnResult)
    assert final.tool_calls[0].name == "search_documents"
    assert final.usage.cache_read_tokens == 900


async def test_anthropic_haiku_has_no_server_fallback(
    adapter: tuple[AnthropicLLM, dict[str, Any]],
) -> None:
    llm, calls = adapter
    await _collect(
        llm.stream_turn(model="claude-haiku-5-5", system="S", messages=[_user("q")], tools=[])
    )
    assert "fallbacks" not in calls["stream"]


async def test_anthropic_usage_sums_fallback_iterations() -> None:
    from app.services.llm.anthropic_llm import _usage_from

    msg = NS(
        usage=NS(
            input_tokens=5,
            output_tokens=5,
            iterations=[
                NS(
                    input_tokens=100,
                    output_tokens=0,
                    cache_read_input_tokens=0,
                    cache_creation_input_tokens=0,
                ),
                NS(
                    input_tokens=120,
                    output_tokens=40,
                    cache_read_input_tokens=10,
                    cache_creation_input_tokens=0,
                ),
            ],
        )
    )
    usage = _usage_from(msg)
    assert (usage.input_tokens, usage.output_tokens, usage.cache_read_tokens) == (220, 40, 10)


async def test_anthropic_rewrite_and_suggest(adapter: tuple[AnthropicLLM, dict[str, Any]]) -> None:
    llm, calls = adapter
    rewritten, _ = await llm.rewrite_query(
        model="claude-haiku-5-5", history=[("user", "parental leave?")], question="how long is it?"
    )
    assert rewritten == "parental leave policy primary caregiver weeks"
    suggestions, _ = await llm.suggest_followups(
        model="claude-haiku-5-5", question="q", answer="a", headings=["h"]
    )
    assert suggestions == ["A?", "B?", "C?"]
    suggest_req = calls["create"][1]
    assert suggest_req["output_config"]["format"]["type"] == "json_schema"
    assert suggest_req["output_config"]["effort"] == "low"


async def test_anthropic_refusal_is_reported(adapter: tuple[AnthropicLLM, dict[str, Any]]) -> None:
    llm, _ = adapter
    final = NS(
        stop_reason="refusal",
        model="claude-sonnet-5-6",
        content=[],
        usage=_usage(),
        stop_details=NS(category="cyber"),
    )
    fake: Any = llm._client
    fake.messages.stream = lambda **kw: FakeStream([], final)
    fake.beta.messages.stream = fake.messages.stream
    events = await _collect(
        llm.stream_turn(model="claude-sonnet-5-6", system="S", messages=[], tools=[])
    )
    assert isinstance(events[-1], TurnResult)
    assert events[-1].stop_reason == "refusal" and events[-1].refusal_category == "cyber"


def test_sanitize_after_mid_stream_fallback() -> None:
    from app.services.llm.anthropic_llm import _sanitize_after_fallback

    content = [
        NS(type="thinking"),
        NS(type="text"),
        NS(type="fallback"),
        NS(type="thinking"),
        NS(type="tool_use"),
    ]
    kept = [b.type for b in _sanitize_after_fallback(content)]
    assert kept == ["text", "fallback", "thinking", "tool_use"]


def test_describe_error_messages() -> None:
    import httpx2

    req = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    rate = anthropic.RateLimitError(
        "slow down", response=httpx2.Response(429, request=req), body=None
    )
    assert "rate limited" in describe_error(rate)
    assert "network" in describe_error(anthropic.APIConnectionError(request=req))
    assert "went wrong" in describe_error(RuntimeError("x"))
