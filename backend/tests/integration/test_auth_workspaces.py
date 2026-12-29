from __future__ import annotations

import httpx

from tests.integration.conftest import Account, make_account


async def test_register_login_me(client: httpx.AsyncClient) -> None:
    res = await client.post(
        "/api/auth/register",
        json={"email": "Grace@Example.com", "name": "Grace Hopper", "password": "longpassword1"},
    )
    assert res.status_code == 201
    assert "footnote_refresh" in res.cookies
    dup = await client.post(
        "/api/auth/register",
        json={"email": "grace@example.com", "name": "G", "password": "longpassword1"},
    )
    assert dup.status_code == 409

    bad = await client.post(
        "/api/auth/login", json={"email": "grace@example.com", "password": "wrong-password"}
    )
    assert bad.status_code == 401
    ok = await client.post(
        "/api/auth/login", json={"email": "grace@example.com", "password": "longpassword1"}
    )
    assert ok.status_code == 200
    me = await client.get(
        "/api/auth/me", headers={"Authorization": f"Bearer {ok.json()['access_token']}"}
    )
    body = me.json()
    assert body["user"]["email"] == "grace@example.com"
    assert body["workspaces"][0]["role"] == "owner"


async def test_unauthenticated_and_bad_token(client: httpx.AsyncClient) -> None:
    assert (await client.get("/api/auth/me")).status_code == 401
    res = await client.get("/api/auth/me", headers={"Authorization": "Bearer nonsense"})
    assert res.status_code == 401


async def test_refresh_rotation_and_reuse_detection(client: httpx.AsyncClient) -> None:
    await client.post(
        "/api/auth/register",
        json={"email": "r@example.com", "name": "R", "password": "longpassword1"},
    )
    first = client.cookies.get("footnote_refresh")
    assert first
    res = await client.post("/api/auth/refresh")
    assert res.status_code == 200
    second = client.cookies.get("footnote_refresh")
    assert second and second != first

    # Replaying the rotated (old) token revokes the whole family...
    client.cookies.set("footnote_refresh", first, path="/api/auth")
    assert (await client.post("/api/auth/refresh")).status_code == 401
    # ...including the newest token.
    client.cookies.set("footnote_refresh", second, path="/api/auth")
    assert (await client.post("/api/auth/refresh")).status_code == 401


async def test_logout_revokes_refresh(client: httpx.AsyncClient) -> None:
    await client.post(
        "/api/auth/register",
        json={"email": "l@example.com", "name": "L", "password": "longpassword1"},
    )
    token = client.cookies.get("footnote_refresh")
    assert (await client.post("/api/auth/logout")).status_code == 204
    client.cookies.set("footnote_refresh", token or "", path="/api/auth")
    assert (await client.post("/api/auth/refresh")).status_code == 401


async def test_workspace_isolation_and_roles(client: httpx.AsyncClient, account: Account) -> None:
    other = await make_account(client, "Other Person")
    ws = account.workspace_id
    # Non-members can't see the workspace at all.
    res = await client.get(f"/api/workspaces/{ws}/documents", headers=other.headers)
    assert res.status_code == 404

    # Owner adds the other user as a member.
    res = await client.post(
        f"/api/workspaces/{ws}/members", headers=account.headers, json={"email": other.email}
    )
    assert res.status_code == 201 and res.json()["role"] == "member"
    assert (
        await client.post(
            f"/api/workspaces/{ws}/members", headers=account.headers, json={"email": other.email}
        )
    ).status_code == 409
    assert (
        await client.get(f"/api/workspaces/{ws}/documents", headers=other.headers)
    ).status_code == 200

    # Members can't see usage analytics or manage members.
    assert (
        await client.get(f"/api/workspaces/{ws}/usage", headers=other.headers)
    ).status_code == 403
    res = await client.post(
        f"/api/workspaces/{ws}/members", headers=other.headers, json={"email": account.email}
    )
    assert res.status_code == 403

    # The last owner can't be demoted or removed.
    res = await client.patch(
        f"/api/workspaces/{ws}/members/{account.user_id}",
        headers=account.headers,
        json={"role": "member"},
    )
    assert res.status_code == 400
    # Promote the other user, then demotion works.
    await client.patch(
        f"/api/workspaces/{ws}/members/{other.user_id}",
        headers=account.headers,
        json={"role": "owner"},
    )
    res = await client.patch(
        f"/api/workspaces/{ws}/members/{account.user_id}",
        headers=other.headers,
        json={"role": "member"},
    )
    assert res.status_code == 200
    members = (await client.get(f"/api/workspaces/{ws}/members", headers=other.headers)).json()
    assert {m["role"] for m in members} == {"owner", "member"}


async def test_collections_crud(client: httpx.AsyncClient, account: Account) -> None:
    ws = account.workspace_id
    res = await client.post(
        f"/api/workspaces/{ws}/collections",
        headers=account.headers,
        json={"name": "Engineering", "description": "Runbooks"},
    )
    assert res.status_code == 201
    cid = res.json()["id"]
    assert (
        await client.post(
            f"/api/workspaces/{ws}/collections",
            headers=account.headers,
            json={"name": "Engineering"},
        )
    ).status_code == 409
    res = await client.patch(
        f"/api/workspaces/{ws}/collections/{cid}", headers=account.headers, json={"color": "teal"}
    )
    assert res.json()["color"] == "teal"
    listing = (
        await client.get(f"/api/workspaces/{ws}/collections", headers=account.headers)
    ).json()
    assert [c["name"] for c in listing] == ["General", "Engineering"]
    assert (
        await client.delete(f"/api/workspaces/{ws}/collections/{cid}", headers=account.headers)
    ).status_code == 204
    # Can't delete the last collection.
    assert (
        await client.delete(
            f"/api/workspaces/{ws}/collections/{account.collection_id}", headers=account.headers
        )
    ).status_code == 400


async def test_create_and_rename_workspace(client: httpx.AsyncClient, account: Account) -> None:
    res = await client.post("/api/workspaces", headers=account.headers, json={"name": "Second"})
    assert res.status_code == 201
    wid = res.json()["id"]
    res = await client.patch(
        f"/api/workspaces/{wid}", headers=account.headers, json={"name": "Renamed"}
    )
    assert res.json()["name"] == "Renamed"
    me = (await client.get("/api/auth/me", headers=account.headers)).json()
    assert len(me["workspaces"]) == 2


async def test_meta_reports_demo_mode(client: httpx.AsyncClient) -> None:
    body = (await client.get("/api/meta")).json()
    assert body["demo_mode"] is True
    assert "claude-sonnet-5-6" in body["models"]
    assert (await client.get("/api/health")).json() == {"status": "ok"}
