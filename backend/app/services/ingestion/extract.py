"""Text extraction for PDF, Markdown, HTML, DOCX and plain text.

Every extractor produces a list of :class:`Block` objects (headings, paragraphs, list items,
code, table rows) in reading order. :func:`assemble` turns blocks into one canonical document
string (headings rendered as Markdown ``#`` lines) and records each block's character span, so
chunks can later be mapped back to an exact passage of the source for highlighting.
"""

from __future__ import annotations

import io
import re
from dataclasses import dataclass, field
from pathlib import PurePath
from typing import Literal

BlockKind = Literal["heading", "paragraph", "list", "code", "table"]


@dataclass(slots=True)
class Block:
    kind: BlockKind
    text: str
    level: int = 0  # heading level (1-6)
    page: int | None = None
    start: int = 0  # filled in by assemble()
    end: int = 0


@dataclass(slots=True)
class ExtractedDocument:
    title: str
    text: str
    blocks: list[Block]
    page_count: int | None = None
    metadata: dict[str, str] = field(default_factory=dict)


class ExtractionError(Exception):
    """Raised for unsupported or unreadable input; surfaced to users as the document error."""


SUPPORTED_MIME = {
    "application/pdf": "pdf",
    "text/markdown": "markdown",
    "text/x-markdown": "markdown",
    "text/html": "html",
    "application/xhtml+xml": "html",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "text/plain": "text",
}
EXTENSION_KIND = {
    ".pdf": "pdf",
    ".md": "markdown",
    ".markdown": "markdown",
    ".html": "html",
    ".htm": "html",
    ".docx": "docx",
    ".txt": "text",
    ".text": "text",
}
KIND_MIME = {
    "pdf": "application/pdf",
    "markdown": "text/markdown",
    "html": "text/html",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text": "text/plain",
}


def detect_kind(filename: str | None, mime_type: str | None) -> str:
    if filename:
        ext = PurePath(filename).suffix.lower()
        if ext in EXTENSION_KIND:
            return EXTENSION_KIND[ext]
    if mime_type:
        base = mime_type.split(";")[0].strip().lower()
        if base in SUPPORTED_MIME:
            return SUPPORTED_MIME[base]
    raise ExtractionError(
        f"Unsupported file type ({filename or mime_type}). Use PDF, Markdown, HTML, DOCX or TXT."
    )


_WS = re.compile(r"[ \t\u00a0]+")


def _clean(text: str) -> str:
    return _WS.sub(" ", text).strip()


def assemble(title: str, blocks: list[Block], page_count: int | None = None) -> ExtractedDocument:
    parts: list[str] = []
    pos = 0
    kept: list[Block] = []
    for block in blocks:
        if block.kind == "code":
            body = block.text
        elif block.kind in ("paragraph", "heading"):
            # Line breaks inside a paragraph are soft wraps (HTML source, Markdown, PDF lines).
            body = " ".join(block.text.split())
        else:
            body = _clean(block.text)
        if not body:
            continue
        rendered = (
            f"{'#' * max(1, min(block.level, 6))} {body}" if block.kind == "heading" else body
        )
        if block.kind == "list" and not re.match(r"^([-*•]|\d+[.)])\s", rendered):
            rendered = f"- {rendered}"
        if parts:
            pos += 2  # "\n\n" separator
        block.text = body
        block.start = pos
        block.end = pos + len(rendered)
        parts.append(rendered)
        pos = block.end
        kept.append(block)
    text = "\n\n".join(parts)
    if not text.strip():
        raise ExtractionError("No extractable text found in document.")
    return ExtractedDocument(title=title, text=text, blocks=kept, page_count=page_count)


# --------------------------------------------------------------------------- markdown / text

_MD_HEADING = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
_MD_LIST = re.compile(r"^\s*([-*+]|\d+[.)])\s+")
_SETEXT = re.compile(r"^(=+|-+)\s*$")


