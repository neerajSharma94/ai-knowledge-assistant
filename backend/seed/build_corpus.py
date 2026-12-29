"""Build the binary seed documents (DOCX, PDF) from their Markdown sources.

The generated files are committed, so seeding never needs these build-time libraries.
Run from backend/: ``.venv/bin/python seed/build_corpus.py``
"""

from __future__ import annotations

import re
from pathlib import Path

HERE = Path(__file__).parent
SOURCES = HERE / "sources"
CORPUS = HERE / "corpus"


def parse(md: str) -> list[tuple[str, int, str]]:
    blocks: list[tuple[str, int, str]] = []
    for raw in md.strip().split("\n\n"):
        text = raw.strip()
        match = re.match(r"^(#{1,6})\s+(.*)$", text)
        if match:
            blocks.append(("heading", len(match.group(1)), match.group(2)))
        else:
            blocks.append(("paragraph", 0, " ".join(text.split())))
    return blocks


def build_docx(source: Path, target: Path) -> None:
    import docx

    blocks = parse(source.read_text())
    document = docx.Document()
    document.core_properties.title = blocks[0][2]
    document.core_properties.author = "Kestrel Works"
    for kind, level, text in blocks:
        if kind == "heading":
            document.add_heading(text, level=level)
        else:
            document.add_paragraph(text)
    document.save(str(target))


def build_pdf(source: Path, target: Path) -> None:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

    blocks = parse(source.read_text())
    styles = getSampleStyleSheet()
    story = []
    for kind, level, text in blocks:
        if kind == "heading":
            story.append(Paragraph(text, styles["Title" if level == 1 else "Heading2"]))
        else:
            story.append(Paragraph(text, styles["BodyText"]))
            story.append(Spacer(1, 6))
    pdf = SimpleDocTemplate(
        str(target), pagesize=A4, title=blocks[0][2], author="Kestrel Works", invariant=1
    )
    pdf.build(story)


if __name__ == "__main__":
    build_docx(SOURCES / "travel-and-expense-policy.md", CORPUS / "travel-and-expense-policy.docx")
    build_docx(SOURCES / "engineering-onboarding.md", CORPUS / "engineering-onboarding.docx")
    build_pdf(
        SOURCES / "information-security-policy.md", CORPUS / "information-security-policy.pdf"
    )
    print("built", sorted(p.name for p in CORPUS.iterdir()))
