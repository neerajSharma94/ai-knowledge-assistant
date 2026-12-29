import { describe, expect, it } from "vitest";
import type { Citation, Message } from "../../api/types";
import { applyEvent, initialStream, isPending, type StreamEvent } from "./stream";

const citation: Citation = {
  n: 1,
  chunk_id: "c1",
  document_id: "d1",
  document_title: "Refund policy",
  collection_name: "Support",
  heading_path: "Refunds",
  page: null,
  cited_text: "Refunds take 5-7 business days.",
  start: 10,
  end: 41,
};

function run(events: StreamEvent[]) {
  return events.reduce(applyEvent, initialStream("conv1", "How long do refunds take?", null));
}

describe("chat stream reducer", () => {
  it("starts with optimistic user + draft assistant messages", () => {
    const s = initialStream("conv1", "Q?", null);
    expect(s.userMessage?.content).toBe("Q?");
    expect(isPending(s.assistant.id)).toBe(true);
    expect(s.assistant.status).toBe("streaming");
    expect(s.running).toBe(true);
  });

  it("folds message_start, tools, deltas, citations and usage into the draft", () => {
    const s = run([
      { event: "message_start", data: { user_message_id: "u1", assistant_message_id: "a1", conversation_title: "Refunds", model: "mock-llm", is_mock: true } },
      { event: "rewrite", data: { query: "refund processing time" } },
      { event: "tool_call", data: { id: "t1", name: "search_documents", input: { query: "refund" }, status: "running" } },
      { event: "tool_result", data: { id: "t1", name: "search_documents", input: { query: "refund" }, status: "done", summary: "3 passages", duration_ms: 12 } },
      { event: "text_delta", data: { text: "Refunds take " } },
      { event: "text_delta", data: { text: "5-7 days [1](#cite-1)." } },
      { event: "citation", data: citation },
      { event: "citation", data: citation },
      { event: "suggestions", data: { items: ["Are fees refunded?"] } },
      { event: "usage", data: { input_tokens: 900, output_tokens: 40, cache_read_tokens: 800, cache_write_tokens: 0, cost_usd: "0" } },
    ]);
    expect(s.userMessage?.id).toBe("u1");
    expect(s.assistant.id).toBe("a1");
    expect(s.assistant.reply_to_id).toBe("u1");
    expect(s.assistant.rewritten_query).toBe("refund processing time");
    expect(s.assistant.tool_steps).toHaveLength(1);
    expect(s.assistant.tool_steps[0]!.status).toBe("done");
    expect(s.assistant.content).toBe("Refunds take 5-7 days [1](#cite-1).");
    expect(s.assistant.citations).toHaveLength(1);
    expect(s.assistant.suggestions).toEqual(["Are fees refunded?"]);
    expect(s.assistant.cache_read_tokens).toBe(800);
    expect(s.running).toBe(true);
  });

  it("replaces the draft with the persisted message on done", () => {
    const final = { id: "a1", content: "Final", status: "complete", citations: [citation] } as unknown as Message;
    const s = run([{ event: "text_delta", data: { text: "Fin" } }, { event: "done", data: { message: final } }]);
    expect(s.running).toBe(false);
    expect(s.assistant.content).toBe("Final");
    expect(s.assistant.status).toBe("complete");
  });

  it("marks the draft as errored on error", () => {
    const s = run([{ event: "error", data: { message: "Model overloaded" } }]);
    expect(s.error).toBe("Model overloaded");
    expect(s.assistant.status).toBe("error");
  });
});
