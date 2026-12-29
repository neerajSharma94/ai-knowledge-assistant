from __future__ import annotations

import re
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Cookie, HTTPException, Response, status
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, SessionDep
from app.api.schemas import LoginIn, MeOut, RegisterIn, TokenOut, UserOut, WorkspaceOut
from app.core.config import get_settings
from app.core.security import (
    create_access_token,
    hash_password,
    hash_token,
    new_refresh_token,
    verify_password,
)
from app.db.models import Collection, Membership, RefreshToken, Role, User, Workspace

router = APIRouter(prefix="/api/auth", tags=["auth"])
REFRESH_COOKIE = "footnote_refresh"
# A constant hash used to keep login timing similar for unknown emails.
_DUMMY_HASH = hash_password("timing-equalizer-password")


def slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:100] or "workspace"
    return f"{base}-{uuid.uuid4().hex[:6]}"


async def create_workspace(session: AsyncSession, owner: User, name: str) -> Workspace:
    workspace = Workspace(name=name, slug=slugify(name))
    session.add(workspace)
    await session.flush()
    session.add(Membership(user_id=owner.id, workspace_id=workspace.id, role=Role.owner))
    session.add(
        Collection(workspace_id=workspace.id, name="General", description="Default collection")
    )
    return workspace


async def _issue_tokens(
    session: AsyncSession, response: Response, user: User, family: uuid.UUID | None = None
) -> TokenOut:
    settings = get_settings()
    refresh, digest = new_refresh_token()
    session.add(
        RefreshToken(
            user_id=user.id,
            family_id=family or uuid.uuid4(),
            token_hash=digest,
            expires_at=datetime.now(UTC) + timedelta(days=settings.refresh_token_ttl_days),
        )
    )
    await session.commit()
    response.set_cookie(
        REFRESH_COOKIE,
        refresh,
        max_age=settings.refresh_token_ttl_days * 86400,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="strict",
        path="/api/auth",
    )
    access, expires_in = create_access_token(user.id)
    return TokenOut(access_token=access, expires_in=expires_in)


@router.post("/register", response_model=TokenOut, status_code=status.HTTP_201_CREATED)
async def register(body: RegisterIn, response: Response, session: SessionDep) -> TokenOut:
    user = User(
        email=body.email.lower(), name=body.name.strip(), password_hash=hash_password(body.password)
    )
    session.add(user)
    try:
        await session.flush()
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email exists") from exc
    await create_workspace(
        session, user, body.workspace_name or f"{user.name.split()[0]}'s workspace"
    )
    return await _issue_tokens(session, response, user)


@router.post("/login", response_model=TokenOut)
async def login(body: LoginIn, response: Response, session: SessionDep) -> TokenOut:
    user = await session.scalar(select(User).where(User.email == body.email.lower()))
    if user is None:
        verify_password(body.password, _DUMMY_HASH)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect email or password")
    if not verify_password(body.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect email or password")
    return await _issue_tokens(session, response, user)


@router.post("/refresh", response_model=TokenOut)
async def refresh(
    response: Response,
    session: SessionDep,
    footnote_refresh: str | None = Cookie(default=None),
) -> TokenOut:
    if not footnote_refresh:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "No refresh token")
    token = await session.scalar(
        select(RefreshToken).where(RefreshToken.token_hash == hash_token(footnote_refresh))
    )
    now = datetime.now(UTC)
    if token is None or token.expires_at < now:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Refresh token expired")
    if token.revoked_at is not None:
        # Reuse of a rotated token: assume theft and revoke the whole family.
        await session.execute(
            update(RefreshToken)
            .where(RefreshToken.family_id == token.family_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        await session.commit()
        response.delete_cookie(REFRESH_COOKIE, path="/api/auth")
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Refresh token reuse detected")
    token.revoked_at = now
    user = await session.get(User, token.user_id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "User no longer exists")
    return await _issue_tokens(session, response, user, family=token.family_id)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    response: Response,
    session: SessionDep,
    footnote_refresh: str | None = Cookie(default=None),
) -> Response:
    if footnote_refresh:
        token = await session.scalar(
            select(RefreshToken).where(RefreshToken.token_hash == hash_token(footnote_refresh))
        )
        if token is not None:
            await session.execute(
                update(RefreshToken)
                .where(RefreshToken.family_id == token.family_id, RefreshToken.revoked_at.is_(None))
                .values(revoked_at=datetime.now(UTC))
            )
            await session.commit()
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    response.delete_cookie(REFRESH_COOKIE, path="/api/auth")
    return response


@router.get("/me", response_model=MeOut)
async def me(user: CurrentUser, session: SessionDep) -> MeOut:
    rows = (
        await session.execute(
            select(Workspace, Membership.role)
            .join(Membership, Membership.workspace_id == Workspace.id)
            .where(Membership.user_id == user.id)
            .order_by(Workspace.created_at)
        )
    ).all()
    return MeOut(
        user=UserOut.model_validate(user),
        workspaces=[
            WorkspaceOut(id=w.id, name=w.name, slug=w.slug, role=role, created_at=w.created_at)
            for w, role in rows
        ],
    )
