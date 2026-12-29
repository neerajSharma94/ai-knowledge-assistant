/**
 * In-browser retrieval for the static demo: BM25 over the exported chunks, plus an extractive
 * answer builder. The tokenizer and sentence picker are ports of the backend's demo-mode mock
 * (backend/app/services/llm/mock_llm.py), so free-form answers look like the pre-generated ones;
 * the dense vectors and the cross-encoder reranker are not available in the browser.
 */
import type { Chunk } from "../api/types";

const WORD = /[a-z0-9][a-z0-9'-]*/g;
const STOP = new Set(
  `a an the of to in on for and or is are was were be been by with as at from this that
  it its do does did how what when where which who whom why can could should would will
  i we you our your my me us they them their there here about into than then so if not
  no yes any all some much many get got have has had may might must shall also just more
  most per vs versus compare difference between tell please explain describe say says
  said know need want like documents document policy policies`.split(/\s+/),
);
const SENTENCE = /(?<=[.!?])\s+(?=[A-Z0-9"'(])|\n+/;
const MULTI_SPLIT = /\s+(?:and also|and|versus|vs\.?|compared to|compared with)\s+/i;
const FOLLOWUP_HINT = /\b(it|its|that|those|this|these|they|them|there|same|else)\b/i;
const NUMBERING = /^(?:\d+(?:\.\d+)*\.?|[A-Z]\.)\s+/;

function stem(word: string): string {
  const w = word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
  return w.slice(0, 5);
}

export function terms(text: string): string[] {
  return (text.toLowerCase().match(WORD) ?? []).filter((w) => !STOP.has(w) && w.length > 2).map(stem);
}

export interface IndexedChunk {
  chunk: Chunk;
  documentId: string;
  documentTitle: string;
  collectionId: string;
  collectionName: string;
}

export interface Hit extends IndexedChunk {
  score: number;
  rank: number;
}

export class BM25Index {
  private readonly tf: Map<string, number>[] = [];
  private readonly lengths: number[] = [];
  private readonly df = new Map<string, number>();
  private readonly avgdl: number;

  constructor(
    readonly items: IndexedChunk[],
    private readonly k1 = 1.2,
    private readonly b = 0.75,
  ) {
    for (const item of items) {
      // Headings count twice, like the weighted heading vector in the Postgres full-text index.
      const heading = terms(`${item.documentTitle} ${item.chunk.heading_path}`);
      const tokens = [...heading, ...heading, ...terms(item.chunk.text)];
      const tf = new Map<string, number>();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      this.tf.push(tf);
      this.lengths.push(tokens.length);
    }
    this.avgdl = this.lengths.reduce((a, n) => a + n, 0) / Math.max(1, this.lengths.length);
  }

  idf(term: string): number {
    const n = this.items.length;
    const df = this.df.get(term) ?? 0;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  search(query: string, opts: { limit?: number; filter?: (item: IndexedChunk) => boolean } = {}): { hits: Hit[]; coverage: number } {
    const q = [...new Set(terms(query))];
    if (!q.length) return { hits: [], coverage: 0 };
    const scored: { i: number; score: number }[] = [];
    this.items.forEach((item, i) => {
      if (opts.filter && !opts.filter(item)) return;
      const tf = this.tf[i]!;
      const dl = this.lengths[i]!;
      let score = 0;
      for (const t of q) {
        const f = tf.get(t);
        if (!f) continue;
        score += (this.idf(t) * f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * dl) / this.avgdl));
      }
      if (score > 0) scored.push({ i, score });
    });
    scored.sort((a, b) => b.score - a.score);
    const hits = scored.slice(0, opts.limit ?? 8).map((s, r) => ({ ...this.items[s.i]!, score: s.score, rank: r + 1 }));
    // Grounding signal: the idf-weighted share of the question's terms found in the best passage.
    let coverage = 0;
    if (hits[0]) {
      const top = this.tf[scored[0]!.i]!;
      const total = q.reduce((a, t) => a + this.idf(t), 0);
      coverage = q.filter((t) => top.has(t)).reduce((a, t) => a + this.idf(t), 0) / total;
    }
    return { hits, coverage };
  }
}

/** Minimum idf-weighted term coverage of the best passage before an answer is attempted. */
export const COVERAGE_GATE = 0.4;

export function splitQuestion(question: string): string[] {
  let q = question;
  if (/^(compare |what is the difference between )/i.test(q)) q = q.replace(/^(compare|what is the difference between)\s+/i, "");
  const parts = q
    .split(MULTI_SPLIT)
    .map((p) => p.replace(/^[\s?.]+|[\s?.]+$/g, ""))
    .filter(Boolean);
  if (parts.length < 2) return [];
  const sizes = parts.slice(0, 2).map((p) => terms(p).length);
  if (Math.min(...sizes) < 1 || sizes[0]! + sizes[1]! < 3) return [];
  return parts.slice(0, 2);
}

/** Only an explicit request for a listing ("which documents are there?"), not "what do the docs say about X". */
export function isListIntent(question: string): boolean {
  return /^\s*(what|which|list|show)\b[^?]*\b(documents|docs|files|sources)\b/i.test(question) && !/\babout\b/i.test(question);
}

/**
 * Stricter than the backend mock's rule (any question of five words or fewer), which would drag
 * the previous topic into short but self-contained questions like "What is the on-call stipend?".
 */
export function isFollowUp(question: string): boolean {
  return FOLLOWUP_HINT.test(question) || /^\s*(and|or|but|also|what about|how about)\b/i.test(question) || question.trim().split(/\s+/).length <= 3;
}

/** Port of the mock's follow-up rewrite: append the previous question's keywords. */
export function rewriteFollowUp(question: string, previous: string | null): string {
  if (!previous || !isFollowUp(question)) return question;
  const context = [...new Set((previous.toLowerCase().match(WORD) ?? []).filter((w) => !STOP.has(w)))].join(" ");
  return context ? `${question.replace(/\?+$/, "")} (${context})` : question;
}

export interface Pick {
  sentence: string;
  hit: Hit;
}

/** Port of MockLLM._pick_sentences: up to three best-overlapping sentences, two per passage. */
export function pickSentences(question: string, hits: Hit[]): Pick[] {
  const q = new Set(terms(question));
  if (!q.size || !hits.length) return [];
  if (/^summarize/i.test(question)) {
    const out: Pick[] = [];
    for (const hit of hits.slice(0, 4)) {
      const first = hit.chunk.text
        .split(SENTENCE)
        .map((s) => s.trim())
        .find((s) => s.length >= 40 && !s.startsWith("#"));
      if (first) out.push({ sentence: first, hit });
    }
    return out;
  }
  const scored: { score: number; r: number; sentence: string; hit: Hit; overlap: number }[] = [];
  hits.forEach((hit, r) => {
    for (const raw of hit.chunk.text.split(SENTENCE)) {
      const sentence = raw.trim();
      if (sentence.length < 25 || sentence.startsWith("#") || sentence.includes("|")) continue;
      const overlap = new Set(terms(sentence).filter((t) => q.has(t))).size;
      if (!overlap) continue;
      scored.push({ score: overlap / Math.sqrt(q.size) + 0.15 * (1 / (1 + r)), r, sentence, hit, overlap });
    }
  });
  if (!scored.length) return [];
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0]!;
  if (best.overlap < Math.min(2, q.size)) return [];
  const picks: Pick[] = [];
  const perHit = new Map<number, number>();
  const seen = new Set<string>();
  for (const s of scored) {
    if (s.score < best.score * 0.5 || picks.length === 3) break;
    if ((perHit.get(s.r) ?? 0) >= 2 || seen.has(s.sentence)) continue;
    perHit.set(s.r, (perHit.get(s.r) ?? 0) + 1);
    seen.add(s.sentence);
    picks.push({ sentence: s.sentence, hit: s.hit });
  }
  return picks;
}

/** Port of the mock's suggested follow-ups, built from the retrieved headings. */
export function suggestFollowUps(question: string, headings: string[]): string[] {
  const asked = new Set(terms(question));
  const out: string[] = [];
  for (const heading of headings) {
    const leaf = (heading.split(" > ").at(-1) ?? "").split(" › ").at(-1)!.trim().replace(NUMBERING, "");
    if (!leaf || terms(leaf).every((t) => asked.has(t))) continue;
    const suggestion = `What do the docs say about ${leaf.slice(0, 60).toLowerCase()}?`;
    if (!out.includes(suggestion)) out.push(suggestion);
    if (out.length === 3) break;
  }
  return out;
}

export function normalizeQuestion(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, " ").replace(/[?.!]+$/, "");
}
