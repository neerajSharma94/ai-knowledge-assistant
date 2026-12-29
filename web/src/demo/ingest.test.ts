import { describe, expect, it } from "vitest";
import corpus from "./fixtures/corpus.json";
import { chunkDocument, extract } from "./ingest";

const sources = import.meta.glob("../../../backend/seed/corpus/*.{md,txt,html}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

// The browser port must ingest Markdown, text and HTML exactly like the Python pipeline did when
// the fixture was exported: same canonical text, same chunk boundaries and breadcrumbs.
const cases = [
  ["employee-handbook.md", "markdown"],
  ["oncall-and-incident-response.md", "markdown"],
  ["plans-and-pricing.md", "markdown"],
  ["release-notes-2026.md", "markdown"],
  ["data-retention-and-privacy.txt", "text"],
  ["relay-api-guide.html", "html"],
] as const;

describe("in-browser ingestion matches the backend pipeline", () => {
  it.each(cases)("%s", (filename, kind) => {
    const doc = corpus.documents.find((d) => d.filename === filename)!;
    const source = sources[`../../../backend/seed/corpus/${filename}`]!;
    const extracted = extract(source, kind, filename.replace(/\.[^.]+$/, ""));
    expect(extracted.title).toBe(doc.title);
    expect(extracted.text).toBe(doc.content_text);
    const expected = (corpus.chunks as Record<string, { text: string; heading_path: string; char_start: number; char_end: number; token_count: number }[]>)[doc.id]!;
    const chunks = chunkDocument(extracted);
    expect(chunks.map((c) => [c.char_start, c.char_end, c.heading_path, c.token_count])).toEqual(
      expected.map((c) => [c.char_start, c.char_end, c.heading_path, c.token_count]),
    );
    for (const c of chunks) expect(extracted.text.slice(c.char_start, c.char_end)).toBe(c.text);
  });
});
