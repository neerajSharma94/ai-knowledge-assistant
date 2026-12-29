from __future__ import annotations

import io
import itertools

import pytest

from app.services.ingestion.chunking import chunk_document, embedding_text, estimate_tokens
from app.services.ingestion.extract import ExtractionError, detect_kind, extract
from tests.fixtures import API_HTML, HANDBOOK_MD


def _assert_spans(doc, chunks) -> None:  # type: ignore[no-untyped-def]
    for chunk in chunks:
        assert doc.text[chunk.char_start : chunk.char_end] == chunk.text


def test_detect_kind() -> None:
    assert detect_kind("a.PDF", None) == "pdf"
    assert detect_kind("notes", "text/markdown; charset=utf-8") == "markdown"
    assert (
        detect_kind(None, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
        == "docx"
    )
    with pytest.raises(ExtractionError):
        detect_kind("x.exe", "application/octet-stream")


def test_markdown_structure() -> None:
    doc = extract(HANDBOOK_MD, kind="markdown", fallback_title="handbook")
    assert doc.title == "Acme Handbook"
    headings = [(b.level, b.text) for b in doc.blocks if b.kind == "heading"]
    assert headings[:3] == [(1, "Acme Handbook"), (2, "Time off"), (3, "Parental leave")]
    for block in doc.blocks:
        assert doc.text[block.start : block.end].endswith(block.text)


def test_markdown_code_fence_and_table_preserved() -> None:
    md = b"# T\n\n```python\nx = 1\n\ny = 2\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n"
    doc = extract(md, kind="markdown", fallback_title="t")
    kinds = [b.kind for b in doc.blocks]
    assert "code" in kinds and "table" in kinds
    code = next(b for b in doc.blocks if b.kind == "code")
    assert code.text == "x = 1\n\ny = 2"


def test_html_strips_chrome_and_keeps_lists() -> None:
    doc = extract(API_HTML, kind="html", fallback_title="x")
    assert doc.title == "Widget API Guide"
    assert "Copyright" not in doc.text and "Home | Docs" not in doc.text
    assert "- Signatures use HMAC-SHA256." in doc.text


def test_docx_headings_and_tables() -> None:
    import docx

    d = docx.Document()
    d.core_properties.title = "Travel Policy"
    d.add_heading("Travel Policy", level=1)
    d.add_paragraph("Book flights through the travel portal.")
    d.add_heading("Per diem", level=2)
    d.add_paragraph("Per diem is 60 dollars in most cities.")
    table = d.add_table(rows=2, cols=2)
    table.cell(0, 0).text, table.cell(0, 1).text = "City", "Rate"
    table.cell(1, 0).text, table.cell(1, 1).text = "London", "90"
    buf = io.BytesIO()
    d.save(buf)
    doc = extract(buf.getvalue(), kind="docx", fallback_title="x")
    assert doc.title == "Travel Policy"
    assert "## Per diem" in doc.text
    assert "London | 90" in doc.text


def test_pdf_pages_and_headings() -> None:
    from reportlab.lib.pagesizes import letter
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setTitle("Security Policy")
    c.drawString(72, 720, "Security Policy")
    c.drawString(72, 690, "All laptops must use full-disk encryption at all times.")
    c.showPage()
    c.drawString(72, 720, "2. Incident Reporting")
    c.drawString(72, 690, "Report incidents within one hour of discovery.")
    c.save()
    doc = extract(buf.getvalue(), kind="pdf", fallback_title="x")
    assert doc.title == "Security Policy"
    assert doc.page_count == 2
    reporting = next(b for b in doc.blocks if "Report incidents" in b.text)
    assert reporting.page == 2
    assert any(b.kind == "heading" and "Incident Reporting" in b.text for b in doc.blocks)


def test_invalid_pdf_and_empty_text() -> None:
    with pytest.raises(ExtractionError):
        extract(b"%PDF-1.4 nope", kind="pdf", fallback_title="x")
    with pytest.raises(ExtractionError):
        extract(b"   \n\n  ", kind="text", fallback_title="x")


def test_plain_text_heuristic_headings() -> None:
    txt = b"OVERVIEW\n\nThis is the overview paragraph.\n\nDetails:\n\nMore text here.\n"
    doc = extract(txt, kind="text", fallback_title="notes")
    assert [b.text for b in doc.blocks if b.kind == "heading"] == ["OVERVIEW", "Details"]


def test_chunks_respect_sections_and_are_exact_spans() -> None:
    doc = extract(HANDBOOK_MD, kind="markdown", fallback_title="x")
    chunks = chunk_document(doc, target_tokens=80, overlap_tokens=15)
    _assert_spans(doc, chunks)
    # No chunk spans two major (h2) sections.
    for chunk in chunks:
        assert chunk.text.count("\n## ") + chunk.text.startswith("## ") <= 1
    expenses = next(c for c in chunks if "Submit expense reports" in c.text)
    assert expenses.heading_path == "Acme Handbook > Expenses"
    assert "Expenses" in embedding_text(doc.title, expenses)


def test_long_paragraph_splits_with_overlap() -> None:
    sentences = " ".join(
        f"Sentence number {i} talks about topic {i % 7} in detail." for i in range(120)
    )
    doc = extract(f"# Long\n\n{sentences}".encode(), kind="markdown", fallback_title="x")
    chunks = chunk_document(doc, target_tokens=100, overlap_tokens=20)
    assert len(chunks) > 5
    _assert_spans(doc, chunks)
    assert all(c.token_count <= 160 for c in chunks)
    # Consecutive chunks overlap (sentence-level), and never go backwards.
    overlaps = [b.char_start < a.char_end for a, b in itertools.pairwise(chunks)]
    assert sum(overlaps) >= len(chunks) // 2
    assert all(b.char_start > a.char_start for a, b in itertools.pairwise(chunks))


def test_estimate_tokens() -> None:
    assert estimate_tokens("") == 1
    assert estimate_tokens("x" * 400) == 100
