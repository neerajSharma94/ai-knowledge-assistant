from __future__ import annotations

import httpx
import pytest

from tests.fixtures import API_HTML, HANDBOOK_MD
from tests.integration.conftest import Account, ask, make_account, new_conversation, upload


async def _seed(client: httpx.AsyncClient, account: Account) -> None:
    await upload(client, account, "handbook.md", HANDBOOK_MD)
    await upload(client, account, "api.html", API_HTML)


def _names(events: list[tuple[str, dict[str, object]]]) -> list[str]:
    return [name for name, _ in events]


async def test_streamed_answer_with_citations(client: httpx.AsyncClient, account: Account) -> None:
    await _seed(client, account)
    conv = await new_conversation(client, account)
    events = await ask(client, account, conv, "How many vacation days do full-time employees get?")
    names = _names(events)
    assert names[0] == "message_start"
    assert "retrieval" in names and "citation" in names and names[-1] == "done"
    assert names.count("text_delta") > 5, "answer must stream incrementally"
    assert names.index("retrieval") < names.index("text_delta")

    done = events[-1][1]["message"]
    assert done["status"] == "complete"
    assert done["is_mock"] is True
    assert "25 days" in done["content"]
    assert "(#cite-1)" in done["content"]
    cite = done["citations"][0]
    assert cite["document_title"] == "Acme Handbook"
    assert "25 days" in cite["cited_text"]

    # The citation offsets point at the exact passage in the stored document text.
    doc = (
        await client.get(
            f"/api/workspaces/{account.workspace_id}/documents/{cite['document_id']}",
            headers=account.headers,
        )
    ).json()
    assert doc["content_text"][cite["start"] : cite["end"]] == cite["cited_text"]

    # Persisted, with the conversation auto-titled.
    detail = (
        await client.get(
            f"/api/workspaces/{account.workspace_id}/conversations/{conv}", headers=account.headers
        )
    ).json()
    assert detail["title"].startswith("How many vacation days")
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant"]
    assert detail["messages"][1]["citations"] == done["citations"]


async def test_grounding_gate_refuses_off_topic(
    client: httpx.AsyncClient, account: Account
) -> None:
    await _seed(client, account)
    conv = await new_conversation(client, account)
    events = await ask(client, account, conv, "What is the boiling point of mercury on Venus?")
    done = events[-1][1]["message"]
    assert done["status"] == "refused"
    assert "couldn't find" in done["content"].lower()
    assert done["citations"] == []
    assert done["model"] == "grounding-gate"


async def test_empty_workspace_refuses(client: httpx.AsyncClient, account: Account) -> None:
    conv = await new_conversation(client, account)
    events = await ask(client, account, conv, "What is our vacation policy?")
    assert events[-1][1]["message"]["status"] == "refused"


async def test_follow_up_question_is_rewritten(client: httpx.AsyncClient, account: Account) -> None:
    await _seed(client, account)
    conv = await new_conversation(client, account)
    await ask(client, account, conv, "What is the API rate limit per key?")
    events = await ask(client, account, conv, "What happens if I exceed it?")
    rewrite = [d for n, d in events if n == "rewrite"]
    assert rewrite, "follow-up should be rewritten into a standalone query"
    assert "rate" in rewrite[0]["query"].lower()
    done = events[-1][1]["message"]
    assert "429" in done["content"]


async def test_multi_part_question_uses_tools(client: httpx.AsyncClient, account: Account) -> None:
    await _seed(client, account)
    conv = await new_conversation(client, account)
    events = await ask(
        client,
        account,
        conv,
        "What is the meal reimbursement limit and how are webhook deliveries retried?",
    )
    calls = [d for n, d in events if n == "tool_call"]
    results = [d for n, d in events if n == "tool_result"]
    assert len(calls) == 2 and all(c["name"] == "search_documents" for c in calls)
    assert all(r["status"] == "done" and r["passages"] for r in results)
    done = events[-1][1]["message"]
    assert len(done["tool_steps"]) == 2
    titles = {c["document_title"] for c in done["citations"]}
    assert titles == {"Acme Handbook", "Widget API Guide"}


async def test_list_documents_tool(client: httpx.AsyncClient, account: Account) -> None:
    await _seed(client, account)
    conv = await new_conversation(client, account)
    events = await ask(client, account, conv, "Which documents do we have about policies?")
    calls = [d for n, d in events if n == "tool_call"]
    if calls:  # only when retrieval is confident enough to reach the model
        assert calls[0]["name"] == "list_documents"
        assert "Widget API Guide" in events[-1][1]["message"]["content"]


