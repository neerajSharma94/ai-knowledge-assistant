# Footnote

**Answers with receipts.** Footnote is a retrieval-augmented "ask your documents" assistant for
teams: upload handbooks, runbooks, API docs and policies, then ask questions and get streamed
answers grounded in those documents, with clickable citations that open the exact source passage.

[![Live demo](https://img.shields.io/badge/live_demo-open_in_browser-4f46e5)](https://neerajsharma94.github.io/ai-knowledge-assistant/)
[![CI](https://github.com/neerajSharma94/ai-knowledge-assistant/actions/workflows/ci.yml/badge.svg)](https://github.com/neerajSharma94/ai-knowledge-assistant/actions/workflows/ci.yml)
[![Pages](https://github.com/neerajSharma94/ai-knowledge-assistant/actions/workflows/pages.yml/badge.svg)](https://github.com/neerajSharma94/ai-knowledge-assistant/actions/workflows/pages.yml)
![Python 3.13](https://img.shields.io/badge/python-3.13-3776AB)
![React 19](https://img.shields.io/badge/react-19-149ECA)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

**[Live demo →](https://neerajsharma94.github.io/ai-knowledge-assistant/)** No sign-up, no API key,
no backend: it runs entirely in your browser (see [what the demo simulates](#what-the-demo-simulates)).

![Footnote chat with citations](docs/screenshots/chat.png)

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/source.png" alt="Citation chip opens the source with the passage highlighted"><br><sub><b>Citations open the exact passage.</b> Every chip maps to a stored chunk and character range.</sub></td>
    <td width="50%"><img src="docs/screenshots/retrieval-inspector.png" alt="Retrieval inspector"><br><sub><b>Retrieval inspector.</b> Vector and keyword ranks, RRF and rerank scores for each passage.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/documents.png" alt="Documents and collections"><br><sub><b>Documents.</b> Five formats plus URLs, collections, live ingestion status.</sub></td>
    <td><img src="docs/screenshots/usage.png" alt="Usage dashboard"><br><sub><b>Usage.</b> Tokens, cache hits, cost, latency and feedback (owners only).</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/slash-commands.png" alt="Slash commands"><br><sub><b>Slash commands</b> and example questions on an empty conversation.</sub></td>
    <td><img src="docs/screenshots/share.png" alt="Read-only share page"><br><sub><b>Read-only share links.</b> Only passages cited in the conversation are exposed.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/chat-dark.png" alt="Dark mode"><br><sub><b>Dark mode.</b></sub></td>
    <td><img src="docs/screenshots/login.png" alt="Sign-in page"><br><sub><b>Sign in</b> with the demo account in one click.</sub></td>
  </tr>
</table>

<p align="center"><img src="docs/screenshots/mobile-chat.png" alt="Mobile layout" width="280"></p>

Screenshots are from demo mode (no API key), so answers come from the extractive mock rather than
Claude. They are regenerated with `SCREENSHOTS=1 npx playwright test screenshots`.

## What the demo simulates

The [live demo](https://neerajsharma94.github.io/ai-knowledge-assistant/) is a static build of the
same React app (`npm run build:demo`, `VITE_DEMO=1`) with the API replaced by an in-browser
stand-in (`web/src/demo`). The production build and the full stack are unchanged.

**Real (exported from the running backend by `web/scripts/export-demo-fixtures.mjs`)**
- The Kestrel Works corpus as ingested by the production pipeline: document text, all 76 chunks,
  heading breadcrumbs and character offsets, so citations highlight the exact passage.
- The answers to the 13 sample questions shown as chips, plus `/help` and one follow-up, recorded as
  the raw Server-Sent Event stream: hybrid retrieval with vector, full-text, RRF and cross-encoder
  rerank scores, tool steps, text deltas, citations and suggestions. They replay token by token
  with their original timing. The five seeded conversations come from the same backend.
- These were generated in demo mode, without an API key, so the answer text comes from the
  backend's deterministic extractive mock (badge: "Demo mock"), not from Claude. Retrieval,
  reranking, the grounding gate, citation mapping and the tool loop are the real code.

**Simulated in the browser**
- Any other question: BM25 over the stored chunks, a term-coverage gate and an extractive answer
  built from the top passages. It is labeled "Demo mode extractive answer" with an
  "Extractive (in-browser)" badge. There are no embeddings, no reranker and no language model.
- Uploads: Markdown, HTML and TXT are extracted and chunked in the browser with a TypeScript port
  of the backend chunker (a unit test checks it produces identical chunks to the Python
  pipeline), then become searchable. PDF, DOCX and URL import need the backend and are disabled.
- Sign-in is automatic; conversations, uploads, feedback, members and settings live in
  IndexedDB/localStorage for this browser only (share links work only in the same browser).
  "Reset demo data" in the banner or the account menu restores the starting state.
- The usage page is computed from the conversations in your browser. Costs are $0 because no
  model is billed.

## Features

**Ask**
- Streamed answers over Server-Sent Events, written by Claude (`claude-sonnet-5-6` by default)
  and grounded in retrieved passages. Every claim carries a citation chip; clicking it opens the
  source document with the cited passage highlighted.
- **Agentic research:** Claude can call `search_documents`, `get_document_section` and
  `list_documents` in a tool-use loop for multi-part or comparative questions. Each step
  (query, results, timing) is shown live in the UI.
- **Follow-up aware:** follow-ups ("what if I exceed it?") are rewritten into standalone search
  queries by a cheaper model (`claude-haiku-5-5`) using the conversation history.
- **Grounding gate:** if retrieval finds nothing relevant, Footnote answers "I couldn't find this
  in your documents" *without* calling the LLM; Claude is also instructed to decline when the
  passages don't support an answer.
- Suggested follow-up questions, answer regeneration with a different model (variants are kept
  and can be paged through), copy, thumbs up/down with comments.
- Slash commands: `/search` (retrieval only, free), `/docs`, `/summarize <title>`, `/help`.
- Retrieval inspector on every answer: rewritten query, vector rank and similarity, full-text
  rank, RRF score, rerank score and per-stage timings.

**Documents**
- Upload PDF, Markdown, HTML, DOCX or TXT (drag and drop, multiple files) or add a URL
  (fetched with SSRF protection and size limits).
- Background ingestion worker (arq + Redis): extract → structure-aware chunking → local
  embeddings → index, with per-document status, progress, retries with backoff, error
  reporting, manual retry and re-ingest. Uploads are deduplicated by content hash.
- Collections per workspace, and metadata filters (collection, document, date) on every question.

**Teams and operations**
- Email/password auth with short-lived JWT access tokens and rotating, httpOnly refresh tokens
  (reuse of a rotated token revokes the whole token family).
- Workspaces with `owner` and `member` roles; conversations are private to their author.
- Read-only share links for conversations (only passages cited in that conversation are exposed).
- Cost and usage tracking from the API's `usage` fields (input, output, cache read and cache
  write tokens) per message, per call type and per workspace, with an owner-only usage page.
- **Demo mode:** without `ANTHROPIC_API_KEY`, a clearly labeled deterministic mock LLM stands in
  for Claude. It still exercises retrieval, citations, the tool loop and streaming, so tests,
  CI and the end-to-end suite never need a key.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["React 19 + TanStack Query<br/>chat, documents, usage"]
  end

  subgraph API["FastAPI (async)"]
    AUTH["Auth & workspaces<br/>JWT + rotating refresh"]
    DOCS["Documents API"]
    CHAT["Answer engine<br/>(SSE stream)"]
  end

  subgraph Worker["arq worker"]
    EXTRACT["Extract<br/>PDF/DOCX/HTML/MD/TXT/URL"] --> CHUNK["Structure-aware<br/>chunking"] --> EMBED["Embed<br/>bge-small (ONNX, local)"]
  end

  PG[("PostgreSQL 17<br/>pgvector HNSW + tsvector GIN")]
  REDIS[("Redis<br/>job queue")]
  CLAUDE["Claude API<br/>Sonnet 5.6 answers<br/>Haiku 5.5 rewrite + suggestions"]

  UI -- "REST + SSE" --> API
  DOCS -- "enqueue" --> REDIS --> Worker
  EMBED -- "chunks + vectors" --> PG

  CHAT -- "1. rewrite follow-up" --> CLAUDE
  CHAT -- "2. hybrid search<br/>vector + full-text → RRF" --> PG
  CHAT -- "3. cross-encoder rerank<br/>+ grounding gate" --> CHAT
  CHAT -- "4. search_result blocks + tools<br/>stream with citations" --> CLAUDE
  CHAT -- "messages, citations,<br/>usage events" --> PG
```

**Answer flow, step by step**

1. The question (plus filters) is posted to `/conversations/{id}/messages`; the response is an
   SSE stream (`message_start`, `rewrite`, `retrieval`, `tool_call`, `tool_result`,
   `text_delta`, `citation`, `suggestions`, `usage`, `done`).
2. If there is history, Haiku rewrites the follow-up into a standalone query.
3. Hybrid retrieval: pgvector cosine search and Postgres full-text search each return 30
   candidates; reciprocal rank fusion merges them; a local cross-encoder reranks the top 20.
4. The grounding gate checks the best rerank score. Below the threshold, the user gets a
   "not in your documents" answer and no tokens are spent.
5. The top passages go to Claude as `search_result` content blocks with citations enabled,
   followed by the question. Claude streams text and `citations_delta` events; each citation's
   `source` encodes the chunk id, so it maps back to an exact stored passage and character range.
6. If Claude calls a tool, its results are returned as more `search_result` blocks (so passages
   found mid-research are citable too) and the loop continues, up to a budget.
7. The message, citations, tool steps, retrieval diagnostics and per-call usage are persisted.

## Design decisions

**Chunking.** Extractors for every format produce the same block model (headings, paragraphs,
list items, code, table rows), rendered into one canonical text with character offsets. The
chunker never crosses an `h1`/`h2` boundary, merges small subsections, splits oversized
paragraphs on sentence boundaries, and overlaps consecutive chunks by about 40 tokens of whole
sentences. Every chunk is an exact span `text[start:end]` of the document, which is what makes
citation highlighting precise. The heading breadcrumb (`Handbook > Time off > Parental leave`)
is stored per chunk and prepended to the text that gets embedded, so short chunks keep their
context.

**Hybrid search.** Dense vectors catch paraphrases ("time off" ≈ "vacation"); full-text search
catches exact identifiers that embeddings blur ("HTTP 429", "SEV1", "rk_live_"). Their scores
aren't comparable, so they are fused by rank (RRF, k = 60) rather than by score. Full-text terms
are OR-ed (natural-language questions rarely contain every word of the answer) and ranked with
`ts_rank_cd`, with headings weighted above body text. Filtered HNSW scans use pgvector's
iterative scan so filters don't starve the result set. A small cross-encoder
(`ms-marco-MiniLM-L-6-v2`, ONNX, CPU) reranks the fused top 20; the evaluation below shows what
each stage contributes.

**Grounding and refusal.** Two layers. First, a cheap gate on the reranker's best score (the
threshold is calibrated on the labeled set, see `backend/eval`) stops clearly unanswerable
questions before any LLM call. Second, the system prompt requires a citation for every factual
claim and an explicit "I couldn't find this in your documents" otherwise. Document text is
treated as data, never as instructions. `stop_reason == "refusal"` is handled, and the
server-side fallback option (`fallbacks: "default"`) is enabled on models that support it.

**Citations.** Passages are sent as `search_result` blocks rather than one big document, so a
citation identifies the chunk (via `source`) and the exact quoted text. The UI numbers citations
per answer, deduplicates repeated chunks and renders them inline as chips.

**Cost control.**
- The grounding gate skips the LLM entirely for questions the corpus can't answer.
- Prompt caching: an explicit cache breakpoint on the stable system prompt (tool definitions
  render before it, so they're cached too) plus top-level automatic caching, which moves the
  breakpoint forward through the tool loop so each iteration re-reads the previous prefix.
  Nothing volatile (dates, ids) lives in the cached prefix.
- Query rewriting and suggestions run on Haiku 5.5; answers default to Sonnet 5.6 at `low`
  effort (configurable per deployment, and per answer via regeneration).
- Conversation history is replayed as plain text (no old passages), capped at six turns; fresh
  passages are retrieved for each question.
- The tool loop has a hard budget. The tool list stays identical on every turn, because Claude
  Sonnet 5.6 rejects requests whose prefix changed under a replayed thinking block.
- Every call's `usage` (including cache reads/writes and server-side fallback iterations) is
  stored and priced, so the usage page shows real spend per workspace, model and call type.

## Quick start

Requirements: Docker with Compose. Ports used: web `3500`, API `8500`, Postgres `5437`, Redis `6383`.

```bash
git clone https://github.com/neerajSharma94/ai-knowledge-assistant.git
cd ai-knowledge-assistant
cp .env.example .env          # optional: set ANTHROPIC_API_KEY for real Claude answers
docker compose up -d --build
docker compose exec api python -m seed.seed   # demo users + Kestrel Works corpus
open http://localhost:3500
```

The first start downloads the embedding and reranker models (about 150 MB) into a Docker volume.
Without `ANTHROPIC_API_KEY` the app runs in **demo mode**: a deterministic mock produces
extractive answers with real citations, and the UI shows a "Demo mode" badge. To use Claude,
set `ANTHROPIC_API_KEY` in `.env` and restart: `docker compose up -d`.

### Demo accounts

| Email | Password | Role |
|---|---|---|
| `demo@footnote.dev` | `demo-password-1` | owner (sees the usage page) |
| `member@footnote.dev` | `demo-password-1` | member |

The seed corpus is an invented company, **Kestrel Works**, that sells a webhook delivery product
called Relay: an employee handbook (Markdown), travel and expense policy (DOCX), engineering
onboarding (DOCX), information security policy (PDF), on-call and incident response runbook
(Markdown), Relay API guide (HTML), data retention policy (TXT), plans and pricing, and release
notes. All of it is original, fictional text written for this project.

Try: *"How many vacation days do new employees get?"*, *"Compare the parental leave policy and
the sabbatical policy"*, *"What happens if I exceed the API rate limit?"* then *"and on the
Scale plan?"*, or `/search webhook signatures`.

### Local development

```bash
docker compose up -d db redis
cd backend && python3.13 -m venv .venv && .venv/bin/pip install uv && .venv/bin/uv sync
.venv/bin/alembic upgrade head && .venv/bin/python -m seed.seed
.venv/bin/uvicorn app.main:app --reload --port 8500      # API
.venv/bin/arq app.worker.WorkerSettings                  # ingestion worker
cd ../web && npm install && npm run dev                  # http://localhost:3500
```

Configuration lives in environment variables (see `.env.example` and
`backend/app/core/config.py`): models, effort, fallbacks, chunk sizes, retrieval depth,
reranking and gate thresholds.

## Evaluation

`backend/eval` holds a labeled question set over the seed corpus (`questions.yaml`) and a harness
(`python -m eval.run_eval`) that ingests the corpus with the production pipeline into a
throwaway workspace and measures retrieval, the grounding gate and the answer pipeline. A
passage counts as relevant only if it comes from the labeled document *and* contains the labeled
evidence phrase.

Measured 2026-12-29 on 50 labeled questions (44 answerable incl. 3 multi-part, 6 unanswerable) over 9 documents / 76 chunks. Embeddings: `BAAI/bge-small-en-v1.5`; reranker: `Xenova/ms-marco-MiniLM-L-6-v2`; answer model: `mock-llm (demo mode)`.

| Retrieval mode | Recall@1 | Recall@3 | Recall@5 | Recall@10 | MRR@10 | Multi-part coverage@5 | p50 latency |
|---|---|---|---|---|---|---|---|
| Full-text only (Postgres FTS) | 0.80 | 0.88 | 0.90 | 0.98 | 0.849 | 0.83 | 4 ms |
| Vector only (pgvector, bge-small) | 0.85 | 0.95 | 0.98 | 0.98 | 0.899 | 0.83 | 12 ms |
| Hybrid (RRF) | 0.83 | 0.93 | 0.98 | 0.98 | 0.885 | 1.00 | 14 ms |
| Hybrid (RRF) + cross-encoder rerank | 0.95 | 1.00 | 1.00 | 1.00 | 0.976 | 1.00 | 183 ms |

| Answer check | Result |
|---|---|
| Answerable questions answered (not refused) | 98% |
| Answers citing a relevant passage | 93% |
| Multi-part questions with every part cited | 100% |
| Citations that are exact quotes of a stored passage | 100% |
| Unanswerable questions declined | 67% |
| ...of which stopped by the grounding gate (no LLM call) | 67% |
| Answerable questions wrongly stopped by the gate | 2% |

How to read this:
- **Retrieval numbers are real and model-independent.** They come from the production
  ingestion and retrieval code with the real embedding model and reranker. Recall@k is the share of
  answerable questions with a relevant passage in the top k. MRR@10 is the mean reciprocal rank
  of the first relevant passage. Multi-part coverage counts how many of each multi-part question's
  parts have a relevant passage in the top 5.
- **Reranking pays for itself.** Fusion alone gives balanced recall, and the cross-encoder lifts
  Recall@1 from 0.83 to 0.95 for about 170 ms on CPU.
- **The answer checks ran with the mock LLM**, because no API key was available while building
  this. They test the pipeline (gate, citation mapping, multi-part tool use, quote exactness),
  not Claude's writing. The unanswerable rate (67%) is what the gate catches by itself: the two
  it misses are near-misses (a GraphQL API, the CEO) where related passages exist, and those are
  meant to be declined by Claude following the system prompt. With a key,
  `python -m eval.run_eval --judge` also runs the answers through Claude and scores faithfulness
  with Claude as the judge (the configured answer model). Those numbers aren't published here because they
  haven't been measured.
- Full per-question output is written to `backend/eval/results/latest.json`.

## Testing

| Suite | What it covers | Command |
|---|---|---|
| Backend unit | extraction for all formats, chunking invariants, RRF, pricing, JWT, SSRF guard, mock LLM, Claude adapter against a mocked SDK client (request shape, streaming events, citations, refusals, fallback usage) | `cd backend && uv run pytest tests/unit` |
| Backend integration | real Postgres + pgvector via Alembic migrations: auth and token rotation, roles and isolation, ingestion, dedupe, retries, re-ingest, URLs, hybrid search and filters, SSE answers with citations mapped to stored text, follow-up rewriting, tool loop, slash commands, regeneration, sharing, feedback, usage | `cd backend && uv run pytest tests/integration` |
| Frontend | components and hooks with Vitest, Testing Library and MSW | `cd web && npm test` |
| Demo smoke | Playwright against `vite preview` of the static demo under its Pages base path: replayed and in-browser answers, citations, upload, deep-link reload, share, reset, phone layout | `cd web && npm run e2e:demo` |
| End-to-end | Playwright against the real API, worker and embeddings (mock LLM): log in → upload → ask → streamed answer with citation → open the highlighted source → share → read the public page; plus a phone-layout check | `cd web && npx playwright test` |

Current counts: **73 backend tests** (38 unit, 35 integration), **24 frontend tests**, and
**2 end-to-end tests** (desktop flow plus a mobile layout check). All of them run in mock-LLM
mode.

CI runs ruff, mypy (strict), the Alembic drift check, all test suites, the production build,
the end-to-end suite, the static demo smoke test and both Docker image builds on every push.
`pages.yml` builds the demo, smoke-tests it, checks the bundle for keys and deploys it to GitHub
Pages.

## Project layout

```
backend/
  app/api/            FastAPI routes, schemas, auth dependencies
  app/services/       ingestion (extract, chunk, fetch, pipeline), embeddings, retrieval,
                      llm (Claude adapter, mock, pricing), rag (engine, tools)
  app/worker.py       arq worker
  alembic/            migrations
  seed/               fictional corpus + seeding
  eval/               labeled questions + evaluation harness
  tests/              unit + integration
web/
  src/                React app (routes, features, components, API client, SSE parser)
  src/demo/           in-browser API for the static demo (fixtures, BM25, chunker port)
  e2e/                Playwright specs
  e2e-demo/           Playwright smoke tests for the static demo
```

## License

MIT © 2026 Neeraj Sharma
