/**
 * Pure state machine that folds the answer SSE stream into a draft assistant message.
 * Kept free of React so it can be unit-tested event by event.
 */
import type { Citation, Message, RetrievalInfo, ToolStep } from "../../api/types";

export interface StreamState {
  conversationId: string;
  userMessage: Message | null; // optimistic user message (null when regenerating)
  assistant: Message;
  running: boolean;
  error: string | null;
}

export type StreamEvent =
  | { event: "message_start"; data: { user_message_id: string; assistant_message_id: string; conversation_title: string; model: string; is_mock: boolean } }
  | { event: "rewrite"; data: { query: string } }
  | { event: "retrieval"; data: RetrievalInfo }
  | { event: "tool_call"; data: ToolStep }
  | { event: "tool_result"; data: ToolStep }
  | { event: "text_delta"; data: { text: string } }
  | { event: "citation"; data: Citation }
  | { event: "suggestions"; data: { items: string[] } }
  | { event: "usage"; data: { input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_write_tokens: number; cost_usd: string } }
  | { event: "done"; data: { message: Message } }
  | { event: "error"; data: { message: string } };

const TEMP_PREFIX = "pending-";

export function draftMessage(partial: Partial<Message>): Message {
  return {
    id: `${TEMP_PREFIX}${Math.random().toString(36).slice(2)}`,
    conversation_id: "",
    role: "assistant",
    content: "",
    status: "streaming",
    reply_to_id: null,
    filters: null,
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
    created_at: new Date().toISOString(),
    feedback: null,
    ...partial,
  };
}

export function initialStream(conversationId: string, question: string | null, replyToId: string | null): StreamState {
  return {
    conversationId,
    userMessage: question
      ? draftMessage({ role: "user", content: question, status: "complete", conversation_id: conversationId })
      : null,
    assistant: draftMessage({ conversation_id: conversationId, reply_to_id: replyToId }),
    running: true,
    error: null,
  };
}

export function applyEvent(state: StreamState, ev: StreamEvent): StreamState {
  const a = state.assistant;
  switch (ev.event) {
    case "message_start":
      return {
        ...state,
        userMessage: state.userMessage ? { ...state.userMessage, id: ev.data.user_message_id } : null,
        assistant: { ...a, id: ev.data.assistant_message_id, reply_to_id: ev.data.user_message_id, model: ev.data.model, is_mock: ev.data.is_mock },
      };
    case "rewrite":
      return { ...state, assistant: { ...a, rewritten_query: ev.data.query } };
    case "retrieval":
      return { ...state, assistant: { ...a, retrieval: ev.data } };
    case "tool_call":
      return { ...state, assistant: { ...a, tool_steps: [...a.tool_steps.filter((s) => s.id !== ev.data.id), ev.data] } };
    case "tool_result":
      return { ...state, assistant: { ...a, tool_steps: a.tool_steps.map((s) => (s.id === ev.data.id ? ev.data : s)) } };
    case "text_delta":
      return { ...state, assistant: { ...a, content: a.content + ev.data.text } };
    case "citation":
      return a.citations.some((c) => c.n === ev.data.n)
        ? state
        : { ...state, assistant: { ...a, citations: [...a.citations, ev.data] } };
    case "suggestions":
      return { ...state, assistant: { ...a, suggestions: ev.data.items } };
    case "usage":
      return {
        ...state,
        assistant: {
          ...a,
          input_tokens: ev.data.input_tokens,
          output_tokens: ev.data.output_tokens,
          cache_read_tokens: ev.data.cache_read_tokens,
          cache_write_tokens: ev.data.cache_write_tokens,
          cost_usd: ev.data.cost_usd,
        },
      };
    case "done":
      return { ...state, assistant: { ...ev.data.message, feedback: null }, running: false };
    case "error":
      return { ...state, error: ev.data.message, assistant: { ...a, status: "error", error: ev.data.message } };
    default:
      return state;
  }
}

export function isPending(id: string): boolean {
  return id.startsWith(TEMP_PREFIX);
}