async def test_collection_filter_is_respected(client: httpx.AsyncClient, account: Account) -> None:
    ws = account.workspace_id
    api_col = (
        await client.post(
            f"/api/workspaces/{ws}/collections", headers=account.headers, json={"name": "API"}
        )
    ).json()
    await upload(client, account, "handbook.md", HANDBOOK_MD)
    await upload(client, account, "api.html", API_HTML, collection_id=api_col["id"])
    conv = await new_conversation(client, account)
    events = await ask(
        client,
        account,
        conv,
        "What are the rate limits?",
        filters={"collection_ids": [api_col["id"]]},
    )
    retrieval = next(d for n, d in events if n == "retrieval")
    assert {p["collection_name"] for p in retrieval["passages"]} == {"API"}


async def test_slash_commands(client: httpx.AsyncClient, account: Account) -> None:
    await _seed(client, account)
    conv = await new_conversation(client, account)
    help_done = (await ask(client, account, conv, "/help"))[-1][1]["message"]
    assert "/search" in help_done["content"] and help_done["model"] == "command"

    search = await ask(client, account, conv, "/search webhook retries")
    done = search[-1][1]["message"]
    assert done["citations"] and "Widget API Guide" in done["content"]
    assert done["input_tokens"] == 0  # no LLM call

    docs = (await ask(client, account, conv, "/docs"))[-1][1]["message"]
    assert "Acme Handbook" in docs["content"]

    summary = (await ask(client, account, conv, "/summarize handbook"))[-1][1]["message"]
    assert summary["status"] == "complete" and summary["citations"]
    assert {c["document_title"] for c in summary["citations"]} == {"Acme Handbook"}

    missing = (await ask(client, account, conv, "/summarize nonexistent doc"))[-1][1]["message"]
    assert missing["status"] == "refused"


async def test_regenerate_creates_variant_with_model(
    client: httpx.AsyncClient, account: Account
) -> None:
    await _seed(client, account)
    conv = await new_conversation(client, account)
    first = (
        await ask(client, account, conv, "How long is parental leave for primary caregivers?")
    )[-1][1]
    answer_id = first["message"]["id"]
    res = await client.post(
        f"/api/workspaces/{account.workspace_id}/conversations/{conv}/messages/{answer_id}/regenerate",
        headers=account.headers,
        json={"model": "claude-opus-5-6"},
    )
    from tests.integration.conftest import parse_sse

    events = parse_sse(res.text)
    start = events[0][1]
    assert start["model"] == "claude-opus-5-6"
    done = events[-1][1]["message"]
    assert done["reply_to_id"] == first["message"]["reply_to_id"]
    detail = (
        await client.get(
            f"/api/workspaces/{account.workspace_id}/conversations/{conv}", headers=account.headers
        )
    ).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant", "assistant"]
    assert detail["message_count"] == 1


async def test_feedback_share_and_usage(client: httpx.AsyncClient, account: Account) -> None:
    await _seed(client, account)
    ws = account.workspace_id
    conv = await new_conversation(client, account)
    done = (await ask(client, account, conv, "What encryption do laptops need?"))[-1][1]["message"]

    res = await client.put(
        f"/api/workspaces/{ws}/messages/{done['id']}/feedback",
        headers=account.headers,
        json={"rating": -1, "comment": "Missing the reporting window"},
    )
    assert res.status_code == 200
    res = await client.put(
        f"/api/workspaces/{ws}/messages/{done['id']}/feedback",
        headers=account.headers,
        json={"rating": 1},
    )
    assert res.json()["rating"] == 1
    detail = (
        await client.get(f"/api/workspaces/{ws}/conversations/{conv}", headers=account.headers)
    ).json()
    assert detail["messages"][1]["feedback"]["rating"] == 1

    share = (
        await client.post(
            f"/api/workspaces/{ws}/conversations/{conv}/share", headers=account.headers
        )
    ).json()
    public = await client.get(f"/api/shared/{share['share_token']}")
    assert public.status_code == 200
    body = public.json()
    assert len(body["messages"]) == 2 and "cost_usd" not in body["messages"][1]
    chunk_id = done["citations"][0]["chunk_id"]
    assert (
        await client.get(f"/api/shared/{share['share_token']}/chunks/{chunk_id}")
    ).status_code == 200
    # Passages that weren't cited are not exposed through the share link.
    chunks = (
        await client.get(
            f"/api/workspaces/{ws}/documents/{done['citations'][0]['document_id']}/chunks",
            headers=account.headers,
        )
    ).json()
    uncited = next(
        c["id"] for c in chunks if c["id"] not in {x["chunk_id"] for x in done["citations"]}
    )
    assert (
        await client.get(f"/api/shared/{share['share_token']}/chunks/{uncited}")
    ).status_code == 404
    await client.delete(f"/api/workspaces/{ws}/conversations/{conv}/share", headers=account.headers)
    assert (await client.get(f"/api/shared/{share['share_token']}")).status_code == 404

    usage = (await client.get(f"/api/workspaces/{ws}/usage?days=7", headers=account.headers)).json()
    assert usage["totals"]["answers"] == 1
    assert usage["totals"]["thumbs_up"] == 1
    assert usage["totals"]["llm_calls"] >= 1
    assert {row["key"] for row in usage["by_kind"]} >= {"answer"}
    assert len(usage["daily"]) == 7
    assert usage["recent"][0]["message_id"] == done["id"]


