/**
 * The visitor's demo state: the exported corpus and sample conversations as the starting point,
 * plus everything they change (conversations, uploads, feedback, members, collections, shares).
 * Kept in memory and persisted to IndexedDB after every change.
 */
import type { Chunk, Collection, ConversationDetail, DocumentDetail, Member, Meta, User, Workspace } from "../api/types";
import { idbDeleteDatabase, idbGet, idbSet } from "./db";

export interface CorpusFixture {
  exported_at: string;
  meta: Meta;
  user: User;
  workspace: Workspace;
  members: Member[];
  collections: Collection[];
  documents: DocumentDetail[];
  chunks: Record<string, Chunk[]>;
}

export interface StoredConversation extends Omit<ConversationDetail, "message_count"> {
  shared_at: string | null;
}

export interface FeedbackRow {
  message_id: string;
  rating: 1 | -1;
  comment: string | null;
  created_at: string;
}

export interface UploadedOriginal {
  filename: string;
  mime: string;
  text: string;
}

export interface DemoState {
  fixture: string;
  signedOut: boolean;
  meta: Meta;
  user: User;
  workspace: Workspace;
  members: Member[];
  collections: Omit<Collection, "document_count">[];
  documents: (DocumentDetail & { content_hash?: string })[];
  chunks: Record<string, Chunk[]>;
  originals: Record<string, UploadedOriginal>;
  conversations: StoredConversation[];
  feedback: FeedbackRow[];
}

const STATE_KEY = "state";
let state: DemoState | null = null;
let loading: Promise<DemoState> | null = null;
let writing = false;
let dirty = false;
let version = 0;

/** Shift every `*_at` timestamp by `delta` ms so the seeded data looks recent on first visit. */
function shiftDates<T>(value: T, delta: number): T {
  if (Array.isArray(value)) return value.map((v: unknown) => shiftDates(v, delta)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = k.endsWith("_at") && typeof v === "string" ? new Date(new Date(v).getTime() + delta).toISOString() : shiftDates(v, delta);
    }
    return out as T;
  }
  return value;
}

async function fromFixtures(): Promise<DemoState> {
  const [corpus, convs] = await Promise.all([
    import("./fixtures/corpus.json").then((m) => m.default as unknown as CorpusFixture),
    import("./fixtures/conversations.json").then((m) => m.default as unknown as { conversations: ConversationDetail[] }),
  ]);
  const latest = Math.max(...convs.conversations.map((c) => new Date(c.updated_at).getTime()), new Date(corpus.exported_at).getTime());
  // The newest seeded conversation appears about an hour old.
  const delta = Date.now() - 60 * 60_000 - latest;
  const shifted = shiftDates({ corpus, conversations: convs.conversations }, delta);
  const feedback: FeedbackRow[] = [];
  const conversations: StoredConversation[] = shifted.conversations.map(({ message_count: _count, ...c }) => {
    for (const m of c.messages) {
      if (m.feedback) feedback.push({ message_id: m.id, ...m.feedback, created_at: m.created_at ?? c.updated_at });
    }
    return { ...c, shared_at: null, messages: c.messages.map(({ feedback: _fb, ...m }) => m) };
  });
  return {
    fixture: corpus.exported_at,
    signedOut: false,
    meta: corpus.meta,
    user: corpus.user,
    workspace: shifted.corpus.workspace,
    members: shifted.corpus.members,
    collections: shifted.corpus.collections.map(({ document_count: _n, ...c }) => c),
    documents: shifted.corpus.documents,
    chunks: corpus.chunks,
    originals: {},
    conversations,
    feedback,
  };
}

export function loadState(): Promise<DemoState> {
  if (state) return Promise.resolve(state);
  loading ??= (async () => {
    const saved = await idbGet<DemoState>(STATE_KEY);
    const corpusVersion = (await import("./fixtures/corpus.json")).default.exported_at;
    state = saved && saved.fixture === corpusVersion ? saved : await fromFixtures();
    if (!saved || saved.fixture !== corpusVersion) await idbSet(STATE_KEY, state);
    return state;
  })();
  return loading;
}

/** Synchronous access once loaded (handlers always await loadState() first). */
export function current(): DemoState {
  if (!state) throw new Error("demo state not loaded");
  return state;
}

/** Monotonic counter, bumped on every change; lets the search index rebuild lazily. */
export function stateVersion(): number {
  return version;
}

/** Persist now; writes are serialized, and changes made during a write trigger one more. */
export function save(): void {
  version += 1;
  dirty = true;
  if (!writing) void flush();
}

async function flush(): Promise<void> {
  writing = true;
  while (dirty && state) {
    dirty = false;
    await idbSet(STATE_KEY, state);
  }
  writing = false;
}

export async function resetDemo(): Promise<void> {
  dirty = false;
  state = null;
  while (writing) await new Promise((r) => setTimeout(r, 10));
  await idbDeleteDatabase();
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("footnote-")) localStorage.removeItem(key);
  }
}

export function uid(): string {
  return crypto.randomUUID();
}

export function now(): string {
  return new Date().toISOString();
}
