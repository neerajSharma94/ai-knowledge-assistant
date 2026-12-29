/**
 * Answer generation for the static demo.
 *
 * 1. Sample questions replay the Server-Sent Event stream recorded from the real backend
 *    (scripts/export-demo-fixtures.mjs), with its original timing.
 * 2. Anything else is answered in the browser: BM25 over the stored chunks, a coverage gate, and
 *    an extractive answer whose every sentence is a citation. It is labeled as such in the text
 *    and in the model badge; no language model is involved.
 */
import type { Citation, Filters, Message, RetrievalInfo, RetrievedPassage, ToolStep } from "../api/types";
import { BM25Index, COVERAGE_GATE, isListIntent, pickSentences, rewriteFollowUp, splitQuestion, suggestFollowUps, normalizeQuestion, type Hit, type IndexedChunk } from "./search";
import { current, stateVersion } from "./store";

export const EXTRACTIVE_MODEL = "Extractive (in-browser)";
export const EXTRACTIVE_LABEL =
  "_Demo mode extractive answer: the sentences below were picked from the best in-browser BM25 matches. No language model wrote this._\n\n";

export interface TimedEvent {
  t: number;
  event: string;
  data: unknown;
}

export interface Recorded {
  question: string;
  prev: string | null;
  events: TimedEvent[];
}

export interface Planned {
  events: TimedEvent[]; // everything between message_start and done
  model: string;
  final?: Message; // recorded final message (replays only)
  status: Message["status"];
  rewritten: string | null;
  retrieval: Partial<RetrievalInfo>;
}

const SLASH_HELP = `**Commands**

- \`/search <query>\` - show the best-matching passages without generating an answer (free)
- \`/docs [collection]\` - list the documents in this workspace
- \`/summarize <document title>\` - a cited summary of one document
- \`/help\` - this list
`;
const REFUSAL_TEXT = "I couldn't find this in your documents. None of the indexed passages are a close match for the question";

// ---------------------------------------------------------------------------------- recordings

let recordings: Promise<Recorded[]> | null = null;
export function loadRecordings(): Promise<Recorded[]> {
  recordings ??= import("./fixtures/answers.json").then((m) => (m.default as unknown as { answers: Recorded[] }).answers);
  return recordings;
}

export async function findRecording(question: string, prevQuestion: string | null, filters: Filters | null): Promise<Recorded | null> {
  if (filters && Object.values(filters).some((v) => (Array.isArray(v) ? v.length : v))) return null;
  const q = normalizeQuestion(question);
  const all = await loadRecordings();
  const prev = prevQuestion ? normalizeQuestion(prevQuestion) : null;
  const match =
    all.find((r) => r.prev && prev && normalizeQuestion(r.question) === q && normalizeQuestion(r.prev) === prev) ??
    all.find((r) => !r.prev && normalizeQuestion(r.question) === q);
  if (!match) return null;
  // If the visitor deleted a document this answer relies on, answer live instead.
  const docs = new Set(current().documents.filter((d) => d.status === "ready").map((d) => d.id));
  const done = match.events.find((e) => e.event === "done")?.data as { message: Message } | undefined;
  const used = [...(done?.message.citations ?? []).map((c) => c.document_id), ...(done?.message.retrieval.passages ?? []).map((p) => p.document_id)];
  return used.every((id) => docs.has(id)) ? match : null;
}

export function planReplay(rec: Recorded): Planned {
  const done = rec.events.find((e) => e.event === "done")!.data as { message: Message };
  const start = rec.events.find((e) => e.event === "message_start")?.t ?? 0;
  return {
    events: rec.events.filter((e) => e.event !== "message_start" && e.event !== "done").map((e) => ({ ...e, t: e.t - start })),
    model: done.message.model ?? "mock-llm",
    final: done.message,
    status: done.message.status,
    rewritten: done.message.rewritten_query,
    retrieval: done.message.retrieval,
  };
}

// ------------------------------------------------------------------------------- live answers

