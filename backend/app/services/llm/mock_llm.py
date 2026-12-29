"""Deterministic offline stand-in for Claude ("demo mode").

Used whenever ANTHROPIC_API_KEY is unset, and in every test and CI run. It is *not* a language
model: it answers extractively by picking the passage sentences that best overlap the question,
and it emits exactly the same event stream as the real adapter - text deltas, citations that point
at real retrieved passages, tool calls for multi-part questions - so retrieval, citation mapping,
the tool loop, persistence, streaming and the UI are all exercised end to end.
"""

from __future__ import annotations

import asyncio
import math
import re
from collections.abc import AsyncIterator
from typing import Any

from app.services.llm.base import (
    BlockStop,
    CitationDelta,
    TextDelta,
    ToolCall,
    TurnEvent,
    TurnResult,
    Usage,
)

MOCK_MODEL = "mock-llm"
_WORD = re.compile(r"[a-z0-9][a-z0-9'-]*")
_STOP = frozenset(
    """
    a an the of to in on for and or is are was were be been by with as at from this that
    it its do does did how what when where which who whom why can could should would will
    i we you our your my me us they them their there here about into than then so if not
    no yes any all some much many get got have has had may might must shall also just more
    most per vs versus compare difference between tell please explain describe say says
    said know need want like documents document policy policies
    """.split()
)
_NUMBERING = re.compile(r"^(?:\d+(?:\.\d+)*\.?|[A-Z]\.)\s+")
_SENTENCE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(])|\n+")
_LIST_INTENT = re.compile(r"\b(what|which|list|show)\b.*\b(documents|docs|files|sources)\b", re.I)
_MULTI_SPLIT = re.compile(r"\s+(?:and also|and|versus|vs\.?|compared to|compared with)\s+", re.I)
_FOLLOWUP_HINT = re.compile(r"\b(it|its|that|those|this|these|they|them|there|same|else)\b", re.I)


def _stem(word: str) -> str:
    if len(word) > 4 and word.endswith("s") and not word.endswith("ss"):
        word = word[:-1]
    return word[:5]


def _terms(text: str) -> list[str]:
    return [_stem(w) for w in _WORD.findall(text.lower()) if w not in _STOP and len(w) > 2]


