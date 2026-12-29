from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import TokenError, decode_access_token
from app.db.models import Membership, Role, User, Workspace
from app.db.session import get_session

SessionDep = Annotated[AsyncSession, Depends(get_session)]
_bearer = HTTPBearer(auto_error=False)


async def current_user(
    session: SessionDep,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> User:
    if credentials is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
    try:
        user_id = decode_access_token(credentials.credentials)
    except TokenError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired token") from exc
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "User no longer exists")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


@dataclass(slots=True)
class WorkspaceContext:
    workspace: Workspace
    user: User
    role: Role

    @property
    def id(self) -> uuid.UUID:
        return self.workspace.id

    @property
    def is_owner(self) -> bool:
        return self.role == Role.owner


async def workspace_member(
    workspace_id: uuid.UUID, session: SessionDep, user: CurrentUser
) -> WorkspaceContext:
    row = (
        await session.execute(
            select(Workspace, Membership.role)
            .join(Membership, Membership.workspace_id == Workspace.id)
            .where(Workspace.id == workspace_id, Membership.user_id == user.id)
        )
    ).first()
    if row is None:
        # 404 rather than 403: don't reveal that the workspace exists.
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Workspace not found")
    return WorkspaceContext(workspace=row[0], user=user, role=row[1])


async def workspace_owner(
    ctx: Annotated[WorkspaceContext, Depends(workspace_member)],
) -> WorkspaceContext:
    if not ctx.is_owner:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only workspace owners can do this")
    return ctx


MemberCtx = Annotated[WorkspaceContext, Depends(workspace_member)]
OwnerCtx = Annotated[WorkspaceContext, Depends(workspace_owner)]
