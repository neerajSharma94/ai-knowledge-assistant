import { describe, expect, it } from "vitest";
import corpus from "./fixtures/corpus.json";
import { BM25Index, COVERAGE_GATE, isListIntent, pickSentences, rewriteFollowUp, splitQuestion, type IndexedChunk } from "./search";

const names = new Map(corpus.collections.map((c) => [c.id, c.name]));
const items: IndexedChunk[] = corpus.documents.flatMap((d) =>
  (corpus.chunks as Record<string, IndexedChunk["chunk"][]>)[d.id]!.map((chunk) => ({
    chunk,
    documentId: d.id,
    documentTitle: d.title,
    collectionId: d.collection_id,
    collectionName: names.get(d.collection_id)!,
  })),
);
const index = new BM25Index(items);

describe("in-browser BM25", () => {
  it("ranks the passage that answers the question first", () => {
    const { hits, coverage } = index.search("What is the on-call stipend?");
    expect(coverage).toBeGreaterThanOrEqual(COVERAGE_GATE);
    expect(hits[0]!.documentTitle).toBe("On-call and Incident Response");
    expect(hits[0]!.chunk.text).toMatch(/stipend/i);
  });

  it.each(["Can I bring my dog to the office?", "Who is the CEO of Kestrel Works?", "How do I configure the Kafka connector?"])(
    "gates an unanswerable question: %s",
    (q) => {
      expect(index.search(q).coverage).toBeLessThan(COVERAGE_GATE);
    },
  );

  it("builds an extractive answer from exact sentences of the top passages", () => {
    const { hits } = index.search("How long do I have to submit an expense claim?");
    const picks = pickSentences("How long do I have to submit an expense claim?", hits);
    expect(picks.length).toBeGreaterThan(0);
    for (const p of picks) expect(p.hit.chunk.text).toContain(p.sentence);
    expect(picks[0]!.hit.documentTitle).toBe("Travel and Expense Policy");
  });

  it("respects filters", () => {
    const product = corpus.collections.find((c) => c.name === "Product")!.id;
    const { hits } = index.search("vacation days", { filter: (i) => i.collectionId === product });
    expect(hits.every((h) => h.collectionId === product)).toBe(true);
  });

  it("splits multi-part questions, detects listings and rewrites follow-ups", () => {
    expect(splitQuestion("Compare the parental leave policy and the sabbatical policy")).toEqual(["the parental leave policy", "the sabbatical policy"]);
    expect(isListIntent("Which documents are in this workspace?")).toBe(true);
    expect(isListIntent("What do the docs say about postmortems?")).toBe(false);
    expect(rewriteFollowUp("and on the Scale plan?", "What happens if I exceed the API rate limit?")).toBe(
      "and on the Scale plan (happens exceed api rate limit)",
    );
  });
});
