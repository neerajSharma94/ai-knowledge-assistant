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