let cached: { version: number; index: BM25Index } | null = null;
function index(): BM25Index {
  const v = stateVersion();
  if (cached?.version === v) return cached.index;
  const s = current();
  const names = new Map(s.collections.map((c) => [c.id, c.name]));
  const items: IndexedChunk[] = [];
  for (const d of s.documents) {
    if (d.status !== "ready") continue;
    for (const chunk of s.chunks[d.id] ?? []) {
      items.push({ chunk, documentId: d.id, documentTitle: d.title, collectionId: d.collection_id, collectionName: names.get(d.collection_id) ?? "" });
    }
  }
  cached = { version: v, index: new BM25Index(items) };
  return cached.index;
}

function filterFn(filters: Filters | null): ((item: IndexedChunk) => boolean) | undefined {
  if (!filters) return undefined;
  const cols = filters.collection_ids?.length ? new Set(filters.collection_ids) : null;
  const docs = filters.document_ids?.length ? new Set(filters.document_ids) : null;
  const from = filters.date_from ? new Date(filters.date_from).getTime() : null;
  const to = filters.date_to ? new Date(filters.date_to).getTime() + 86_400_000 : null;
  if (!cols && !docs && from == null && to == null) return undefined;
  const created = new Map(current().documents.map((d) => [d.id, new Date(d.created_at).getTime()]));
  return (item) =>
    (!cols || cols.has(item.collectionId)) &&
    (!docs || docs.has(item.documentId)) &&
    (from == null || created.get(item.documentId)! >= from) &&
    (to == null || created.get(item.documentId)! < to);
}

const passageTitle = (h: IndexedChunk) => (h.chunk.heading_path ? `${h.documentTitle} › ${h.chunk.heading_path}` : h.documentTitle);

function retrievalPayload(query: string, hits: Hit[], confident: boolean, ms: number): RetrievalInfo {
  const passages: RetrievedPassage[] = hits.map((h) => ({
    chunk_id: h.chunk.id,
    document_id: h.documentId,
    document_title: h.documentTitle,
    collection_name: h.collectionName,
    heading_path: h.chunk.heading_path,
    snippet: h.chunk.text.slice(0, 300),
    ord: h.chunk.ord,
    page_start: h.chunk.page_start,
    char_start: h.chunk.char_start,
    char_end: h.chunk.char_end,
    vector_rank: null,
    vector_similarity: null,
    fts_rank: h.rank,
    fts_score: h.score,
    rrf_score: 1 / (60 + h.rank),
    rerank_score: null,
  }));
  return { query, confident, best_similarity: null, best_rerank: null, timings_ms: { bm25: ms, total: ms }, passages };
}

class Builder {
  events: TimedEvent[] = [];
  t = 0;
  citations: Citation[] = [];
  byChunk = new Map<string, number>();

  push(event: string, data: unknown, delay = 0) {
    this.t += delay;
    this.events.push({ t: Math.round(this.t), event, data });
  }

  text(text: string, perToken = 14) {
    for (const token of text.match(/\S+\s*|\s+/g) ?? []) this.push("text_delta", { text: token }, perToken);
  }

  cite(hit: Hit, citedText: string): number {
    const existing = this.byChunk.get(hit.chunk.id);
    if (existing) return existing;
    const n = this.citations.length + 1;
    const cited = citedText.trim();
    const offset = hit.chunk.text.indexOf(cited);
    const start = offset >= 0 ? hit.chunk.char_start + offset : hit.chunk.char_start;
    const citation: Citation = {
      n,
      chunk_id: hit.chunk.id,
      document_id: hit.documentId,
      document_title: hit.documentTitle,
      collection_name: hit.collectionName,
      heading_path: hit.chunk.heading_path,
      page: hit.chunk.page_start,
      cited_text: cited,
      start,
      end: offset >= 0 ? start + cited.length : hit.chunk.char_end,
    };
    this.byChunk.set(hit.chunk.id, n);
    this.citations.push(citation);
    this.push("citation", citation);
    return n;
  }
}

