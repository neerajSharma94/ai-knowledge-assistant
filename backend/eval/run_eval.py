"""Evaluation harness: retrieval quality, grounding-gate accuracy and answer/citation checks.

Ingests the seed corpus into a throwaway workspace using the production pipeline (real local
embeddings + reranker unless configured otherwise), then:

1. **Retrieval** - for each retrieval mode (full-text only, vector only, hybrid RRF, hybrid +
   rerank) computes recall@k and MRR@10 over the labeled questions. A passage is relevant when it
   comes from the labeled document and contains every evidence phrase.
2. **Grounding gate** - how often unanswerable questions are refused before reaching the LLM,
   and how often answerable ones are wrongly refused.
3. **Answers** - runs the full answer engine (mock LLM without ANTHROPIC_API_KEY, Claude with
   it) and checks that citations are exact quotes of stored passages, that answers cite a
   relevant passage, and that unanswerable questions are declined.
4. **Faithfulness (optional, ``--judge``)** - asks Claude to grade whether each answer is fully
   supported by the passages it cites. Requires ANTHROPIC_API_KEY.

Usage (from backend/, with Postgres running):
    python -m eval.run_eval [--judge] [--keep]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import statistics
import time
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import yaml
from sqlalchemy import func, select

from app.core.config import get_settings
from app.db.models import (
    Chunk,
    Collection,
    Conversation,
    Document,
    Membership,
    Role,
    SourceType,
    User,
    Workspace,
)
from app.db.session import dispose_engine, get_sessionmaker
from app.services.ingestion.extract import KIND_MIME, detect_kind
from app.services.ingestion.pipeline import ingest_document
from app.services.ingestion.storage import content_hash, save_upload
from app.services.llm import get_llm
from app.services.rag.engine import AnswerRequest, run_answer
from app.services.rag.retrieval import Passage, RetrievalMode, retrieve

HERE = Path(__file__).parent
CORPUS = HERE.parent / "seed" / "corpus"
KS = (1, 3, 5, 10)
MODES: list[tuple[str, RetrievalMode, bool]] = [
    ("Full-text only (Postgres FTS)", "fts", False),
    ("Vector only (pgvector, bge-small)", "vector", False),
    ("Hybrid (RRF)", "hybrid", False),
    ("Hybrid (RRF) + cross-encoder rerank", "hybrid", True),
]


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", text).lower()


@dataclass
class Target:
    doc: str
    evidence: list[str]

    def matches(self, passage: Passage, filenames: dict[uuid.UUID, str]) -> bool:
        if filenames.get(passage.document_id) != self.doc:
            return False
        body = _norm(passage.text)
        return all(_norm(e) in body for e in self.evidence)


@dataclass
class Question:
    id: str
    question: str
    targets: list[Target] = field(default_factory=list)
    unanswerable: bool = False


def load_questions() -> list[Question]:
    raw = yaml.safe_load((HERE / "questions.yaml").read_text())["questions"]
    return [
        Question(
            id=q["id"],
            question=q["question"],
            targets=[Target(t["doc"], t["evidence"]) for t in q.get("targets", [])],
            unanswerable=bool(q.get("unanswerable", False)),
        )
        for q in raw
    ]


async def build_workspace() -> tuple[uuid.UUID, uuid.UUID, dict[uuid.UUID, str]]:
    sessionmaker = get_sessionmaker()
    async with sessionmaker() as session:
        user = User(
            email=f"eval-{uuid.uuid4().hex[:8]}@footnote.invalid",
            name="Evaluator",
            password_hash="!",  # noqa: S106 - cannot log in
        )
        workspace = Workspace(name="Evaluation", slug=f"eval-{uuid.uuid4().hex[:10]}")
        session.add_all([user, workspace])
        await session.flush()
        session.add(Membership(user_id=user.id, workspace_id=workspace.id, role=Role.owner))
        collection = Collection(workspace_id=workspace.id, name="Corpus")
        session.add(collection)
        await session.flush()
        docs: dict[uuid.UUID, str] = {}
        for path in sorted(CORPUS.iterdir()):
            data = path.read_bytes()
            digest = content_hash(data)
            key = await save_upload(workspace.id, digest, path.suffix, data)
            doc = Document(
                workspace_id=workspace.id,
                collection_id=collection.id,
                title=path.stem,
                source_type=SourceType.upload,
                filename=path.name,
                mime_type=KIND_MIME[detect_kind(path.name, None)],
                storage_key=key,
                content_hash=digest,
                size_bytes=len(data),
            )
            session.add(doc)
            await session.flush()
            docs[doc.id] = path.name
        await session.commit()
        workspace_id, user_id = workspace.id, user.id
    for document_id in docs:
        await ingest_document(sessionmaker, document_id)
    return workspace_id, user_id, docs


def first_relevant_rank(
    passages: list[Passage], target: Target, filenames: dict[uuid.UUID, str]
) -> int | None:
    for rank, passage in enumerate(passages, start=1):
        if target.matches(passage, filenames):
            return rank
    return None


async def eval_retrieval(
    workspace_id: uuid.UUID, questions: list[Question], filenames: dict[uuid.UUID, str]
) -> tuple[list[dict[str, Any]], dict[str, dict[str, float | None]]]:
    rows: list[dict[str, Any]] = []
    gate_scores: dict[str, dict[str, float | None]] = {}
    sessionmaker = get_sessionmaker()
    single = [q for q in questions if len(q.targets) == 1]
    multi = [q for q in questions if len(q.targets) > 1]
    for label, mode, rerank in MODES:
        ranks: list[int | None] = []
        coverage5: list[float] = []
        latencies: list[int] = []
        async with sessionmaker() as session:
            for q in single + multi:
                started = time.perf_counter()
                result = await retrieve(
                    session,
                    workspace_id,
                    q.question,
                    top_k=10,
                    mode=mode,
                    rerank=rerank,
                )
                latencies.append(int((time.perf_counter() - started) * 1000))
                if mode == "hybrid" and rerank:
                    gate_scores[q.id] = {
                        "rerank": result.best_rerank,
                        "sim": result.best_similarity,
                    }
                if len(q.targets) == 1:
                    ranks.append(first_relevant_rank(result.passages, q.targets[0], filenames))
                else:
                    top5 = result.passages[:5]
                    coverage5.append(
                        sum(1 for t in q.targets if first_relevant_rank(top5, t, filenames))
                        / len(q.targets)
                    )
            for q in [q for q in questions if q.unanswerable]:
                if mode == "hybrid" and rerank:
                    result = await retrieve(
                        session, workspace_id, q.question, mode=mode, rerank=True
                    )
                    gate_scores[q.id] = {
                        "rerank": result.best_rerank,
                        "sim": result.best_similarity,
                    }
        row: dict[str, Any] = {"mode": label}
        for k in KS:
            row[f"recall@{k}"] = sum(1 for r in ranks if r is not None and r <= k) / len(ranks)
        row["mrr@10"] = sum(1 / r for r in ranks if r is not None and r <= 10) / len(ranks)
        row["multi_coverage@5"] = statistics.mean(coverage5) if coverage5 else None
        row["p50_ms"] = int(statistics.median(latencies))
        rows.append(row)
    return rows, gate_scores


async def eval_answers(
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    questions: list[Question],
    filenames: dict[uuid.UUID, str],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    sessionmaker = get_sessionmaker()
    records: list[dict[str, Any]] = []
    for q in questions:
        async with sessionmaker() as session:
            conversation = Conversation(workspace_id=workspace_id, user_id=user_id)
            session.add(conversation)
            await session.commit()
            conversation_id = conversation.id
        final: dict[str, Any] = {}
        async for event in run_answer(
            AnswerRequest(
                workspace_id=workspace_id,
                user_id=user_id,
                conversation_id=conversation_id,
                question=q.question,
            )
        ):
            if event["event"] == "done":
                final = event["data"]["message"]
        records.append({"question": q, "message": final})

    async with sessionmaker() as session:
        chunk_ids = {
            uuid.UUID(c["chunk_id"]) for r in records for c in r["message"].get("citations", [])
        }
        chunks = {
            c.id: c for c in await session.scalars(select(Chunk).where(Chunk.id.in_(chunk_ids)))
        }

    answerable = [r for r in records if not r["question"].unanswerable]
    unanswerable = [r for r in records if r["question"].unanswerable]
    exact, total_citations, supported, multi_ok, multi_total = 0, 0, 0, 0, 0
    for r in records:
        for c in r["message"].get("citations", []):
            total_citations += 1
            chunk = chunks.get(uuid.UUID(c["chunk_id"]))
            if chunk is not None and _norm(c["cited_text"]) in _norm(chunk.text):
                exact += 1
    for r in answerable:
        question: Question = r["question"]
        cited = [chunks.get(uuid.UUID(c["chunk_id"])) for c in r["message"].get("citations", [])]
        passages = [
            Passage(
                chunk_id=ch.id,
                document_id=ch.document_id,
                document_title="",
                collection_name="",
                heading_path=ch.heading_path,
                text=ch.text,
                ord=ch.ord,
                page_start=ch.page_start,
                char_start=ch.char_start,
                char_end=ch.char_end,
            )
            for ch in cited
            if ch is not None
        ]
        hits = [any(t.matches(p, filenames) for p in passages) for t in question.targets]
        if any(hits):
            supported += 1
        if len(question.targets) > 1:
            multi_total += 1
            multi_ok += int(all(hits))

    summary = {
        "answered_with_relevant_citation": supported / len(answerable),
        "answerable_answered": sum(r["message"].get("status") == "complete" for r in answerable)
        / len(answerable),
        "unanswerable_declined": sum(
            r["message"].get("status") == "refused"
            or "couldn't find" in r["message"].get("content", "").lower()
            for r in unanswerable
        )
        / max(1, len(unanswerable)),
        "gate_refused_unanswerable": sum(
            r["message"].get("model") == "grounding-gate" for r in unanswerable
        )
        / max(1, len(unanswerable)),
        "gate_false_refusals": sum(
            r["message"].get("model") == "grounding-gate" for r in answerable
        )
        / len(answerable),
        "citation_exact_quote_rate": exact / total_citations if total_citations else None,
        "multi_part_all_parts_cited": multi_ok / multi_total if multi_total else None,
        "avg_citations_per_answer": total_citations / max(1, len(answerable)),
        "tool_calls": sum(len(r["message"].get("tool_steps", [])) for r in records),
        "cost_usd": str(sum(float(r["message"].get("cost_usd", 0)) for r in records)),
    }
    return summary, records


JUDGE_PROMPT = """You are grading a retrieval-augmented answer for faithfulness.
Given the cited passages and the answer, decide whether every factual claim in the answer is
supported by the passages. Ignore style. Reply as JSON only."""


async def judge_faithfulness(records: list[dict[str, Any]], chunk_text: dict[str, str]) -> float:
    import anthropic

    settings = get_settings()
    client = anthropic.AsyncAnthropic()
    schema = {
        "type": "object",
        "properties": {
            "supported": {"type": "boolean"},
            "unsupported_claims": {"type": "array", "items": {"type": "string"}},
        },
        "required": ["supported", "unsupported_claims"],
        "additionalProperties": False,
    }
    verdicts: list[bool] = []
    for r in records:
        message = r["message"]
        if r["question"].unanswerable or message.get("status") != "complete":
            continue
        passages = "\n\n".join(
            f"[{c['n']}] {chunk_text.get(c['chunk_id'], '')}" for c in message.get("citations", [])
        )
        response = await client.messages.create(
            model=settings.answer_model,
            max_tokens=2048,
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema}},
            system=JUDGE_PROMPT,
            messages=[
                {
                    "role": "user",
                    "content": f"<passages>\n{passages}\n</passages>\n"
                    f"<answer>\n{message['content']}\n</answer>",
                }
            ],
        )
        if response.stop_reason != "end_turn":
            continue
        text = next((b.text for b in response.content if b.type == "text"), "{}")
        verdicts.append(bool(json.loads(text).get("supported")))
    return sum(verdicts) / len(verdicts) if verdicts else 0.0


def to_markdown(report: dict[str, Any]) -> str:
    meta = report["meta"]
    lines = [
        f"Measured {meta['date']} on {meta['questions']} labeled questions "
        f"({meta['answerable']} answerable incl. {meta['multi']} multi-part, "
        f"{meta['unanswerable']} unanswerable) over {meta['documents']} documents / "
        f"{meta['chunks']} chunks. Embeddings: `{meta['embedding_model']}`; reranker: "
        f"`{meta['rerank_model']}`; answer model: `{meta['answer_model']}`.",
        "",
        "| Retrieval mode | Recall@1 | Recall@3 | Recall@5 | Recall@10 | MRR@10 | Multi-part coverage@5 | p50 latency |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for row in report["retrieval"]:
        cov = row["multi_coverage@5"]
        lines.append(
            f"| {row['mode']} | {row['recall@1']:.2f} | {row['recall@3']:.2f} | "
            f"{row['recall@5']:.2f} | {row['recall@10']:.2f} | {row['mrr@10']:.3f} | "
            f"{'-' if cov is None else f'{cov:.2f}'} | {row['p50_ms']} ms |"
        )
    a = report["answers"]

    def pct(v: float | None) -> str:
        return "-" if v is None else f"{v * 100:.0f}%"

    lines += [
        "",
        "| Answer check | Result |",
        "|---|---|",
        f"| Answerable questions answered (not refused) | {pct(a['answerable_answered'])} |",
        f"| Answers citing a relevant passage | {pct(a['answered_with_relevant_citation'])} |",
        f"| Multi-part questions with every part cited | {pct(a['multi_part_all_parts_cited'])} |",
        f"| Citations that are exact quotes of a stored passage | {pct(a['citation_exact_quote_rate'])} |",
        f"| Unanswerable questions declined | {pct(a['unanswerable_declined'])} |",
        f"| ...of which stopped by the grounding gate (no LLM call) | {pct(a['gate_refused_unanswerable'])} |",
        f"| Answerable questions wrongly stopped by the gate | {pct(a['gate_false_refusals'])} |",
    ]
    if report.get("faithfulness") is not None:
        lines.append(f"| LLM-judged faithfulness | {pct(report['faithfulness'])} |")
    return "\n".join(lines) + "\n"


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--judge", action="store_true", help="LLM-judged faithfulness (needs key)")
    parser.add_argument("--keep", action="store_true", help="keep the evaluation workspace")
    args = parser.parse_args()
    settings = get_settings()
    llm = get_llm()
    if args.judge and llm.is_mock:
        raise SystemExit("--judge needs ANTHROPIC_API_KEY (the mock LLM cannot grade answers)")

    questions = load_questions()
    print(f"Ingesting corpus with {settings.embedding_model} ...")
    workspace_id, user_id, filenames = await build_workspace()
    try:
        async with get_sessionmaker()() as session:
            chunk_count = await session.scalar(
                select(func.count()).select_from(Chunk).where(Chunk.workspace_id == workspace_id)
            )
        print("Evaluating retrieval ...")
        retrieval_rows, gate_scores = await eval_retrieval(workspace_id, questions, filenames)
        print("Evaluating answers ...")
        answers, records = await eval_answers(workspace_id, user_id, questions, filenames)
        faithfulness = None
        if args.judge:
            async with get_sessionmaker()() as session:
                rows = await session.execute(
                    select(Chunk.id, Chunk.text).where(Chunk.workspace_id == workspace_id)
                )
                chunk_text = {str(i): t for i, t in rows}
            faithfulness = await judge_faithfulness(records, chunk_text)

        report = {
            "meta": {
                "date": datetime.now(UTC).strftime("%Y-%m-%d"),
                "questions": len(questions),
                "answerable": sum(not q.unanswerable for q in questions),
                "multi": sum(len(q.targets) > 1 for q in questions),
                "unanswerable": sum(q.unanswerable for q in questions),
                "documents": len(filenames),
                "chunks": chunk_count,
                "embedding_model": settings.embedding_model
                if settings.embedding_backend == "fastembed"
                else "hash (test embedder)",
                "rerank_model": settings.rerank_model if settings.rerank_enabled else "disabled",
                "answer_model": "mock-llm (demo mode)" if llm.is_mock else settings.answer_model,
                "gate": {
                    "min_rerank_score": settings.min_rerank_score,
                    "min_vector_similarity": settings.min_vector_similarity,
                },
            },
            "retrieval": retrieval_rows,
            "answers": answers,
            "faithfulness": faithfulness,
            "gate_scores": gate_scores,
            "per_question": [
                {
                    "id": r["question"].id,
                    "status": r["message"].get("status"),
                    "model": r["message"].get("model"),
                    "citations": len(r["message"].get("citations", [])),
                    "tool_steps": len(r["message"].get("tool_steps", [])),
                }
                for r in records
            ],
        }
        out = HERE / "results"
        out.mkdir(exist_ok=True)
        (out / "latest.json").write_text(json.dumps(report, indent=2, default=str))
        markdown = to_markdown(report)
        (out / "latest.md").write_text(markdown)
        print(markdown)
    finally:
        if not args.keep:
            async with get_sessionmaker()() as session:
                workspace = await session.get(Workspace, workspace_id)
                user = await session.get(User, user_id)
                if workspace is not None:
                    await session.delete(workspace)
                if user is not None:
                    await session.delete(user)
                await session.commit()
        await dispose_engine()


if __name__ == "__main__":
    asyncio.run(main())