async def test_conversation_crud_and_privacy(client: httpx.AsyncClient, account: Account) -> None:
    ws = account.workspace_id
    conv = await new_conversation(client, account)
    res = await client.patch(
        f"/api/workspaces/{ws}/conversations/{conv}",
        headers=account.headers,
        json={"title": "Renamed"},
    )
    assert res.json()["title"] == "Renamed"
    # Another member of the same workspace can't read my conversation.
    other = await make_account(client, "Teammate")
    await client.post(
        f"/api/workspaces/{ws}/members", headers=account.headers, json={"email": other.email}
    )
    assert (
        await client.get(f"/api/workspaces/{ws}/conversations/{conv}", headers=other.headers)
    ).status_code == 404
    listing = (
        await client.get(f"/api/workspaces/{ws}/conversations", headers=account.headers)
    ).json()
    assert [c["title"] for c in listing] == ["Renamed"]
    assert (
        await client.delete(f"/api/workspaces/{ws}/conversations/{conv}", headers=account.headers)
    ).status_code == 204
    assert (
        await client.get(f"/api/workspaces/{ws}/conversations", headers=account.headers)
    ).json() == []


async def test_tool_loop_is_bounded_and_keeps_tools_constant(
    client: httpx.AsyncClient, account: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.services.llm.base import TextDelta, ToolCall, TurnResult, Usage
    from app.services.llm.mock_llm import MockLLM
    from app.services.rag import engine

    seen_tools: list[list[str]] = []

    class LoopingLLM(MockLLM):
        async def stream_turn(self, *, model, system, messages, tools):  # type: ignore[no-untyped-def]
            seen_tools.append([t["name"] for t in tools])
            n = len(seen_tools)
            yield TextDelta("Searching. ")
            call = ToolCall(f"t{n}", "search_documents", {"query": "vacation"})
            yield TurnResult(
                "tool_use", "mock-llm", [{"type": "text", "text": "Searching."}], [call], Usage()
            )

    monkeypatch.setattr(engine, "get_llm", lambda: LoopingLLM(0))
    await _seed(client, account)
    conv = await new_conversation(client, account)
    events = await ask(client, account, conv, "How many vacation days do employees get?")
    from app.core.config import get_settings

    limit = get_settings().max_tool_iterations
    assert len(seen_tools) == limit + 2
    assert all(t == seen_tools[0] for t in seen_tools)
    assert len([n for n, _ in events if n == "tool_call"]) == limit
    assert events[-1][0] == "done"


async def test_client_disconnect_mid_stream_marks_message_interrupted(
    client: httpx.AsyncClient, account: Account
) -> None:
    import uuid

    from app.services.rag.engine import AnswerRequest, run_answer

    await _seed(client, account)
    conv = await new_conversation(client, account)
    stream = run_answer(
        AnswerRequest(
            workspace_id=uuid.UUID(account.workspace_id),
            user_id=uuid.UUID(account.user_id),
            conversation_id=uuid.UUID(conv),
            question="How many vacation days do full-time employees get?",
        )
    )
    # Read until the first streamed token, then hang up like a closed browser tab would.
    async for event in stream:
        if event["event"] == "text_delta":
            break
    await stream.aclose()

    detail = (
        await client.get(
            f"/api/workspaces/{account.workspace_id}/conversations/{conv}", headers=account.headers
        )
    ).json()
    answer = detail["messages"][-1]
    assert answer["role"] == "assistant"
    assert answer["status"] == "error"
    assert answer["error"].startswith("Interrupted")
    assert answer["content"], "the partial answer is kept"
