from __future__ import annotations

import httpx
import pytest

from app.services.ingestion import pipeline
from app.services.ingestion.fetch import FetchedUrl
from app.services.queue import drain_inline_jobs
from tests.fixtures import API_HTML, HANDBOOK_MD
from tests.integration.conftest import Account, make_account, upload


async def test_upload_ingests_and_chunks(client: httpx.AsyncClient, account: Account) -> None:
    body = await upload(client, account, "handbook.md", HANDBOOK_MD)
    assert body["duplicate"] is False
    doc_id = body["document"]["id"]
    ws = account.workspace_id

    doc = (
        await client.get(f"/api/workspaces/{ws}/documents/{doc_id}", headers=account.headers)
    ).json()
    assert doc["status"] == "ready"
    assert doc["progress"] == 100
    assert doc["title"] == "Acme Handbook"  # extracted title replaces the filename placeholder
    assert doc["chunk_count"] >= 3
    assert doc["content_text"].startswith("# Acme Handbook")

    chunks = (
        await client.get(f"/api/workspaces/{ws}/documents/{doc_id}/chunks", headers=account.headers)
    ).json()
    assert [c["ord"] for c in chunks] == list(range(len(chunks)))
    # Every chunk is an exact span of the document text (needed for citation highlighting).
    for c in chunks:
        assert doc["content_text"][c["char_start"] : c["char_end"]] == c["text"]
    assert any(
        "Parental leave" in c["heading_path"] or "Time off" in c["heading_path"] for c in chunks
    )

    original = await client.get(
        f"/api/workspaces/{ws}/documents/{doc_id}/file", headers=account.headers
    )
    assert original.content == HANDBOOK_MD


async def test_duplicate_upload_is_deduplicated(
    client: httpx.AsyncClient, account: Account
) -> None:
    first = await upload(client, account, "handbook.md", HANDBOOK_MD)
    second = await upload(client, account, "copy-of-handbook.md", HANDBOOK_MD)
    assert second["duplicate"] is True
    assert second["document"]["id"] == first["document"]["id"]
    docs = (
        await client.get(
            f"/api/workspaces/{account.workspace_id}/documents", headers=account.headers
        )
    ).json()
    assert len(docs) == 1


async def test_same_content_allowed_in_another_workspace(
    client: httpx.AsyncClient, account: Account
) -> None:
    other = await make_account(client, "Other")
    await upload(client, account, "handbook.md", HANDBOOK_MD)
    res = await upload(client, other, "handbook.md", HANDBOOK_MD)
    assert res["duplicate"] is False


async def test_rejects_unsupported_and_empty_files(
    client: httpx.AsyncClient, account: Account
) -> None:
    ws = account.workspace_id
    res = await client.post(
        f"/api/workspaces/{ws}/documents",
        headers=account.headers,
        data={"collection_id": account.collection_id},
        files={"file": ("malware.exe", b"MZ...")},
    )
    assert res.status_code == 415
    res = await client.post(
        f"/api/workspaces/{ws}/documents",
        headers=account.headers,
        data={"collection_id": account.collection_id},
        files={"file": ("empty.txt", b"")},
    )
    assert res.status_code == 400


async def test_broken_file_fails_with_error_and_can_retry(
    client: httpx.AsyncClient, account: Account
) -> None:
    body = await upload(client, account, "broken.pdf", b"%PDF-1.4 this is not really a pdf")
    ws, doc_id = account.workspace_id, body["document"]["id"]
    doc = (
        await client.get(f"/api/workspaces/{ws}/documents/{doc_id}", headers=account.headers)
    ).json()
    assert doc["status"] == "failed"
    assert doc["error"]
    assert doc["attempts"] == 1
    res = await client.post(
        f"/api/workspaces/{ws}/documents/{doc_id}/retry", headers=account.headers
    )
    assert res.status_code == 200
    await drain_inline_jobs()
    doc = (
        await client.get(f"/api/workspaces/{ws}/documents/{doc_id}", headers=account.headers)
    ).json()
    assert doc["status"] == "failed" and doc["attempts"] == 2


