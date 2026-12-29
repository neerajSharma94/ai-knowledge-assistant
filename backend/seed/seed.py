"""Seed the demo workspace: two users, three collections and the Kestrel Works corpus.

Usage (from backend/):
    python -m seed.seed                    # idempotent; ingests documents inline
    python -m seed.seed --reset            # drop the demo workspace first
    python -m seed.seed --conversations    # also create sample conversations (mock or Claude)
"""

from __future__ import annotations

import argparse
import asyncio
import uuid
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy import select

from app.core.security import hash_password
from app.db.models import (
    Collection,
    Conversation,
    Document,
    Feedback,
    Membership,
    Message,
    MessageRole,
    Role,
    SourceType,
    User,
    Workspace,
)
from app.db.session import dispose_engine, get_sessionmaker
from app.services.ingestion.extract import KIND_MIME, detect_kind
from app.services.ingestion.pipeline import ingest_document
from app.services.ingestion.storage import content_hash, save_upload

CORPUS = Path(__file__).parent / "corpus"
PASSWORD = "demo-password-1"  # noqa: S105 - public demo credential, documented in the README
WORKSPACE_SLUG = "kestrel-works"


@dataclass(frozen=True)
class SeedUser:
    email: str
    name: str
    role: Role


USERS = (
    SeedUser("demo@footnote.dev", "Maya Chen", Role.owner),
    SeedUser("member@footnote.dev", "Leo Okafor", Role.member),
)

COLLECTIONS: dict[str, tuple[str, str, list[str]]] = {
    "People & Policies": (
        "violet",
        "Handbook and travel and expense rules",
        ["employee-handbook.md", "travel-and-expense-policy.docx"],
    ),
    "Engineering": (
        "amber",
        "Onboarding, on-call, incident response and security",
        [
            "engineering-onboarding.docx",
            "oncall-and-incident-response.md",
            "information-security-policy.pdf",
        ],
    ),
    "Product": (
        "emerald",
        "Relay API, plans, data retention and release notes",
        [
            "relay-api-guide.html",
            "plans-and-pricing.md",
            "data-retention-and-privacy.txt",
            "release-notes-2026.md",
        ],
    ),
}

SAMPLE_QUESTIONS = [
    ("How many vacation days do new employees get?", 1),
    ("What is the on-call escalation policy?", 1),
    ("How do I rotate an API key without downtime?", None),
    ("Compare the parental leave policy and the sabbatical policy", 1),
    ("What is the hotel limit in London?", -1),
]


async def _user(session, seed: SeedUser) -> User:  # type: ignore[no-untyped-def]
    user = await session.scalar(select(User).where(User.email == seed.email))
    if user is None:
        user = User(email=seed.email, name=seed.name, password_hash=hash_password(PASSWORD))
        session.add(user)
        await session.flush()
    return user  # type: ignore[no-any-return]


async def seed(*, reset: bool, conversations: bool) -> uuid.UUID:
    sessionmaker = get_sessionmaker()
    async with sessionmaker() as session:
        if reset:
            existing = await session.scalar(
                select(Workspace).where(Workspace.slug == WORKSPACE_SLUG)
            )
            if existing is not None:
                await session.delete(existing)
                await session.commit()

        users = [await _user(session, u) for u in USERS]
        workspace = await session.scalar(select(Workspace).where(Workspace.slug == WORKSPACE_SLUG))
        if workspace is None:
            workspace = Workspace(name="Kestrel Works", slug=WORKSPACE_SLUG)
            session.add(workspace)
            await session.flush()
            for user, spec in zip(users, USERS, strict=True):
                session.add(Membership(user_id=user.id, workspace_id=workspace.id, role=spec.role))
        workspace_id = workspace.id

        pending: list[uuid.UUID] = []
        for name, (color, description, files) in COLLECTIONS.items():
            collection = await session.scalar(
                select(Collection).where(
                    Collection.workspace_id == workspace_id, Collection.name == name
                )
            )
            if collection is None:
                collection = Collection(
                    workspace_id=workspace_id, name=name, description=description, color=color
                )
                session.add(collection)
                await session.flush()
            for filename in files:
                data = (CORPUS / filename).read_bytes()
                digest = content_hash(data)
                exists = await session.scalar(
                    select(Document.id).where(
                        Document.workspace_id == workspace_id, Document.content_hash == digest
                    )
                )
                if exists is not None:
                    continue
                kind = detect_kind(filename, None)
                key = await save_upload(workspace_id, digest, Path(filename).suffix, data)
                doc = Document(
                    workspace_id=workspace_id,
                    collection_id=collection.id,
                    uploaded_by=users[0].id,
                    title=Path(filename).stem,
                    source_type=SourceType.upload,
                    filename=filename,
                    mime_type=KIND_MIME[kind],
                    storage_key=key,
                    content_hash=digest,
                    size_bytes=len(data),
                )
                session.add(doc)
                await session.flush()
                pending.append(doc.id)
        await session.commit()

    for document_id in pending:
        status = await ingest_document(sessionmaker, document_id)
        print(f"  ingested {document_id}: {status.value}")

    if conversations:
        await _sample_conversations(workspace_id, users[0].id)
    return workspace_id


async def _sample_conversations(workspace_id: uuid.UUID, user_id: uuid.UUID) -> None:
    from app.services.rag.engine import AnswerRequest, run_answer

    sessionmaker = get_sessionmaker()
    for question, rating in SAMPLE_QUESTIONS:
        async with sessionmaker() as session:
            conversation = Conversation(workspace_id=workspace_id, user_id=user_id)
            session.add(conversation)
            await session.commit()
            conversation_id = conversation.id
        async for _ in run_answer(
            AnswerRequest(
                workspace_id=workspace_id,
                user_id=user_id,
                conversation_id=conversation_id,
                question=question,
            )
        ):
            pass
        if rating is not None:
            async with sessionmaker() as session:
                answer = await session.scalar(
                    select(Message).where(
                        Message.conversation_id == conversation_id,
                        Message.role == MessageRole.assistant,
                    )
                )
                if answer is not None:
                    comment = (
                        "Cited the exact section, thanks!"
                        if rating > 0
                        else ("Should mention the high-cost city rate more prominently.")
                    )
                    session.add(
                        Feedback(
                            message_id=answer.id, user_id=user_id, rating=rating, comment=comment
                        )
                    )
                    await session.commit()
        print(f"  asked: {question}")


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reset", action="store_true")
    parser.add_argument("--conversations", action="store_true")
    args = parser.parse_args()
    try:
        workspace_id = await seed(reset=args.reset, conversations=args.conversations)
    finally:
        await dispose_engine()
    print(f"Seeded workspace {workspace_id}. Log in as demo@footnote.dev / {PASSWORD}")


if __name__ == "__main__":
    asyncio.run(main())
