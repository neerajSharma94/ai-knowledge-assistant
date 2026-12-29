import { describe, expect, it } from "vitest";
import { SSEParser, readSSE } from "./sse";

describe("SSEParser", () => {
  it("parses events split at arbitrary chunk boundaries", () => {
    const p = new SSEParser();
    const out = [
      ...p.push('event: text_delta\ndata: {"te'),
      ...p.push('xt":"Hel'),
      ...p.push('lo"}\n'),
      ...p.push("\nevent: done\nda"),
      ...p.push('ta: {"ok":true}\n\n'),
    ];
    expect(out).toEqual([
      { event: "text_delta", data: '{"text":"Hello"}' },
      { event: "done", data: '{"ok":true}' },
    ]);
  });

  it("handles CRLF, comments, multi-line data and the default event name", () => {
    const p = new SSEParser();
    const out = p.push(": ping\r\n\r\ndata: line one\r\ndata: line two\r\n\r\n");
    expect(out).toEqual([{ event: "message", data: "line one\nline two" }]);
  });

  it("decodes UTF-8 sequences split across byte chunks", () => {
    const bytes = new TextEncoder().encode('event: text_delta\ndata: {"text":"café ✓"}\n\n');
    const p = new SSEParser();
    const cut = bytes.indexOf(0xc3) + 1; // split inside "é"
    const out = [...p.push(bytes.slice(0, cut)), ...p.push(bytes.slice(cut))];
    expect(JSON.parse(out[0]!.data)).toEqual({ text: "café ✓" });
  });

  it("flushes an unterminated trailing event on end()", () => {
    const p = new SSEParser();
    expect(p.push("event: done\ndata: {}")).toEqual([]);
    expect(p.end()).toEqual([{ event: "done", data: "{}" }]);
  });

  it("reads a ReadableStream end to end", async () => {
    const enc = new TextEncoder();
    const parts = ["event: a\ndata: 1\n", "\nevent: b\n", "data: 2\n\n"];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        parts.forEach((s) => controller.enqueue(enc.encode(s)));
        controller.close();
      },
    });
    const events = [];
    for await (const ev of readSSE(body)) events.push(ev);
    expect(events.map((e) => `${e.event}:${e.data}`)).toEqual(["a:1", "b:2"]);
  });
});