def _paragraphs_from_lines(lines: list[str], markdown: bool) -> list[Block]:
    blocks: list[Block] = []
    buf: list[str] = []
    buf_kind: BlockKind = "paragraph"
    in_code = False
    code: list[str] = []

    def flush() -> None:
        nonlocal buf, buf_kind
        if buf:
            joined = " ".join(s.strip() for s in buf)
            if buf_kind == "table":
                joined = "\n".join(s.strip() for s in buf)
            blocks.append(Block(buf_kind, joined))
        buf = []
        buf_kind = "paragraph"

    i = 0
    while i < len(lines):
        line = lines[i].rstrip("\n")
        stripped = line.strip()
        if markdown and stripped.startswith("```"):
            if in_code:
                blocks.append(Block("code", "\n".join(code)))
                code = []
                in_code = False
            else:
                flush()
                in_code = True
            i += 1
            continue
        if in_code:
            code.append(line)
            i += 1
            continue
        heading = _MD_HEADING.match(stripped) if markdown else None
        if heading:
            flush()
            blocks.append(Block("heading", heading.group(2), level=len(heading.group(1))))
        elif not stripped:
            flush()
        elif i + 1 < len(lines) and _SETEXT.match(lines[i + 1].strip()) and not buf:
            level = 1 if lines[i + 1].strip().startswith("=") else 2
            blocks.append(Block("heading", stripped, level=level))
            i += 1
        elif not markdown and _looks_like_text_heading(stripped, lines, i):
            flush()
            blocks.append(Block("heading", stripped.rstrip(":"), level=2))
        elif _MD_LIST.match(line):
            flush()
            buf = [line]
            buf_kind = "list"
        elif markdown and stripped.startswith("|"):
            if buf_kind != "table":
                flush()
                buf_kind = "table"
            if not re.fullmatch(r"\|?[\s:|-]+\|?", stripped):
                buf.append(stripped)
        elif buf_kind == "list" and line.startswith((" ", "\t")):
            buf.append(stripped)
        else:
            if buf_kind in ("list", "table"):
                flush()
            buf.append(stripped)
        i += 1
    if in_code and code:
        blocks.append(Block("code", "\n".join(code)))
    flush()
    return blocks


def _looks_like_text_heading(stripped: str, lines: list[str], i: int) -> bool:
    if len(stripped) > 70 or stripped.endswith((".", ",", ";")):
        return False
    prev_blank = i == 0 or not lines[i - 1].strip()
    next_blank = i + 1 >= len(lines) or not lines[i + 1].strip()
    if not (prev_blank and next_blank):
        return False
    letters = [c for c in stripped if c.isalpha()]
    return bool(letters) and (stripped.isupper() or stripped.endswith(":"))


def extract_markdown(data: bytes, fallback_title: str) -> ExtractedDocument:
    text = _decode(data)
    text = re.sub(r"\A---\n.*?\n---\n", "", text, flags=re.S)  # front matter
    blocks = _paragraphs_from_lines(text.splitlines(), markdown=True)
    title = next((b.text for b in blocks if b.kind == "heading" and b.level == 1), fallback_title)
    return assemble(_strip_md_inline(title), blocks)


def extract_text(data: bytes, fallback_title: str) -> ExtractedDocument:
    blocks = _paragraphs_from_lines(_decode(data).splitlines(), markdown=False)
    first = next((b.text for b in blocks if b.kind == "heading"), None)
    title = (_title_case(first) if first.isupper() else first) if first else fallback_title
    if first and blocks[0].kind == "heading":
        blocks[0].level = 1
    return assemble(title, blocks)


_SMALL_WORDS = frozenset(
    {"a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to"}
)


def _title_case(text: str) -> str:
    words = text.lower().split()
    return " ".join(
        w if i and w in _SMALL_WORDS else w[:1].upper() + w[1:] for i, w in enumerate(words)
    )


def _strip_md_inline(text: str) -> str:
    return re.sub(r"[*_`]", "", text).strip()


def _decode(data: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-16"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1")


# --------------------------------------------------------------------------- html

_HTML_DROP = ("script", "style", "noscript", "nav", "footer", "header", "aside", "form", "svg")
_HTML_BLOCKS = {
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "p",
    "li",
    "pre",
    "blockquote",
    "tr",
    "dt",
    "dd",
}


def extract_html(data: bytes, fallback_title: str) -> ExtractedDocument:
    from selectolax.lexbor import LexborHTMLParser as HTMLParser

    tree = HTMLParser(_decode(data))
    title_node = tree.css_first("title")
    title = _clean(title_node.text() or "") if title_node else ""
    for tag in _HTML_DROP:
        for node in tree.css(tag):
            node.decompose()
    root = tree.css_first("main") or tree.css_first("article") or tree.body or tree.root
    blocks: list[Block] = []
    if root is not None:
        for node in root.traverse(include_text=False):
            tag = node.tag or ""
            if tag not in _HTML_BLOCKS:
                continue
            # Skip nested blocks (e.g. <p> inside <li>) - the outer block already includes them.
            parent = node.parent
            nested = False
            while parent is not None and parent is not root:
                if parent.tag in _HTML_BLOCKS:
                    nested = True
                    break
                parent = parent.parent
            if nested:
                continue
            if tag.startswith("h") and len(tag) == 2:
                blocks.append(Block("heading", (node.text(separator=" ") or ""), level=int(tag[1])))
            elif tag == "li":
                blocks.append(Block("list", (node.text(separator=" ") or "")))
            elif tag == "pre":
                blocks.append(Block("code", node.text() or ""))
            elif tag == "tr":
                cells = [_clean(c.text(separator=" ") or "") for c in node.css("th, td")]
                blocks.append(Block("table", " | ".join(c for c in cells if c)))
            else:
                blocks.append(Block("paragraph", (node.text(separator=" ") or "")))
    if not title:
        title = next((b.text for b in blocks if b.kind == "heading"), fallback_title)
    return assemble(_clean(title) or fallback_title, blocks)