function listDocuments(collection: string | null, filters: Filters | null): string {
  const s = current();
  const names = new Map(s.collections.map((c) => [c.id, c.name]));
  const rows = s.documents
    .filter((d) => d.status === "ready")
    .filter((d) => !collection || names.get(d.collection_id)?.toLowerCase() === collection.toLowerCase())
    .filter((d) => !filters?.collection_ids?.length || filters.collection_ids.includes(d.collection_id))
    .sort((a, b) => (names.get(a.collection_id) ?? "").localeCompare(names.get(b.collection_id) ?? "") || a.title.localeCompare(b.title));
  if (!rows.length) return "No documents found.";
  return rows.map((d) => `- ${d.title} (collection: ${names.get(d.collection_id)}; id: ${d.id}; ${d.chunk_count} passages)`).join("\n");
}

export function planLive(rawQuestion: string, prevQuestion: string | null, filters: Filters | null): Planned {
  const b = new Builder();
  let question = rawQuestion.trim();
  let filter = filterFn(filters);
  const done = (model: string, status: Message["status"] = "complete", rewritten: string | null = null, retrieval: Partial<RetrievalInfo> = {}): Planned => {
    b.push("usage", { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: "0" });
    return { events: b.events, model, status, rewritten, retrieval };
  };

  // ---- slash commands, as in the backend --------------------------------------------------
  if (question.startsWith("/")) {
    const [cmd = "", ...rest] = question.slice(1).split(" ");
    const arg = rest.join(" ").trim();
    const command = cmd.toLowerCase();
    if (command === "help") {
      b.push("text_delta", { text: SLASH_HELP }, 10);
      return done("command");
    }
    if (command === "docs") {
      b.push("text_delta", { text: `**Documents**\n\n${listDocuments(arg || null, filters)}` }, 20);
      return done("command");
    }
    if (command === "search") {
      if (!arg) {
        b.push("text_delta", { text: "Usage: `/search <query>`" }, 10);
        return done("command");
      }
      const t0 = performance.now();
      const { hits } = index().search(arg, { filter });
      const retrieval = retrievalPayload(arg, hits, hits.length > 0, Math.max(1, Math.round(performance.now() - t0)));
      b.push("retrieval", retrieval, 60);
      if (!hits.length) {
        b.push("text_delta", { text: "No matching passages." });
        return done("command", "complete", null, retrieval);
      }
      b.push("text_delta", { text: `**Top passages for “${arg}”**\n\n` }, 10);
      for (const h of hits.slice(0, 6)) {
        const n = b.cite(h, h.chunk.text.slice(0, 400));
        const snippet = h.chunk.text.split(/\s+/).filter(Boolean).join(" ").slice(0, 220);
        b.push("text_delta", { text: `- **${passageTitle(h)}** - ${snippet}… [${n}](#cite-${n})\n` }, 25);
      }
      return done("command", "complete", null, retrieval);
    }
    if (command === "summarize") {
      const doc = arg
        ? current()
            .documents.filter((d) => d.status === "ready" && d.title.toLowerCase().includes(arg.toLowerCase()))
            .sort((x, y) => x.title.length - y.title.length)[0]
        : undefined;
      if (!doc) {
        b.push("text_delta", { text: "I couldn't find a document matching that title. Try `/docs` to see titles." }, 10);
        return done("command", "refused");
      }
      filter = (item) => item.documentId === doc.id;
      question = `Summarize the document “${doc.title}”: its purpose and the key points, rules and numbers a teammate should know.`;
    } else {
      b.push("text_delta", { text: `Unknown command \`/${command}\`.\n\n${SLASH_HELP}` }, 10);
      return done("command");
    }
  }

  // ---- 1. follow-up rewrite ------------------------------------------------------------------
  const searchQuery = rewriteFollowUp(question, prevQuestion);
  const rewritten = searchQuery !== question ? searchQuery : null;
  if (rewritten) b.push("rewrite", { query: rewritten }, 40);

  // ---- 2. retrieval + gate -------------------------------------------------------------------
  const t0 = performance.now();
  const { hits, coverage } = index().search(searchQuery, { filter });
  const parts = splitQuestion(question);
  // A multi-part question passes the gate if any part is well covered (each part is searched below).
  const confident =
    hits.length > 0 && (coverage >= COVERAGE_GATE || parts.some((p) => index().search(p, { filter }).coverage >= COVERAGE_GATE));
  const retrieval = retrievalPayload(searchQuery, hits, confident, Math.max(1, Math.round(performance.now() - t0)));
  b.push("retrieval", retrieval, 120);
  if (!confident) {
    const closest = [...new Set(hits.slice(0, 3).map((h) => h.documentTitle))];
    const text =
      REFUSAL_TEXT +
      (closest.length ? ` (the closest were ${closest.map((t) => `“${t}”`).join(", ")}).` : ".") +
      " Try rephrasing, widening the collection filter, or uploading the relevant document.";
    b.push("text_delta", { text }, 10);
    return done("grounding-gate", "refused", rewritten, retrieval);
  }

  // ---- 3. tools for listings and multi-part questions -----------------------------------------
  const steps: ToolStep[] = [];
  const runTool = (id: string, name: string, input: Record<string, unknown>, fn: () => { summary: string; hits: Hit[] }) => {
    const step: ToolStep = { id, name, input, status: "running" };
    b.push("tool_call", step, 30);
    const started = performance.now();
    const out = fn();
    const finished: ToolStep = {
      ...step,
      status: "done",
      summary: out.summary,
      duration_ms: Math.max(1, Math.round(performance.now() - started)),
      passages: out.hits.map((h) => ({ chunk_id: h.chunk.id, title: passageTitle(h), document_id: h.documentId })),
    };
    steps.push(finished);
    b.push("tool_result", finished, 140);
    return out.hits;
  };

  b.text(EXTRACTIVE_LABEL, 8);
  if (isListIntent(question)) {
    b.text("Let me check which documents are available.");
    b.push("text_delta", { text: "\n\n" });
    let listing = "";
    runTool("demo_tool_0", "list_documents", {}, () => {
      listing = listDocuments(null, filters);
      const n = listing.startsWith("- ") ? listing.split("\n").length : 0;
      return { summary: n ? `${n} documents` : "No documents", hits: [] };
    });
    b.text(`Here are the documents in this workspace:\n\n${listing}`, 6);
    return done(EXTRACTIVE_MODEL, "complete", rewritten, retrieval);
  }

  let picks;
  if (parts.length) {
    b.text("This question has two parts, so I'll search for each separately.");
    b.push("text_delta", { text: "\n\n" });
    picks = parts.flatMap((part, i) => {
      const partHits = runTool(`demo_tool_${i}`, "search_documents", { query: part }, () => {
        const found = index().search(part, { filter, limit: 5 }).hits;
        return { summary: `${found.length} passages`, hits: found };
      });
      return pickSentences(part, partHits).slice(0, 2);
    });
  } else {
    picks = pickSentences(rewritten ? `${question} ${rewritten}` : question, hits);
  }

  if (!picks.length) {
    b.text(
      "I couldn't find this in your documents. The retrieved passages don't address the question directly - try rephrasing, or check that the relevant document has been uploaded.",
    );
    return done(EXTRACTIVE_MODEL, "complete", rewritten, retrieval);
  }

  b.text("Here's what your documents say:\n\n");
  picks.forEach((p, i) => {
    const claim = p.sentence.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();
    b.text(claim);
    const n = b.cite(p.hit, p.sentence);
    b.push("text_delta", { text: ` [${n}](#cite-${n})` });
    if (i < picks.length - 1) b.push("text_delta", { text: "\n\n" });
  });

  const headings = [...new Set(hits.map((h) => (h.chunk.heading_path ? `${h.documentTitle} > ${h.chunk.heading_path}` : h.documentTitle)))];
  const suggestions = suggestFollowUps(question, headings);
  if (suggestions.length) b.push("suggestions", { items: suggestions }, 60);
  return done(EXTRACTIVE_MODEL, "complete", rewritten, retrieval);
}