def _estimate_tokens(obj: Any) -> int:
    return max(1, len(str(obj)) // 4)


def _question_from(messages: list[dict[str, Any]]) -> tuple[str, int]:
    for index in range(len(messages) - 1, -1, -1):
        msg = messages[index]
        if msg["role"] != "user" or isinstance(msg["content"], str):
            continue
        for block in msg["content"]:
            if isinstance(block, dict) and block.get("type") == "text":
                match = re.search(r"<question>(.*?)</question>", block["text"], re.S)
                if match:
                    rewritten = re.search(
                        r"<search_query>(.*?)</search_query>", block["text"], re.S
                    )
                    question = match.group(1).strip()
                    if rewritten:  # follow-up: the rewritten query carries the resolved context
                        question = f"{question} {rewritten.group(1).strip()}"
                    return question, index
    return "", len(messages) - 1


def _search_results(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    for msg in messages:
        if msg["role"] != "user" or isinstance(msg["content"], str):
            continue
        for block in msg["content"]:
            if not isinstance(block, dict):
                continue
            if block.get("type") == "search_result":
                found.append(block)
            elif block.get("type") == "tool_result" and isinstance(block.get("content"), list):
                found.extend(b for b in block["content"] if b.get("type") == "search_result")
    return found


def _tool_texts(messages: list[dict[str, Any]]) -> list[str]:
    texts: list[str] = []
    for msg in messages:
        if msg["role"] != "user" or isinstance(msg["content"], str):
            continue
        for block in msg["content"]:
            if isinstance(block, dict) and block.get("type") == "tool_result":
                content = block.get("content")
                if isinstance(content, str):
                    texts.append(content)
                elif isinstance(content, list):
                    texts.extend(b["text"] for b in content if b.get("type") == "text")
    return texts


def _sub_queries(turn: list[dict[str, Any]]) -> list[tuple[str, list[dict[str, Any]]]]:
    queries: dict[str, str] = {}
    for msg in turn:
        if msg["role"] == "assistant" and isinstance(msg["content"], list):
            for block in msg["content"]:
                if block.get("type") == "tool_use" and block.get("name") == "search_documents":
                    queries[block["id"]] = str(block["input"].get("query", ""))
    out: list[tuple[str, list[dict[str, Any]]]] = []
    for msg in turn:
        if msg["role"] != "user" or isinstance(msg["content"], str):
            continue
        for block in msg["content"]:
            if block.get("type") == "tool_result" and block.get("tool_use_id") in queries:
                content = block.get("content")
                results = (
                    [b for b in content if b.get("type") == "search_result"]
                    if isinstance(content, list)
                    else []
                )
                out.append((queries[block["tool_use_id"]], results))
    return out


def split_question(question: str) -> list[str]:
    """Split "What is X and how does Y work?" into sub-queries (only when both parts are real)."""
    lowered = question.lower()
    if lowered.startswith(("compare ", "what is the difference between ")):
        question = re.sub(r"^(compare|what is the difference between)\s+", "", question, flags=re.I)
    parts = [p.strip(" ?.") for p in _MULTI_SPLIT.split(question) if p.strip(" ?.")]
    if len(parts) < 2:
        return []
    sizes = [len(_terms(p)) for p in parts[:2]]
    if min(sizes) < 1 or sum(sizes) < 3:
        return []
    return parts[:2]


class MockLLM:
    is_mock = True

    def __init__(self, delay_ms: int = 12) -> None:
        self._delay = delay_ms / 1000

    async def _stream_text(self, text: str) -> AsyncIterator[TextDelta]:
        for token in re.findall(r"\S+\s*|\s+", text):
            if self._delay:
                await asyncio.sleep(self._delay)
            yield TextDelta(token)

    async def stream_turn(
        self,
        *,
        model: str,
        system: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
    ) -> AsyncIterator[TurnEvent]:
        question, q_index = _question_from(messages)
        turn = messages[q_index:]
        has_tool_results = len(turn) > 1
        tool_names = {t["name"] for t in tools}
        usage = Usage(input_tokens=_estimate_tokens([system, messages, tools]))
        content: list[dict[str, Any]] = []

        # --- planning: decide whether to call tools first (mirrors what Claude does) ---------
        if not has_tool_results:
            calls: list[ToolCall] = []
            if _LIST_INTENT.search(question) and "list_documents" in tool_names:
                calls.append(ToolCall("mock_tool_0", "list_documents", {}))
            elif "search_documents" in tool_names:
                for i, part in enumerate(split_question(question)):
                    calls.append(ToolCall(f"mock_tool_{i}", "search_documents", {"query": part}))
            if calls:
                preface = (
                    "Let me check which documents are available."
                    if calls[0].name == "list_documents"
                    else "This question has two parts, so I'll search for each separately."
                )
                async for delta in self._stream_text(preface):
                    yield delta
                yield BlockStop()
                content.append({"type": "text", "text": preface})
                content.extend(
                    {"type": "tool_use", "id": c.id, "name": c.name, "input": c.input}
                    for c in calls
                )
                usage.output_tokens = _estimate_tokens(content)
                yield TurnResult("tool_use", MOCK_MODEL, content, calls, usage)
                return

        # --- answering ---------------------------------------------------------------------
        tool_texts = _tool_texts(turn)
        if tool_texts and _LIST_INTENT.search(question):
            listing = tool_texts[-1]
            text = f"Here are the documents in this workspace:\n\n{listing}"
            async for delta in self._stream_text(text):
                yield delta
            yield BlockStop()
            content.append({"type": "text", "text": text})
            usage.output_tokens = _estimate_tokens(text)
            yield TurnResult("end_turn", MOCK_MODEL, content, [], usage)
            return

        sub_queries = _sub_queries(turn)
        if sub_queries:
            # Answer each part from the passages its own search returned.
            picks = []
            for sub_question, results in sub_queries:
                picks.extend(self._pick_sentences(sub_question, results)[:2])
        else:
            picks = self._pick_sentences(question, _search_results(turn))
        if not picks:
            text = (
                "I couldn't find this in your documents. The retrieved passages don't address "
                "the question directly - try rephrasing, or check that the relevant document "
                "has been uploaded."
            )
            async for delta in self._stream_text(text):
                yield delta
            yield BlockStop()
            content.append({"type": "text", "text": text})
            usage.output_tokens = _estimate_tokens(text)
            yield TurnResult("end_turn", MOCK_MODEL, content, [], usage)
            return

        intro = "Here's what your documents say:\n\n"
        async for delta in self._stream_text(intro):
            yield delta
        yield BlockStop()
        content.append({"type": "text", "text": intro})
        for i, (sentence, result) in enumerate(picks):
            claim = re.sub(r"^\s*(?:[-*•]|\d+[.)])\s+", "", sentence).strip()
            async for delta in self._stream_text(claim):
                yield delta
            yield CitationDelta(source=result["source"], title=result["title"], cited_text=sentence)
            yield BlockStop()
            content.append({"type": "text", "text": claim})
            if i < len(picks) - 1:
                yield TextDelta("\n\n")
                yield BlockStop()
        usage.output_tokens = _estimate_tokens(content)
        yield TurnResult("end_turn", MOCK_MODEL, content, [], usage)

    @staticmethod
    def _pick_sentences(
        question: str, results: list[dict[str, Any]]
    ) -> list[tuple[str, dict[str, Any]]]:
        q_terms = set(_terms(question))
        if not q_terms or not results:
            return []
        if question.lower().startswith("summarize"):
            summary: list[tuple[str, dict[str, Any]]] = []
            for result in results[:4]:
                body = "\n".join(b["text"] for b in result["content"] if b.get("type") == "text")
                first = next(
                    (
                        s.strip()
                        for s in _SENTENCE.split(body)
                        if len(s.strip()) >= 40 and not s.strip().startswith("#")
                    ),
                    None,
                )
                if first:
                    summary.append((first, result))
            return summary
        scored: list[tuple[float, int, str, dict[str, Any]]] = []
        for r_index, result in enumerate(results):
            body = "\n".join(
                b["text"] for b in result.get("content", []) if b.get("type") == "text"
            )
            for raw in _SENTENCE.split(body):
                sentence = raw.strip()
                if len(sentence) < 25 or sentence.startswith("#") or "|" in sentence:
                    continue
                s_terms = set(_terms(sentence))
                overlap = q_terms & s_terms
                if not overlap:
                    continue
                score = len(overlap) / math.sqrt(len(q_terms)) + 0.15 * (1 / (1 + r_index))
                scored.append((score, r_index, sentence, result))
        if not scored:
            return []
        scored.sort(key=lambda s: s[0], reverse=True)
        best = scored[0]
        if len(q_terms & set(_terms(best[2]))) < min(2, len(q_terms)):
            return []
        picks: list[tuple[str, dict[str, Any]]] = []
        per_result: dict[int, int] = {}
        seen: set[str] = set()
        for score, r_index, sentence, result in scored:
            if score < best[0] * 0.5 or len(picks) == 3:
                break
            if per_result.get(r_index, 0) >= 2 or sentence in seen:
                continue
            per_result[r_index] = per_result.get(r_index, 0) + 1
            seen.add(sentence)
            picks.append((sentence, result))
        return picks

    async def rewrite_query(
        self, *, model: str, history: list[tuple[str, str]], question: str
    ) -> tuple[str, Usage]:
        previous = next((text for role, text in reversed(history) if role == "user"), "")
        is_followup = bool(_FOLLOWUP_HINT.search(question)) or len(question.split()) <= 5
        if not previous or not is_followup:
            return question, Usage()
        context = " ".join(
            dict.fromkeys(w for w in _WORD.findall(previous.lower()) if w not in _STOP)
        )
        rewritten = f"{question.rstrip('?')} ({context})" if context else question
        return rewritten, Usage(_estimate_tokens(history), _estimate_tokens(rewritten))

    async def suggest_followups(
        self, *, model: str, question: str, answer: str, headings: list[str]
    ) -> tuple[list[str], Usage]:
        asked = set(_terms(question))
        out: list[str] = []
        for heading in headings:
            leaf = heading.split(" > ")[-1].split(" › ")[-1].strip()
            leaf = _NUMBERING.sub("", leaf)
            if not leaf or set(_terms(leaf)) <= asked:
                continue
            suggestion = f"What do the docs say about {leaf[:60].lower()}?"
            if suggestion not in out:
                out.append(suggestion)
            if len(out) == 3:
                break
        return out, Usage()