# --------------------------------------------------------------------------- docx


def extract_docx(data: bytes, fallback_title: str) -> ExtractedDocument:
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    try:
        document = docx.Document(io.BytesIO(data))
    except Exception as exc:
        raise ExtractionError("Could not open DOCX file (is it a valid Word document?)") from exc

    blocks: list[Block] = []
    title = (document.core_properties.title or "").strip()
    body = document.element.body
    for child in body.iterchildren():
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            para = Paragraph(child, document)
            text = para.text.strip()
            if not text:
                continue
            style = (para.style.name if para.style is not None else "") or ""
            if style == "Title":
                title = title or text
                blocks.append(Block("heading", text, level=1))
            elif style.startswith("Heading"):
                level = int(style.split()[-1]) if style.split()[-1].isdigit() else 2
                blocks.append(Block("heading", text, level=level))
            elif "List" in style:
                blocks.append(Block("list", text))
            else:
                blocks.append(Block("paragraph", text))
        elif tag == "tbl":
            table = Table(child, document)
            for row in table.rows:
                cells: list[str] = []
                for cell in row.cells:
                    value = _clean(cell.text)
                    if value and (not cells or cells[-1] != value):
                        cells.append(value)
                if cells:
                    blocks.append(Block("table", " | ".join(cells)))
    return assemble(title or fallback_title, blocks)


# --------------------------------------------------------------------------- pdf

_NUMBERED_HEADING = re.compile(r"^(\d+(\.\d+)*)\.?\s+[A-Z][^.!?]{2,70}$")


def extract_pdf(data: bytes, fallback_title: str) -> ExtractedDocument:
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise ExtractionError("Encrypted PDFs are not supported.")
        pages = [page.extract_text() or "" for page in reader.pages]
    except PdfReadError as exc:
        raise ExtractionError(f"Could not read PDF: {exc}") from exc

    meta_title = ""
    if reader.metadata is not None and reader.metadata.title:
        meta_title = str(reader.metadata.title).strip()

    blocks: list[Block] = []
    for page_no, page_text in enumerate(pages, start=1):
        lines = [ln.rstrip() for ln in page_text.splitlines()]
        buf: list[str] = []

        def flush(page: int = page_no, buf: list[str] = buf) -> None:
            if buf:
                joined = " ".join(buf)
                kind: BlockKind = "list" if re.match(r"^([-•*]|\d+[.)])\s", joined) else "paragraph"
                blocks.append(Block(kind, joined, page=page))
                buf.clear()

        for line in lines:
            stripped = line.strip()
            if not stripped or re.fullmatch(r"(Page\s+)?\d+(\s+of\s+\d+)?", stripped):
                flush()
                continue
            if _is_pdf_heading(stripped):
                flush()
                level = 1 if not blocks else 2
                match = _NUMBERED_HEADING.match(stripped)
                if match and match.group(2):
                    level = 3
                blocks.append(Block("heading", stripped, level=level, page=page_no))
                continue
            if re.match(r"^([-•*]|\d+[.)])\s", stripped) and buf:
                flush()
            # Join hyphenated line breaks.
            if buf and buf[-1].endswith("-") and stripped[:1].islower():
                buf[-1] = buf[-1][:-1] + stripped
            else:
                buf.append(stripped)
            if stripped.endswith((".", "!", "?", ":")) and len(stripped) < 60:
                flush()
        flush()

    title = meta_title or next((b.text for b in blocks if b.kind == "heading"), fallback_title)
    return assemble(title, blocks, page_count=len(pages))


def _is_pdf_heading(line: str) -> bool:
    if len(line) > 80 or len(line) < 3 or line.endswith((".", ",", ";", ":")):
        return False
    if _NUMBERED_HEADING.match(line):
        return True
    words = line.split()
    if len(words) > 9:
        return False
    capitalized = sum(1 for w in words if w[:1].isupper() or not w[:1].isalpha())
    return capitalized == len(words) and any(c.isalpha() for c in line)


# --------------------------------------------------------------------------- dispatch

_EXTRACTORS = {
    "pdf": extract_pdf,
    "markdown": extract_markdown,
    "html": extract_html,
    "docx": extract_docx,
    "text": extract_text,
}


def extract(data: bytes, *, kind: str, fallback_title: str) -> ExtractedDocument:
    try:
        extractor = _EXTRACTORS[kind]
    except KeyError as exc:
        raise ExtractionError(f"Unsupported document kind: {kind}") from exc
    return extractor(data, fallback_title)
