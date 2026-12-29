/**
 * The demo's stand-in for the FastAPI backend: every `/api/...` request the app makes is routed
 * here (see install.ts) and answered from the in-browser state, with the same shapes and status
 * codes as the real API.
 */
import type { Chunk, Collection, ConversationDetail, DocumentDetail, DocumentItem, Filters, Member, Message, Usage, UsageGroup } from "../api/types";
import { DEMO_UPLOAD_KINDS, ExtractionError, chunkDocument, extract } from "./ingest";
import { EXTRACTIVE_MODEL, findRecording, planLive, planReplay, type Planned } from "./engine";
import { current, loadState, now, save, uid, type DemoState, type StoredConversation } from "./store";

const DEMO_EMAIL = "demo@footnote.dev";
const DEMO_PASSWORD = "demo-password-1";
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const noContent = () => new Response(null, { status: 204 });
const fakeToken = () => `demo.${uid()}`;

// ------------------------------------------------------------------------------------ helpers

function collectionsOut(s: DemoState): Collection[] {
  return s.collections.map((c) => ({ ...c, document_count: s.documents.filter((d) => d.collection_id === c.id).length }));
}

function docItem(d: DocumentDetail): DocumentItem {
  const { content_text: _text, content_hash: _hash, ...rest } = d as DocumentDetail & { content_hash?: string };
  return rest;
}

function getDoc(id: string): DocumentDetail & { content_hash?: string } {
  const d = current().documents.find((x) => x.id === id);
  if (!d) throw new HttpError(404, "Document not found");
  return d;
}

function getConv(id: string): StoredConversation {
  const c = current().conversations.find((x) => x.id === id);
  if (!c) throw new HttpError(404, "Conversation not found");
  return c;
}

function withFeedback(m: Message): Message {
  const fb = current().feedback.find((f) => f.message_id === m.id);
  return { ...m, feedback: fb ? { rating: fb.rating, comment: fb.comment } : null };
}

function convOut(c: StoredConversation) {
  const { messages, shared_at: _s, ...rest } = c;
  return { ...rest, message_count: messages.length };
}

function convDetail(c: StoredConversation): ConversationDetail {
  return { ...convOut(c), messages: c.messages.map(withFeedback) };
}

/** The latest earlier question in this conversation that has a complete answer (for follow-ups). */
function previousQuestion(c: StoredConversation, beforeId: string | null): string | null {
  let prev: string | null = null;
  for (const m of c.messages) {
    if (m.id === beforeId) break;
    if (m.role === "user" && c.messages.some((a) => a.reply_to_id === m.id && a.status === "complete")) prev = m.content;
  }
  return prev;
}

// ------------------------------------------------------------------------------- SSE answers

