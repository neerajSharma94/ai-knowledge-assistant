from __future__ import annotations

import httpx

from tests.fixtures import API_HTML, HANDBOOK_MD
from tests.integration.conftest import Account, upload


async def _seed(client: httpx.AsyncClient, account: Account) -> tuple[str, str]:
    a = await upload(client, account, "handbook.md", HANDBOOK_MD)
    b = await upload(client, account, "api.html", API_HTML)
    return a["document"]["id"], b["document"]["id"]


async def test_hybrid_search_ranks_relevant_passage_first(
    client: httpx.AsyncClient, account: Account
) -> None:
    await _seed(client, account)
    res = await client.post(
        f"/api/workspaces/{account.workspace_id}/search",
        headers=account.headers,
        json={"query": "how many weeks of parental leave do primary caregivers get"},
    )
    body = res.json()
    assert body["confident"] is True
    top = body["passages"][0]
    assert "20 weeks" in top["snippet"]
    assert top["rrf_score"] > 0
    assert top["vector_rank"] is not None and top["fts_rank"] is not None


async def test_keyword_identifiers_found_by_fts(
    client: httpx.AsyncClient, account: Account
) -> None:
    await _seed(client, account)
    res = await client.post(
        f"/api/workspaces/{account.workspace_id}/search",
        headers=account.headers,
        json={"query": "HTTP 429 Retry-After", "mode": "fts"},
    )
    passages = res.json()["passages"]
    assert passages and "429" in passages[0]["snippet"]
    assert passages[0]["vector_rank"] is None


async def test_filters_restrict_results(client: httpx.AsyncClient, account: Account) -> None:
    _handbook_id, api_id = await _seed(client, account)
    res = await client.post(
        f"/api/workspaces/{account.workspace_id}/search",
        headers=account.headers,
        json={"query": "limits", "filters": {"document_ids": [api_id]}},
    )
    assert {p["document_id"] for p in res.json()["passages"]} == {api_id}
    res = await client.post(
        f"/api/workspaces/{account.workspace_id}/search",
        headers=account.headers,
        json={"query": "limits", "filters": {"date_to": "2000-01-01T00:00:00+00:00"}},
    )
    assert res.json()["passages"] == []


async def test_search_never_crosses_workspaces(client: httpx.AsyncClient, account: Account) -> None:
    from tests.integration.conftest import make_account

    await _seed(client, account)
    other = await make_account(client, "Other")
    res = await client.post(
        f"/api/workspaces/{other.workspace_id}/search",
        headers=other.headers,
        json={"query": "parental leave"},
    )
    assert res.json()["passages"] == []
    assert res.json()["confident"] is False
