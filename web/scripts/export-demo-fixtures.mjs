#!/usr/bin/env node
/**
 * Export the fixtures for the static, in-browser demo (VITE_DEMO=1) from a running backend.
 *
 * Everything is recorded from the real API: the seeded Kestrel Works corpus as ingested by the
 * production pipeline (document text, chunks, offsets), the sample conversations created by
 * `python -m seed.seed --conversations`, and the raw Server-Sent Event stream of every curated
 * sample question (retrieval with vector/full-text/RRF/rerank scores, tool steps, text deltas,
 * citations, suggestions). Run the backend in demo mode (no ANTHROPIC_API_KEY) so no credit is
 * spent; the answers then come from the backend's deterministic extractive mock LLM.
 *
 *   docker compose up -d db redis api worker
 *   docker compose exec api python -m seed.seed --reset --conversations
 *   DEMO_API=http://localhost:8500 node scripts/export-demo-fixtures.mjs
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "src", "demo", "fixtures");
const API = (process.env.DEMO_API ?? "http://localhost:8500").replace(/\/$/, "");
const EMAIL = "demo@footnote.dev";
const PASSWORD = "demo-password-1"; // public demo credential, documented in the README

let token = "";

async function call(path, init = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? undefined : res.json();
}

/** POST a question and record the raw SSE events with their arrival time (ms). */
async function record(ws, conversationId, content) {
  const started = performance.now();
  const res = await fetch(`${API}/api/workspaces/${ws}/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ content, filters: {}, model: null }),
  });
  if (!res.ok || !res.body) throw new Error(`ask ${content}: ${res.status}`);
  const decoder = new TextDecoder();
  const events = [];
  let buffer = "";
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n?/g, "\n");
    let boundary;
    while ((boundary = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      let event = "message";
      const data = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (data.length) events.push({ t: Math.round(performance.now() - started), event, data: JSON.parse(data.join("\n")) });
    }
  }
  return events;
}

const norm = (q) => q.trim().toLowerCase().replace(/\s+/g, " ").replace(/[?.!]+$/, "");

async function main() {
  const questions = JSON.parse(await readFile(join(here, "..", "src", "demo", "sample-questions.json"), "utf8"));
  token = (await call("/api/auth/login", { method: "POST", body: JSON.stringify({ email: EMAIL, password: PASSWORD }) })).access_token;
  const meta = await call("/api/meta");
  if (!meta.demo_mode) throw new Error("The backend has an API key configured. Export from demo mode so no credit is spent.");
  const me = await call("/api/auth/me");
  const workspace = me.workspaces.find((w) => w.slug === "kestrel-works");
  if (!workspace) throw new Error("Seed the demo workspace first: python -m seed.seed --reset --conversations");
  const ws = workspace.id;

  const [collections, documents, members, conversations] = await Promise.all([
    call(`/api/workspaces/${ws}/collections`),
    call(`/api/workspaces/${ws}/documents`),
    call(`/api/workspaces/${ws}/members`),
    call(`/api/workspaces/${ws}/conversations`),
  ]);
  const details = [];
  const chunks = {};
  for (const d of documents) {
    details.push(await call(`/api/workspaces/${ws}/documents/${d.id}`));
    chunks[d.id] = await call(`/api/workspaces/${ws}/documents/${d.id}/chunks`);
  }
  const seeded = [];
  for (const c of conversations.filter((c) => c.message_count > 0)) {
    seeded.push(await call(`/api/workspaces/${ws}/conversations/${c.id}`));
  }

  // Curated questions, each in a fresh conversation (follow-ups share one).
  const answers = [];
  const seen = new Set();
  async function ask(question, prev = null) {
    const key = `${prev ? norm(prev) : ""}|${norm(question)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const conv = await call(`/api/workspaces/${ws}/conversations`, { method: "POST" });
    if (prev) await record(ws, conv.id, prev);
    const events = await record(ws, conv.id, question);
    answers.push({ question, prev, events });
    await call(`/api/workspaces/${ws}/conversations/${conv.id}`, { method: "DELETE" });
    console.log(`  recorded ${prev ? `${prev} -> ` : ""}${question} (${events.length} events)`);
  }
  for (const q of [...questions.chips, ...questions.extra]) await ask(q);
  for (const [prev, q] of questions.followups) await ask(q, prev);

  const exportedAt = new Date().toISOString();
  const corpus = {
    exported_at: exportedAt,
    meta,
    user: me.user,
    workspace,
    members,
    collections,
    documents: details,
    chunks,
  };
  await writeFile(join(outDir, "corpus.json"), `${JSON.stringify(corpus)}\n`);
  await writeFile(join(outDir, "answers.json"), `${JSON.stringify({ exported_at: exportedAt, answers })}\n`);
  await writeFile(join(outDir, "conversations.json"), `${JSON.stringify({ exported_at: exportedAt, conversations: seeded })}\n`);
  const total = Object.values(chunks).reduce((n, list) => n + list.length, 0);
  console.log(`Exported ${details.length} documents, ${total} chunks, ${seeded.length} conversations, ${answers.length} answers.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