const encoder = new TextEncoder();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function answerStream(c: StoredConversation, userMsg: Message, filters: Filters | null, plan: Planned, signal?: AbortSignal | null): Response {
  const started = performance.now();
  const assistant: Message = {
    id: uid(),
    conversation_id: c.id,
    role: "assistant",
    content: "",
    status: "streaming",
    reply_to_id: userMsg.id,
    filters,
    rewritten_query: plan.rewritten,
    citations: [],
    tool_steps: [],
    retrieval: plan.retrieval,
    suggestions: [],
    model: plan.model,
    is_mock: true,
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    cost_usd: "0",
    latency_ms: null,
    error: null,
    created_at: now(),
  };
  c.messages.push(assistant);
  c.updated_at = now();
  save();

  const frame = (event: string, data: unknown) => encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let aborted = false;
      const onAbort = () => {
        aborted = true;
        assistant.status = "error";
        assistant.error = "Interrupted: the client disconnected.";
        assistant.latency_ms = Math.round(performance.now() - started);
        save();
        try {
          controller.error(new DOMException("The user aborted a request.", "AbortError"));
        } catch {
          /* already closed */
        }
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      controller.enqueue(
        frame("message_start", {
          user_message_id: userMsg.id,
          assistant_message_id: assistant.id,
          conversation_title: c.title,
          model: plan.model,
          is_mock: true,
        }),
      );
      for (const ev of plan.events) {
        const wait = ev.t - (performance.now() - started);
        if (wait > 0) await sleep(wait);
        if (aborted) return;
        // Keep the stored draft in step, so an interrupted answer is persisted like the backend does.
        const d = ev.data as Record<string, unknown>;
        if (ev.event === "text_delta") assistant.content += String(d.text);
        else if (ev.event === "citation") assistant.citations = [...assistant.citations, d as never];
        else if (ev.event === "tool_call") assistant.tool_steps = [...assistant.tool_steps.filter((t) => t.id !== d.id), d as never];
        else if (ev.event === "tool_result") assistant.tool_steps = assistant.tool_steps.map((t) => (t.id === d.id ? (d as never) : t));
        else if (ev.event === "suggestions") assistant.suggestions = d.items as string[];
        controller.enqueue(frame(ev.event, ev.data));
      }
      if (aborted) return;
      signal?.removeEventListener("abort", onAbort);
      if (plan.final) {
        // Replayed: take the recorded final message, re-identified for this conversation.
        const f = plan.final;
        Object.assign(assistant, {
          content: f.content,
          citations: f.citations,
          tool_steps: f.tool_steps,
          suggestions: f.suggestions,
          retrieval: f.retrieval,
          rewritten_query: f.rewritten_query,
          model: f.model,
          status: f.status,
          input_tokens: f.input_tokens,
          output_tokens: f.output_tokens,
          cache_read_tokens: f.cache_read_tokens,
          cache_write_tokens: f.cache_write_tokens,
          cost_usd: f.cost_usd ?? "0",
          latency_ms: f.latency_ms,
          error: f.error,
        });
      } else {
        assistant.status = plan.status;
        assistant.latency_ms = Math.round(performance.now() - started);
      }
      c.updated_at = now();
      save();
      controller.enqueue(frame("done", { message: assistant }));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

async function plan(question: string, prev: string | null, filters: Filters | null): Promise<Planned> {
  const rec = question.trim() ? await findRecording(question, prev, filters) : null;
  return rec ? planReplay(rec) : planLive(question, prev, filters);
}

// --------------------------------------------------------------------------------- ingestion

const timers = new Map<string, ReturnType<typeof setTimeout>[]>();

function simulateIngestion(docId: string): void {
  timers.get(docId)?.forEach(clearTimeout);
  const s = current();
  const step = (ms: number, fn: (d: DocumentDetail & { content_hash?: string }) => void) =>
    setTimeout(() => {
      const d = s.documents.find((x) => x.id === docId);
      if (!d) return;
      fn(d);
      d.updated_at = now();
      save();
    }, ms);
  const original = s.originals[docId];
  timers.set(docId, [
    step(500, (d) => Object.assign(d, { status: "processing", stage: "extracting", progress: 5, attempts: d.attempts + 1, error: null })),
    step(1200, (d) => Object.assign(d, { stage: "chunking", progress: 30 })),
    step(1900, (d) => Object.assign(d, { stage: "indexing", progress: 70 })),
    step(2600, (d) => {
      try {
        if (!original) throw new ExtractionError("Original file is missing.");
        const ext = `.${original.filename.split(".").pop()!.toLowerCase()}`;
        const kind = DEMO_UPLOAD_KINDS[ext]!.kind;
        const fallback = original.filename.replace(/\.[^.]+$/, "");
        const doc = extract(original.text, kind, fallback);
        const drafts = chunkDocument(doc);
        const chunks: Chunk[] = drafts.map((c) => ({ id: uid(), ord: c.ord, text: c.text, heading_path: c.heading_path, page_start: null, page_end: null, char_start: c.char_start, char_end: c.char_end, token_count: c.token_count }));
        s.chunks[d.id] = chunks;
        Object.assign(d, {
          title: d.title === fallback ? doc.title : d.title,
          content_text: doc.text,
          status: "ready",
          stage: "ready",
          progress: 100,
          chunk_count: chunks.length,
          token_count: chunks.reduce((n, c) => n + c.token_count, 0),
          processed_at: now(),
        });
      } catch (err) {
        Object.assign(d, { status: "failed", stage: "failed", progress: 0, error: err instanceof Error ? err.message : "Extraction failed" });
      }
    }),
  ]);
}

/** Resume anything that was mid-ingestion when the tab was closed. */
export function resumeIngestion(): void {
  for (const d of current().documents) if (d.status === "queued" || d.status === "processing") simulateIngestion(d.id);
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const originalUrls = import.meta.glob("../../../backend/seed/corpus/*", { query: "?url", import: "default", eager: true }) as Record<string, string>;

// ------------------------------------------------------------------------------------- usage

function usage(days: number): Usage {
  const s = current();
  const since = Date.now() - days * 86_400_000;
  const events: { day: string; kind: string; model: string; input: number; output: number; at: number }[] = [];
  const assistants = s.conversations.flatMap((c) => c.messages.filter((m) => m.role === "assistant").map((m) => ({ m, c })));
  const inRange = assistants.filter(({ m }) => new Date(m.created_at ?? 0).getTime() >= since);
  for (const { m } of inRange) {
    if (m.model === "command" || m.model === "grounding-gate") continue;
    const at = new Date(m.created_at ?? 0).getTime();
    const day = new Date(at).toISOString().slice(0, 10);
    const model = m.model === EXTRACTIVE_MODEL ? EXTRACTIVE_MODEL : "mock-llm";
    if (m.rewritten_query) events.push({ day, kind: "rewrite", model, input: 0, output: 0, at });
    events.push({ day, kind: "answer", model, input: m.input_tokens, output: m.output_tokens, at });
    if (m.suggestions.length) events.push({ day, kind: "suggest", model, input: 0, output: 0, at });
  }
  const group = (key: (e: (typeof events)[number]) => string): UsageGroup[] => {
    const map = new Map<string, UsageGroup>();
    for (const e of events) {
      const g = map.get(key(e)) ?? { key: key(e), cost_usd: "0", input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, calls: 0 };
      g.input_tokens += e.input;
      g.output_tokens += e.output;
      g.calls += 1;
      map.set(g.key, g);
    }
    return [...map.values()].sort((a, b) => b.calls - a.calls);
  };
  const daily = Array.from({ length: days }, (_, i) => {
    const date = new Date(Date.now() - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    const es = events.filter((e) => e.day === date);
    return { date, cost_usd: "0", input_tokens: es.reduce((n, e) => n + e.input, 0), output_tokens: es.reduce((n, e) => n + e.output, 0), calls: es.length };
  });
  const latencies = inRange.map(({ m }) => m.latency_ms).filter((v): v is number => v != null);
  const feedback = s.feedback.filter((f) => new Date(f.created_at).getTime() >= since);
  const convOf = new Map(assistants.map(({ m, c }) => [m.id, c]));
  return {
    days,
    totals: {
      cost_usd: "0",
      input_tokens: events.reduce((n, e) => n + e.input, 0),
      output_tokens: events.reduce((n, e) => n + e.output, 0),
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      llm_calls: events.length,
      answers: inRange.length,
      refusals: inRange.filter(({ m }) => m.status === "refused").length,
      avg_latency_ms: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null,
      thumbs_up: feedback.filter((f) => f.rating > 0).length,
      thumbs_down: feedback.filter((f) => f.rating < 0).length,
      cache_hit_rate: null,
    },
    daily,
    by_model: group((e) => e.model),
    by_kind: group((e) => e.kind),
    by_user: [{ name: s.user.name, email: s.user.email, cost_usd: "0", answers: new Set(events.map((e) => e.at)).size }],
    recent: assistants
      .sort((a, b) => (b.m.created_at ?? "").localeCompare(a.m.created_at ?? ""))
      .slice(0, 25)
      .map(({ m, c }) => ({
        message_id: m.id,
        conversation_id: c.id,
        conversation_title: c.title,
        user: s.user.name,
        model: m.model,
        status: m.status,
        input_tokens: m.input_tokens,
        output_tokens: m.output_tokens,
        cache_read_tokens: m.cache_read_tokens,
        cost_usd: "0",
        latency_ms: m.latency_ms,
        tool_calls: m.tool_steps.length,
        created_at: m.created_at ?? c.created_at,
      })),
    feedback: [...s.feedback]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 20)
      .filter((f) => convOf.has(f.message_id))
      .map((f) => ({ message_id: f.message_id, conversation_title: convOf.get(f.message_id)!.title, user: s.user.name, rating: f.rating, comment: f.comment, created_at: f.created_at })),
  };
}

// ------------------------------------------------------------------------------------ router

type Handler = (req: { params: string[]; body: unknown; form: FormData | null; query: URLSearchParams; signal?: AbortSignal | null }) => Response | Promise<Response>;
const routes: [string, RegExp, Handler][] = [];
const route = (method: string, pattern: string, handler: Handler) => {
  const re = new RegExp(`^${pattern.replace(/:\w+/g, "([^/]+)")}$`);
  routes.push([method, re, handler]);
};
const WS = "/api/workspaces/:ws";

function checkWorkspace(id: string | undefined) {
  if (id !== current().workspace.id) throw new HttpError(404, "Workspace not found");
}

// auth
route("POST", "/api/auth/refresh", () => {
  if (current().signedOut) throw new HttpError(401, "Not signed in");
  return json({ access_token: fakeToken(), token_type: "bearer" });
});
route("POST", "/api/auth/login", ({ body }) => {
  const { email, password } = (body ?? {}) as { email?: string; password?: string };
  if (email?.trim().toLowerCase() !== DEMO_EMAIL || password !== DEMO_PASSWORD) {
    throw new HttpError(401, `The in-browser demo has one account: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  }
  current().signedOut = false;
  save();
  return json({ access_token: fakeToken(), token_type: "bearer" });
});
route("POST", "/api/auth/register", () => {
  throw new HttpError(403, `Sign-up needs the full stack. In this demo, use ${DEMO_EMAIL} / ${DEMO_PASSWORD}.`);
});
route("POST", "/api/auth/logout", () => {
  current().signedOut = true;
  save();
  return noContent();
});
route("GET", "/api/auth/me", () => json({ user: current().user, workspaces: [current().workspace] }));
route("GET", "/api/meta", () => json(current().meta));
route("GET", "/api/health", () => json({ status: "ok" }));

// workspace, members, collections
route("PATCH", "/api/workspaces/:ws", ({ params, body }) => {
  checkWorkspace(params[0]);
  const name = String((body as { name?: string })?.name ?? "").trim();
  if (name) current().workspace.name = name;
  save();
  return json(current().workspace);
});
route("GET", `${WS}/members`, ({ params }) => (checkWorkspace(params[0]), json(current().members)));
route("POST", `${WS}/members`, ({ params, body }) => {
  checkWorkspace(params[0]);
  const { email = "", role = "member" } = (body ?? {}) as { email?: string; role?: Member["role"] };
  const clean = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) throw new HttpError(422, "Enter a valid email address");
  const s = current();
  if (s.members.some((m) => m.email === clean)) throw new HttpError(409, "Already a member");
  const local = clean.split("@")[0]!.replace(/[._-]+/g, " ");
  const member: Member = { user_id: uid(), email: clean, name: local.replace(/\b\w/g, (ch) => ch.toUpperCase()), role, joined_at: now() };
  s.members.push(member);
  save();
  return json(member, 201);
});
route("PATCH", `${WS}/members/:user`, ({ params, body }) => {
  checkWorkspace(params[0]);
  const s = current();
  const m = s.members.find((x) => x.user_id === params[1]);
  if (!m) throw new HttpError(404, "Member not found");
  const role = (body as { role: Member["role"] }).role;
  if (m.role === "owner" && role !== "owner" && s.members.filter((x) => x.role === "owner").length === 1) {
    throw new HttpError(400, "A workspace needs at least one owner");
  }
  m.role = role;
  save();
  return json(m);
});
route("DELETE", `${WS}/members/:user`, ({ params }) => {
  checkWorkspace(params[0]);
  const s = current();
  const m = s.members.find((x) => x.user_id === params[1]);
  if (!m) throw new HttpError(404, "Member not found");
  if (m.role === "owner" && s.members.filter((x) => x.role === "owner").length === 1) throw new HttpError(400, "A workspace needs at least one owner");
  s.members = s.members.filter((x) => x !== m);
  save();
  return noContent();
});
route("GET", `${WS}/collections`, ({ params }) => (checkWorkspace(params[0]), json(collectionsOut(current()))));
route("POST", `${WS}/collections`, ({ params, body }) => {
  checkWorkspace(params[0]);
  const { name = "", description = "", color = "indigo" } = (body ?? {}) as { name?: string; description?: string; color?: string };
  const s = current();
  if (!name.trim()) throw new HttpError(422, "Name is required");
  if (s.collections.some((c) => c.name.toLowerCase() === name.trim().toLowerCase())) throw new HttpError(409, "A collection with this name exists");
  const col = { id: uid(), name: name.trim(), description, color, created_at: now() };
  s.collections.push(col);
  save();
  return json({ ...col, document_count: 0 }, 201);
});
route("PATCH", `${WS}/collections/:col`, ({ params, body }) => {
  checkWorkspace(params[0]);
  const s = current();
  const col = s.collections.find((c) => c.id === params[1]);
  if (!col) throw new HttpError(404, "Collection not found");
  Object.assign(col, Object.fromEntries(Object.entries((body ?? {}) as object).filter(([, v]) => v != null)));
  save();
  return json(collectionsOut(s).find((c) => c.id === col.id));
});
route("DELETE", `${WS}/collections/:col`, ({ params }) => {
  checkWorkspace(params[0]);
  const s = current();
  if (!s.collections.some((c) => c.id === params[1])) throw new HttpError(404, "Collection not found");
  if (s.collections.length === 1) throw new HttpError(400, "A workspace needs at least one collection");
  const removed = new Set(s.documents.filter((d) => d.collection_id === params[1]).map((d) => d.id));
  s.documents = s.documents.filter((d) => !removed.has(d.id));
  for (const id of removed) delete s.chunks[id];
  s.collections = s.collections.filter((c) => c.id !== params[1]);
  save();
  return noContent();
});

// documents
route("GET", `${WS}/documents`, ({ params }) => {
  checkWorkspace(params[0]);
  return json([...current().documents].sort((a, b) => b.created_at.localeCompare(a.created_at)).map(docItem));
});
route("POST", `${WS}/documents`, async ({ params, form }) => {
  checkWorkspace(params[0]);
  const s = current();
  const file = form?.get("file");
  const collectionId = String(form?.get("collection_id") ?? "");
  if (!(file instanceof File)) throw new HttpError(422, "No file uploaded");
  if (!s.collections.some((c) => c.id === collectionId)) throw new HttpError(404, "Collection not found");
  const ext = `.${file.name.split(".").pop()?.toLowerCase() ?? ""}`;
  const kind = DEMO_UPLOAD_KINDS[ext];
  if (!kind) {
    const full = [".pdf", ".docx"].includes(ext);
    throw new HttpError(
      415,
      full
        ? "PDF and DOCX extraction runs in the Python backend. In this in-browser demo, upload Markdown, HTML or TXT."
        : `Unsupported file type (${file.name}). The demo accepts Markdown, HTML or TXT.`,
    );
  }
  if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, "File is larger than 2 MB (the in-browser demo limit)");
  if (file.size === 0) throw new HttpError(400, "File is empty");
  const text = await file.text();
  const hash = await sha256(text);
  const existing = s.documents.find((d) => d.content_hash === hash);
  if (existing) return json({ document: docItem(existing), duplicate: true }, 201);
  const stamp = now();
  const doc: DocumentDetail & { content_hash: string } = {
    id: uid(),
    collection_id: collectionId,
    title: file.name.replace(/\.[^.]+$/, ""),
    source_type: "upload",
    filename: file.name,
    source_url: null,
    mime_type: kind.mime,
    size_bytes: file.size,
    status: "queued",
    stage: "queued",
    progress: 0,
    attempts: 0,
    error: null,
    chunk_count: 0,
    page_count: null,
    token_count: 0,
    created_at: stamp,
    updated_at: stamp,
    processed_at: null,
    uploaded_by: s.user.id,
    content_text: null,
    content_hash: hash,
  };
  s.documents.push(doc);
  s.originals[doc.id] = { filename: file.name, mime: kind.mime, text };
  save();
  simulateIngestion(doc.id);
  return json({ document: docItem(doc), duplicate: false }, 201);
});
route("POST", `${WS}/documents/url`, () => {
  throw new HttpError(
    400,
    "Adding a web page needs the full stack: the server fetches and extracts the page, which a static site can't do across origins. Upload a Markdown, HTML or TXT file instead.",
  );
});
route("GET", `${WS}/documents/:doc`, ({ params }) => (checkWorkspace(params[0]), json(getDoc(params[1]!))));
route("PATCH", `${WS}/documents/:doc`, ({ params, body }) => {
  checkWorkspace(params[0]);
  const d = getDoc(params[1]!);
  const { title, collection_id } = (body ?? {}) as { title?: string; collection_id?: string };
  if (title?.trim()) d.title = title.trim();
  if (collection_id) {
    if (!current().collections.some((c) => c.id === collection_id)) throw new HttpError(404, "Collection not found");
    d.collection_id = collection_id;
  }
  d.updated_at = now();
  save();
  return json(docItem(d));
});
route("GET", `${WS}/documents/:doc/chunks`, ({ params }) => (checkWorkspace(params[0]), getDoc(params[1]!), json(current().chunks[params[1]!] ?? [])));
route("GET", `${WS}/documents/:doc/file`, async ({ params }) => {
  checkWorkspace(params[0]);
  const d = getDoc(params[1]!);
  const uploaded = current().originals[d.id];
  if (uploaded) return new Response(new Blob([uploaded.text], { type: uploaded.mime }), { headers: { "Content-Type": uploaded.mime } });
  const url = Object.entries(originalUrls).find(([path]) => path.endsWith(`/${d.filename}`))?.[1];
  if (!url) throw new HttpError(404, "Original file is not available for this document.");
  const res = await realFetch(url);
  if (!res.ok) throw new HttpError(404, "Original file is not available for this document.");
  return new Response(await res.blob(), { headers: { "Content-Type": d.mime_type } });
});
const restart = ({ params }: { params: string[] }) => {
  checkWorkspace(params[0]);
  const d = getDoc(params[1]!);
  if (!current().originals[d.id]) {
    // Seeded documents were ingested by the real pipeline; there is nothing to redo in the browser.
    Object.assign(d, { status: "ready", stage: "ready", progress: 100 });
    return json(docItem(d));
  }
  Object.assign(d, { status: "queued", stage: "queued", progress: 0, error: null });
  delete current().chunks[d.id];
  save();
  simulateIngestion(d.id);
  return json(docItem(d));
};
route("POST", `${WS}/documents/:doc/retry`, restart);
route("POST", `${WS}/documents/:doc/reingest`, restart);
route("DELETE", `${WS}/documents/:doc`, ({ params }) => {
  checkWorkspace(params[0]);
  const s = current();
  getDoc(params[1]!);
  timers.get(params[1]!)?.forEach(clearTimeout);
  s.documents = s.documents.filter((d) => d.id !== params[1]);
  delete s.chunks[params[1]!];
  delete s.originals[params[1]!];
  save();
  return noContent();
});

// conversations
route("GET", `${WS}/conversations`, ({ params }) => {
  checkWorkspace(params[0]);
  return json([...current().conversations].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map(convOut));
});
route("POST", `${WS}/conversations`, ({ params }) => {
  checkWorkspace(params[0]);
  const stamp = now();
  const c: StoredConversation = { id: uid(), title: "New conversation", created_at: stamp, updated_at: stamp, share_token: null, shared_at: null, messages: [] };
  current().conversations.push(c);
  save();
  return json(convOut(c), 201);
});
route("GET", `${WS}/conversations/:conv`, ({ params }) => (checkWorkspace(params[0]), json(convDetail(getConv(params[1]!)))));
route("PATCH", `${WS}/conversations/:conv`, ({ params, body }) => {
  checkWorkspace(params[0]);
  const c = getConv(params[1]!);
  const title = String((body as { title?: string })?.title ?? "").trim();
  if (title) c.title = title.slice(0, 200);
  save();
  return json(convOut(c));
});
route("DELETE", `${WS}/conversations/:conv`, ({ params }) => {
  checkWorkspace(params[0]);
  const s = current();
  const c = getConv(params[1]!);
  const ids = new Set(c.messages.map((m) => m.id));
  s.feedback = s.feedback.filter((f) => !ids.has(f.message_id));
  s.conversations = s.conversations.filter((x) => x !== c);
  save();
  return noContent();
});
route("POST", `${WS}/conversations/:conv/share`, ({ params }) => {
  checkWorkspace(params[0]);
  const c = getConv(params[1]!);
  c.share_token ??= uid().replace(/-/g, "").slice(0, 22);
  c.shared_at ??= now();
  save();
  return json({ share_token: c.share_token, url: `${location.origin}${import.meta.env.BASE_URL}share/${c.share_token}` });
});
route("DELETE", `${WS}/conversations/:conv/share`, ({ params }) => {
  checkWorkspace(params[0]);
  const c = getConv(params[1]!);
  c.share_token = null;
  c.shared_at = null;
  save();
  return noContent();
});
route("POST", `${WS}/conversations/:conv/messages`, async ({ params, body, signal }) => {
  checkWorkspace(params[0]);
  const c = getConv(params[1]!);
  const { content = "", filters = null } = (body ?? {}) as { content?: string; filters?: Filters | null };
  const question = content.trim();
  if (!question) throw new HttpError(422, "Question is empty");
  if (question.length > 4000) throw new HttpError(422, "Question is too long");
  const prev = previousQuestion(c, null);
  const userMsg: Message = {
    id: uid(),
    conversation_id: c.id,
    role: "user",
    content: question,
    status: "complete",
    reply_to_id: null,
    filters: filters && Object.keys(filters).length ? filters : null,
    rewritten_query: null,
    citations: [],
    tool_steps: [],
    retrieval: {},
    suggestions: [],
    model: null,
    is_mock: false,
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    cost_usd: "0",
    latency_ms: null,
    error: null,
    created_at: now(),
  };
  c.messages.push(userMsg);
  if (c.title === "New conversation") c.title = question.length > 80 ? `${question.slice(0, 80)}…` : question;
  const planned = await plan(question, prev, userMsg.filters);
  return answerStream(c, userMsg, userMsg.filters, planned, signal);
});
route("POST", `${WS}/conversations/:conv/messages/:msg/regenerate`, async ({ params, signal }) => {
  checkWorkspace(params[0]);
  const c = getConv(params[1]!);
  const target = c.messages.find((m) => m.id === params[2]);
  if (!target) throw new HttpError(404, "Message not found");
  const userMsg = target.role === "user" ? target : c.messages.find((m) => m.id === target.reply_to_id);
  if (!userMsg) throw new HttpError(400, "Cannot regenerate this message");
  const planned = await plan(userMsg.content, previousQuestion(c, userMsg.id), userMsg.filters);
  return answerStream(c, userMsg, userMsg.filters, planned, signal);
});
route("PUT", `${WS}/messages/:msg/feedback`, ({ params, body }) => {
  checkWorkspace(params[0]);
  const s = current();
  const { rating, comment = null } = (body ?? {}) as { rating: 1 | -1; comment?: string | null };
  if (rating !== 1 && rating !== -1) throw new HttpError(422, "Rating must be 1 or -1");
  if (!s.conversations.some((c) => c.messages.some((m) => m.id === params[1]))) throw new HttpError(404, "Message not found");
  s.feedback = s.feedback.filter((f) => f.message_id !== params[1]);
  const row = { message_id: params[1]!, rating, comment, created_at: now() };
  s.feedback.push(row);
  save();
  return json(row);
});
route("DELETE", `${WS}/messages/:msg/feedback`, ({ params }) => {
  checkWorkspace(params[0]);
  current().feedback = current().feedback.filter((f) => f.message_id !== params[1]);
  save();
  return noContent();
});
route("GET", `${WS}/usage`, ({ params, query }) => {
  checkWorkspace(params[0]);
  const days = Math.min(365, Math.max(1, Number(query.get("days") ?? 30) || 30));
  return json(usage(days));
});

// public share links
function shared(token: string | undefined): StoredConversation {
  const c = current().conversations.find((x) => x.share_token && x.share_token === token);
  if (!c) throw new HttpError(404, "This link is invalid or sharing was turned off");
  return c;
}
route("GET", "/api/shared/:token", ({ params }) => {
  const c = shared(params[0]);
  return json({
    title: c.title,
    shared_at: c.shared_at,
    workspace_name: current().workspace.name,
    messages: c.messages.map(({ cost_usd: _c, filters: _f, ...m }) => m),
  });
});
route("GET", "/api/shared/:token/chunks/:chunk", ({ params }) => {
  const c = shared(params[0]);
  const cited = c.messages.some((m) => m.citations.some((x) => x.chunk_id === params[1]));
  const chunk = cited ? Object.values(current().chunks).flat().find((x) => x.id === params[1]) : undefined;
  if (!chunk) throw new HttpError(404, "Passage not found");
  return json(chunk);
});

// ------------------------------------------------------------------------------------ entry

let realFetch: typeof fetch = (...args) => fetch(...args);
export function setRealFetch(f: typeof fetch): void {
  realFetch = f;
}

export async function handle(method: string, url: URL, init: RequestInit | undefined): Promise<Response> {
  await loadState();
  const path = url.pathname;
  try {
    for (const [m, re, handler] of routes) {
      if (m !== method) continue;
      const match = re.exec(path);
      if (!match) continue;
      let body: unknown = undefined;
      let form: FormData | null = null;
      if (init?.body instanceof FormData) form = init.body;
      else if (typeof init?.body === "string" && init.body) body = JSON.parse(init.body);
      return await handler({ params: match.slice(1).map(decodeURIComponent), body, form, query: url.searchParams, signal: init?.signal });
    }
    return json({ detail: `Not available in the in-browser demo: ${method} ${path}` }, 404);
  } catch (err) {
    if (err instanceof HttpError) return json({ detail: err.message }, err.status);
    console.warn("[demo] handler failed", err);
    return json({ detail: "The in-browser demo hit an unexpected error." }, 500);
  }
}