async def test_transient_error_marks_retrying_then_failed(
    client: httpx.AsyncClient, account: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def boom(*args: object, **kwargs: object) -> list[list[float]]:
        raise ConnectionError("embedding service unavailable")

    monkeypatch.setattr(pipeline, "embed_documents", boom)
    body = await upload(client, account, "handbook.md", HANDBOOK_MD)
    from uuid import UUID

    from app.db.session import get_sessionmaker

    doc_id = UUID(body["document"]["id"])
    # Not the final attempt: the error is recorded, status goes back to queued, and it re-raises
    # so the worker can retry with backoff.
    with pytest.raises(ConnectionError):
        await pipeline.ingest_document(get_sessionmaker(), doc_id, final_attempt=False)
    doc = (
        await client.get(
            f"/api/workspaces/{account.workspace_id}/documents/{doc_id}", headers=account.headers
        )
    ).json()
    assert doc["status"] == "queued" and doc["stage"] == "retrying"
    assert "embedding service unavailable" in doc["error"]
    status = await pipeline.ingest_document(get_sessionmaker(), doc_id, final_attempt=True)
    assert status.value == "failed"


async def test_reingest_replaces_chunks(client: httpx.AsyncClient, account: Account) -> None:
    body = await upload(client, account, "handbook.md", HANDBOOK_MD)
    ws, doc_id = account.workspace_id, body["document"]["id"]
    before = (
        await client.get(f"/api/workspaces/{ws}/documents/{doc_id}/chunks", headers=account.headers)
    ).json()
    res = await client.post(
        f"/api/workspaces/{ws}/documents/{doc_id}/reingest", headers=account.headers
    )
    assert res.status_code == 200
    await drain_inline_jobs()
    after = (
        await client.get(f"/api/workspaces/{ws}/documents/{doc_id}/chunks", headers=account.headers)
    ).json()
    assert len(after) == len(before)
    assert {c["id"] for c in after}.isdisjoint({c["id"] for c in before})


async def test_url_ingestion(
    client: httpx.AsyncClient, account: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def fake_fetch(url: str, **kwargs: object) -> FetchedUrl:
        return FetchedUrl(url=url, data=API_HTML, kind="html", mime_type="text/html")

    monkeypatch.setattr(pipeline, "fetch_url", fake_fetch)
    ws = account.workspace_id
    res = await client.post(
        f"/api/workspaces/{ws}/documents/url",
        headers=account.headers,
        json={"url": "https://docs.example.com/widget", "collection_id": account.collection_id},
    )
    assert res.status_code == 201
    await drain_inline_jobs()
    doc = (
        await client.get(
            f"/api/workspaces/{ws}/documents/{res.json()['document']['id']}",
            headers=account.headers,
        )
    ).json()
    assert doc["status"] == "ready"
    assert doc["title"] == "Widget API Guide"
    assert "Home | Docs" not in doc["content_text"]  # nav stripped
    again = await client.post(
        f"/api/workspaces/{ws}/documents/url",
        headers=account.headers,
        json={"url": "https://docs.example.com/widget", "collection_id": account.collection_id},
    )
    assert again.json()["duplicate"] is True


async def test_member_cannot_delete_others_document(
    client: httpx.AsyncClient, account: Account
) -> None:
    other = await make_account(client, "Member")
    ws = account.workspace_id
    await client.post(
        f"/api/workspaces/{ws}/members", headers=account.headers, json={"email": other.email}
    )
    body = await upload(client, account, "handbook.md", HANDBOOK_MD)
    doc_id = body["document"]["id"]
    assert (
        await client.delete(f"/api/workspaces/{ws}/documents/{doc_id}", headers=other.headers)
    ).status_code == 403
    assert (
        await client.delete(f"/api/workspaces/{ws}/documents/{doc_id}", headers=account.headers)
    ).status_code == 204


async def test_move_document_between_collections(
    client: httpx.AsyncClient, account: Account
) -> None:
    ws = account.workspace_id
    col = (
        await client.post(
            f"/api/workspaces/{ws}/collections", headers=account.headers, json={"name": "API"}
        )
    ).json()
    body = await upload(client, account, "api.html", API_HTML)
    doc_id = body["document"]["id"]
    res = await client.patch(
        f"/api/workspaces/{ws}/documents/{doc_id}",
        headers=account.headers,
        json={"collection_id": col["id"]},
    )
    assert res.json()["collection_id"] == col["id"]
    search = await client.post(
        f"/api/workspaces/{ws}/search",
        headers=account.headers,
        json={"query": "rate limits", "filters": {"collection_ids": [col["id"]]}},
    )
    assert search.json()["passages"], "chunks must follow their document to the new collection"
