"""Structure-aware chunking.

Design goals:

* **Never split across a major section** (heading level 1-2): a chunk about "Parental leave"
  should not bleed into "Expense policy". Minor headings (h3+) start a new chunk only when the
  current one is already reasonably full, so tiny subsections are merged with their siblings.
* **Every chunk is a contiguous span** ``text[char_start:char_end]`` of the canonical document
  text. That keeps citations exact: a cited passage can always be highlighted in the source.
* **Overlap at sentence granularity** inside a section, so a fact that straddles a boundary is
  retrievable from either side; no overlap across section boundaries.
* **Heading breadcrumbs** (``Handbook > Time off > Parental leave``) are stored per chunk and
  prepended when embedding - short chunks borrow meaning from their headings.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.services.ingestion.extract import Block, ExtractedDocument

_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(])")


def estimate_tokens(text: str) -> int:
    """Cheap token estimate (~4 chars/token for English prose); good enough for sizing chunks."""
    return max(1, round(len(text) / 4))


@dataclass(slots=True)
class ChunkDraft:
    ord: int
    text: str
    heading_path: str
    char_start: int
    char_end: int
    page_start: int | None
    page_end: int | None
    token_count: int


@dataclass(slots=True)
class _Unit:
    """A piece of a block (whole block, or a sentence range of an oversized paragraph)."""

    start: int
    end: int
    page: int | None


def _split_block(block: Block, text: str, max_tokens: int) -> list[_Unit]:
    span = text[block.start : block.end]
    if estimate_tokens(span) <= max_tokens or block.kind in ("heading", "code", "table"):
        return [_Unit(block.start, block.end, block.page)]
    units: list[_Unit] = []
    cursor = 0
    piece_start = 0
    for match in _SENTENCE_END.finditer(span):
        cursor = match.start()
        if estimate_tokens(span[piece_start:cursor]) >= max_tokens * 0.6:
            units.append(_Unit(block.start + piece_start, block.start + cursor, block.page))
            piece_start = match.end()
    units.append(_Unit(block.start + piece_start, block.end, block.page))
    # Hard-split anything still oversized (e.g. a giant run-on sentence).
    result: list[_Unit] = []
    hard = max_tokens * 4
    for unit in units:
        while (unit.end - unit.start) > hard:
            result.append(_Unit(unit.start, unit.start + hard, unit.page))
            unit = _Unit(unit.start + hard, unit.end, unit.page)
        result.append(unit)
    return result


def _overlap_start(text: str, start: int, end: int, overlap_tokens: int) -> int:
    """Find a sentence boundary inside [start, end) leaving roughly `overlap_tokens` of tail."""
    if overlap_tokens <= 0:
        return end
    target = end - overlap_tokens * 4
    if target <= start:
        return end
    segment = text[start:end]
    best = end
    for match in _SENTENCE_END.finditer(segment):
        boundary = start + match.end()
        if boundary >= target:
            best = boundary
            break
    if best >= end:
        return end
    # Don't overlap more than half the previous chunk.
    return best if (end - best) <= (end - start) // 2 else end


def chunk_document(
    doc: ExtractedDocument, *, target_tokens: int = 220, overlap_tokens: int = 40
) -> list[ChunkDraft]:
    text = doc.text
    chunks: list[ChunkDraft] = []
    headings: dict[int, str] = {}

    cur_start: int | None = None
    cur_end = 0
    cur_pages: list[int] = []
    cur_path = ""

    def path() -> str:
        return " > ".join(headings[level] for level in sorted(headings))

    def flush(*, with_overlap: bool) -> int | None:
        """Emit the current chunk; return where the next chunk should start (for overlap)."""
        nonlocal cur_start, cur_pages
        if cur_start is None:
            return None
        body = text[cur_start:cur_end]
        if body.strip():
            pages = [p for p in cur_pages if p is not None]
            chunks.append(
                ChunkDraft(
                    ord=len(chunks),
                    text=body,
                    heading_path=cur_path,
                    char_start=cur_start,
                    char_end=cur_end,
                    page_start=min(pages) if pages else None,
                    page_end=max(pages) if pages else None,
                    token_count=estimate_tokens(body),
                )
            )
        next_start = (
            _overlap_start(text, cur_start, cur_end, overlap_tokens) if with_overlap else None
        )
        cur_start = None
        cur_pages = []
        if next_start is not None and next_start < cur_end:
            return next_start
        return None

    for block in doc.blocks:
        if block.kind == "heading":
            current_tokens = (
                estimate_tokens(text[cur_start:cur_end]) if cur_start is not None else 0
            )
            major = block.level <= 2
            if cur_start is not None and (major or current_tokens >= target_tokens * 0.4):
                flush(with_overlap=False)
            for level in [lvl for lvl in headings if lvl >= block.level]:
                del headings[level]
            headings[block.level] = block.text
            if cur_start is None:
                cur_start = block.start
                cur_path = path()
            cur_end = block.end
            if block.page is not None:
                cur_pages.append(block.page)
            continue

        for unit in _split_block(block, text, target_tokens):
            unit_tokens = estimate_tokens(text[unit.start : unit.end])
            current_tokens = (
                estimate_tokens(text[cur_start:cur_end]) if cur_start is not None else 0
            )
            if cur_start is not None and current_tokens + unit_tokens > target_tokens:
                overlap_from = flush(with_overlap=True)
                if overlap_from is not None:
                    cur_start = overlap_from
                    cur_pages = [unit.page] if unit.page is not None else []
            if cur_start is None:
                cur_start = unit.start
                cur_path = path()
            cur_end = unit.end
            if unit.page is not None:
                cur_pages.append(unit.page)

    flush(with_overlap=False)
    return chunks


def embedding_text(title: str, chunk: ChunkDraft) -> str:
    """Text actually embedded: document title + heading breadcrumb + chunk body."""
    header = title if not chunk.heading_path else f"{title} | {chunk.heading_path}"
    return f"{header}\n\n{chunk.text}"
