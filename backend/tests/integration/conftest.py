from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import asyncpg
import httpx
import pytest
from alembic.config import Config
from sqlalchemy import text

from alembic import command
from app.core.config import get_settings
from app.db.session import dispose_engine, get_engine
from app.main import create_app
from app.services.queue import drain_inline_jobs

BACKEND_DIR = Path(__file__).resolve().parents[2]
pytestmark = pytest.mark.integration


async def _ensure_database(url: str) -> None:
    dsn = url.replace("postgresql+asyncpg://", "postgresql://")
    base, name = dsn.rsplit("/", 1)
    conn = await asyncpg.connect(f"{base}/postgres")
    try:
        exists = await conn.fetchval("SELECT 1 FROM pg_database WHERE datname = $1", name)
        if not exists:
            await conn.execute(f'CREATE DATABASE "{name}"')
    finally:
        await conn.close()


@pytest.fixture(scope="session", autouse=True)
async def database() -> AsyncIterator[None]:
    url = get_settings().database_url
    await _ensure_database(url)
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    # Exercise the real migrations (down + up) rather than metadata.create_all().
    await asyncio.to_thread(command.downgrade, cfg, "base")
    await asyncio.to_thread(command.upgrade, cfg, "head")
    yield
    await dispose_engine()


TABLES = (
    "usage_events, feedback, messages, conversations, chunks, documents, collections, "
    "refresh_tokens, memberships, workspaces, users"
)


@pytest.fixture(autouse=True)
async def clean_tables(database: None) -> AsyncIterator[None]:
    yield
    await drain_inline_jobs()
    async with get_engine().begin() as conn:
        await conn.execute(text(f"TRUNCATE {TABLES} CASCADE"))


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=create_app())
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


@dataclass
class Account:
    token: str
    user_id: str
    workspace_id: str
    collection_id: str
    email: str

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"}


async def make_account(client: httpx.AsyncClient, name: str = "Ada Lovelace") -> Account:
    email = f"{uuid.uuid4().hex[:8]}@example.com"
    res = await client.post(
        "/api/auth/register", json={"email": email, "name": name, "password": "correct-horse-1"}
    )
    assert res.status_code == 201, res.text
    token = res.json()["access_token"]
    me = (await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})).json()
    ws = me["workspaces"][0]["id"]
    cols = (
        await client.get(
            f"/api/workspaces/{ws}/collections", headers={"Authorization": f"Bearer {token}"}
        )
    ).json()
    return Account(token, me["user"]["id"], ws, cols[0]["id"], email)


@pytest.fixture
async def account(client: httpx.AsyncClient) -> Account:
    return await make_account(client)


async def upload(
    client: httpx.AsyncClient,
    account: Account,
    filename: str,
    content: bytes,
    collection_id: str | None = None,
) -> dict[str, Any]:
    res = await client.post(
        f"/api/workspaces/{account.workspace_id}/documents",
        headers=account.headers,
        data={"collection_id": collection_id or account.collection_id},
        files={"file": (filename, content)},
    )
    assert res.status_code in (200, 201), res.text
    await drain_inline_jobs()
    body: dict[str, Any] = res.json()
    return body


def parse_sse(body: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    for block in body.replace("\r\n", "\n").split("\n\n"):
        name, data = None, []
        for line in block.splitlines():
            if line.startswith("event:"):
                name = line[6:].strip()
            elif line.startswith("data:"):
                data.append(line[5:].strip())
        if name and data:
            events.append((name, json.loads("\n".join(data))))
    return events


async def ask(
    client: httpx.AsyncClient,
    account: Account,
    conversation_id: str,
    content: str,
    **extra: Any,
) -> list[tuple[str, dict[str, Any]]]:
    res = await client.post(
        f"/api/workspaces/{account.workspace_id}/conversations/{conversation_id}/messages",
        headers=account.headers,
        json={"content": content, **extra},
    )
    assert res.status_code == 200, res.text
    return parse_sse(res.text)


async def new_conversation(client: httpx.AsyncClient, account: Account) -> str:
    res = await client.post(
        f"/api/workspaces/{account.workspace_id}/conversations", headers=account.headers
    )
    assert res.status_code == 201
    return str(res.json()["id"])
