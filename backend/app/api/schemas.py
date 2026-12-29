"""Request/response models (the public API contract)."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, HttpUrl

from app.db.models import DocumentStatus, Role, SourceType


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------- auth
class RegisterIn(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=8, max_length=200)
    workspace_name: str | None = Field(default=None, max_length=120)


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class TokenOut(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"  # noqa: S105
    expires_in: int


class UserOut(ORM):
    id: uuid.UUID
    email: str
    name: str


class WorkspaceOut(ORM):
    id: uuid.UUID
    name: str
    slug: str
    role: Role
    created_at: datetime


class MeOut(BaseModel):
    user: UserOut
    workspaces: list[WorkspaceOut]


# ---------------------------------------------------------------- workspaces
class WorkspaceIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class MemberOut(BaseModel):
    user_id: uuid.UUID
    email: str
    name: str
    role: Role
    joined_at: datetime


class MemberIn(BaseModel):
    email: EmailStr
    role: Role = Role.member


class MemberRoleIn(BaseModel):
    role: Role


# ---------------------------------------------------------------- collections
class CollectionIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    color: str = Field(default="indigo", max_length=16)


class CollectionPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    color: str | None = Field(default=None, max_length=16)


class CollectionOut(ORM):
    id: uuid.UUID
    name: str
    description: str
    color: str
    created_at: datetime
    document_count: int = 0


# ---------------------------------------------------------------- documents
class DocumentOut(ORM):
    id: uuid.UUID
    collection_id: uuid.UUID
    title: str
    source_type: SourceType
    filename: str | None
    source_url: str | None
    mime_type: str
    size_bytes: int
    status: DocumentStatus
    stage: str
    progress: int
    attempts: int
    error: str | None
    chunk_count: int
    page_count: int | None
    token_count: int
    created_at: datetime
    updated_at: datetime
    processed_at: datetime | None
    uploaded_by: uuid.UUID | None


class DocumentDetailOut(DocumentOut):
    content_text: str | None


class UploadResult(BaseModel):
    document: DocumentOut
    duplicate: bool = False


class UrlIn(BaseModel):
    url: HttpUrl
    collection_id: uuid.UUID
    title: str | None = Field(default=None, max_length=300)


class DocumentPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    collection_id: uuid.UUID | None = None


class ChunkOut(ORM):
    id: uuid.UUID
    ord: int
    text: str
    heading_path: str
    page_start: int | None
    page_end: int | None
    char_start: int
    char_end: int
    token_count: int


# ---------------------------------------------------------------- search
class Filters(BaseModel):
    collection_ids: list[uuid.UUID] = Field(default_factory=list)
    document_ids: list[uuid.UUID] = Field(default_factory=list)
    date_from: datetime | None = None
    date_to: datetime | None = None

    def as_dict(self) -> dict[str, Any] | None:
        data = self.model_dump(mode="json", exclude_none=True)
        data = {k: v for k, v in data.items() if v}
        return data or None


class SearchIn(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    filters: Filters = Field(default_factory=Filters)
    mode: Literal["hybrid", "vector", "fts"] = "hybrid"
    rerank: bool | None = None
    top_k: int = Field(default=8, ge=1, le=30)


# ---------------------------------------------------------------- conversations
class ConversationOut(ORM):
    id: uuid.UUID
    title: str
    created_at: datetime
    updated_at: datetime
    share_token: str | None
    message_count: int = 0


class ConversationDetailOut(ConversationOut):
    messages: list[dict[str, Any]]


class ConversationPatch(BaseModel):
    title: str = Field(min_length=1, max_length=200)


class AskIn(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    filters: Filters = Field(default_factory=Filters)
    model: str | None = None


class RegenerateIn(BaseModel):
    model: str | None = None


class ShareOut(BaseModel):
    share_token: str
    url: str


class FeedbackIn(BaseModel):
    rating: Literal[-1, 1]
    comment: str | None = Field(default=None, max_length=2000)


class FeedbackOut(ORM):
    message_id: uuid.UUID
    rating: int
    comment: str | None


class SharedConversationOut(BaseModel):
    title: str
    shared_at: datetime | None
    workspace_name: str
    messages: list[dict[str, Any]]


# ---------------------------------------------------------------- usage
class UsageTotals(BaseModel):
    cost_usd: Decimal
    input_tokens: int
    output_tokens: int
    cache_read_tokens: int
    cache_write_tokens: int
    llm_calls: int
    answers: int
    refusals: int
    avg_latency_ms: int | None
    thumbs_up: int
    thumbs_down: int
    cache_hit_rate: float | None


class UsageOut(BaseModel):
    days: int
    totals: UsageTotals
    daily: list[dict[str, Any]]
    by_model: list[dict[str, Any]]
    by_kind: list[dict[str, Any]]
    by_user: list[dict[str, Any]]
    recent: list[dict[str, Any]]
    feedback: list[dict[str, Any]]
