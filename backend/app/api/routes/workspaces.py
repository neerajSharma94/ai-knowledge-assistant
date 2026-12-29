from __future__ import annotations

import uuid

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.api.deps import CurrentUser, MemberCtx, OwnerCtx, SessionDep
from app.api.routes.auth import create_workspace
from app.api.schemas import (
    CollectionIn,
    CollectionOut,
    CollectionPatch,
    MemberIn,
    MemberOut,
    MemberRoleIn,
    WorkspaceIn,
    WorkspaceOut,
)
from app.db.models import Collection, Document, Membership, Role, User

router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])


@router.post("", response_model=WorkspaceOut, status_code=status.HTTP_201_CREATED)
async def create(body: WorkspaceIn, user: CurrentUser, session: SessionDep) -> WorkspaceOut:
    workspace = await create_workspace(session, user, body.name)
    await session.commit()
    return WorkspaceOut(
        id=workspace.id,
        name=workspace.name,
        slug=workspace.slug,
        role=Role.owner,
        created_at=workspace.created_at,
    )


@router.patch("/{workspace_id}", response_model=WorkspaceOut)
async def rename(body: WorkspaceIn, ctx: OwnerCtx, session: SessionDep) -> WorkspaceOut:
    ctx.workspace.name = body.name
    await session.commit()
    w = ctx.workspace
    return WorkspaceOut(id=w.id, name=w.name, slug=w.slug, role=ctx.role, created_at=w.created_at)


# ---------------------------------------------------------------- members
@router.get("/{workspace_id}/members", response_model=list[MemberOut])
async def list_members(ctx: MemberCtx, session: SessionDep) -> list[MemberOut]:
    rows = (
        await session.execute(
            select(User, Membership)
            .join(Membership, Membership.user_id == User.id)
            .where(Membership.workspace_id == ctx.id)
            .order_by(Membership.created_at)
        )
    ).all()
    return [
        MemberOut(user_id=u.id, email=u.email, name=u.name, role=m.role, joined_at=m.created_at)
        for u, m in rows
    ]


@router.post("/{workspace_id}/members", response_model=MemberOut, status_code=201)
async def add_member(body: MemberIn, ctx: OwnerCtx, session: SessionDep) -> MemberOut:
    user = await session.scalar(select(User).where(User.email == body.email.lower()))
    if user is None:
        raise HTTPException(404, "No account with that email - ask them to sign up first")
    membership = Membership(user_id=user.id, workspace_id=ctx.id, role=body.role)
    session.add(membership)
    try:
        await session.commit()
    except IntegrityError as exc:
        raise HTTPException(409, "Already a member") from exc
    return MemberOut(
        user_id=user.id,
        email=user.email,
        name=user.name,
        role=body.role,
        joined_at=membership.created_at,
    )


async def _owner_count(session: SessionDep, workspace_id: uuid.UUID) -> int:
    return int(
        await session.scalar(
            select(func.count()).where(
                Membership.workspace_id == workspace_id, Membership.role == Role.owner
            )
        )
        or 0
    )


@router.patch("/{workspace_id}/members/{user_id}", response_model=MemberOut)
async def change_role(
    user_id: uuid.UUID, body: MemberRoleIn, ctx: OwnerCtx, session: SessionDep
) -> MemberOut:
    membership = await session.get(Membership, (user_id, ctx.id))
    if membership is None:
        raise HTTPException(404, "Member not found")
    demoting = membership.role == Role.owner and body.role != Role.owner
    if demoting and await _owner_count(session, ctx.id) <= 1:
        raise HTTPException(400, "A workspace needs at least one owner")
    membership.role = body.role
    await session.commit()
    user = await session.get(User, user_id)
    assert user is not None
    return MemberOut(
        user_id=user.id,
        email=user.email,
        name=user.name,
        role=membership.role,
        joined_at=membership.created_at,
    )


@router.delete("/{workspace_id}/members/{user_id}", status_code=204)
async def remove_member(user_id: uuid.UUID, ctx: OwnerCtx, session: SessionDep) -> None:
    membership = await session.get(Membership, (user_id, ctx.id))
    if membership is None:
        raise HTTPException(404, "Member not found")
    if membership.role == Role.owner and await _owner_count(session, ctx.id) <= 1:
        raise HTTPException(400, "A workspace needs at least one owner")
    await session.delete(membership)
    await session.commit()


# ---------------------------------------------------------------- collections
@router.get("/{workspace_id}/collections", response_model=list[CollectionOut])
async def list_collections(ctx: MemberCtx, session: SessionDep) -> list[CollectionOut]:
    counts = (
        select(Document.collection_id, func.count().label("n"))
        .where(Document.workspace_id == ctx.id)
        .group_by(Document.collection_id)
        .subquery()
    )
    rows = (
        await session.execute(
            select(Collection, func.coalesce(counts.c.n, 0))
            .outerjoin(counts, counts.c.collection_id == Collection.id)
            .where(Collection.workspace_id == ctx.id)
            .order_by(Collection.created_at)
        )
    ).all()
    out = []
    for collection, n in rows:
        item = CollectionOut.model_validate(collection)
        item.document_count = int(n)
        out.append(item)
    return out


@router.post("/{workspace_id}/collections", response_model=CollectionOut, status_code=201)
async def create_collection(
    body: CollectionIn, ctx: MemberCtx, session: SessionDep
) -> CollectionOut:
    collection = Collection(workspace_id=ctx.id, **body.model_dump())
    session.add(collection)
    try:
        await session.commit()
    except IntegrityError as exc:
        raise HTTPException(409, "A collection with this name exists") from exc
    return CollectionOut.model_validate(collection)


@router.patch("/{workspace_id}/collections/{collection_id}", response_model=CollectionOut)
async def update_collection(
    collection_id: uuid.UUID, body: CollectionPatch, ctx: MemberCtx, session: SessionDep
) -> CollectionOut:
    collection = await session.get(Collection, collection_id)
    if collection is None or collection.workspace_id != ctx.id:
        raise HTTPException(404, "Collection not found")
    for key, value in body.model_dump(exclude_none=True).items():
        setattr(collection, key, value)
    try:
        await session.commit()
    except IntegrityError as exc:
        raise HTTPException(409, "A collection with this name exists") from exc
    return CollectionOut.model_validate(collection)


@router.delete("/{workspace_id}/collections/{collection_id}", status_code=204)
async def delete_collection(collection_id: uuid.UUID, ctx: OwnerCtx, session: SessionDep) -> None:
    collection = await session.get(Collection, collection_id)
    if collection is None or collection.workspace_id != ctx.id:
        raise HTTPException(404, "Collection not found")
    remaining = await session.scalar(select(func.count()).where(Collection.workspace_id == ctx.id))
    if (remaining or 0) <= 1:
        raise HTTPException(400, "A workspace needs at least one collection")
    await session.delete(collection)
    await session.commit()
