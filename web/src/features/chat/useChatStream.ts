import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { authFetch, ApiError } from "../../api/client";
import { keys } from "../../api/queries";
import { readSSE } from "../../api/sse";
import type { Filters } from "../../api/types";
import { applyEvent, initialStream, type StreamEvent, type StreamState } from "./stream";

export interface SendOptions {
  conversationId: string;
  content: string;
  filters?: Filters;
  model?: string | null;
}

export function useChatStream(workspaceId: string) {
  const [stream, setStream] = useState<StreamState | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const qc = useQueryClient();

  const run = useCallback(
    async (url: string, body: unknown, init: StreamState) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStream(init);
      let state = init;
      try {
        const res = await authFetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          const text = await res.text().catch(() => "");
          let message = `Request failed (${res.status})`;
          try {
            const parsed = JSON.parse(text) as { detail?: string };
            if (typeof parsed.detail === "string") message = parsed.detail;
          } catch {
            /* not json */
          }
          throw new ApiError(res.status, message);
        }
        for await (const raw of readSSE(res.body, controller.signal)) {
          let data: unknown;
          try {
            data = JSON.parse(raw.data);
          } catch {
            continue;
          }
          state = applyEvent(state, { event: raw.event, data } as StreamEvent);
          setStream(state);
          if (raw.event === "message_start") {
            void qc.invalidateQueries({ queryKey: keys.conversations(workspaceId) });
          }
        }
        if (state.running) state = { ...state, running: false };
      } catch (err) {
        if (controller.signal.aborted) {
          state = { ...state, running: false };
        } else {
          const message = err instanceof Error ? err.message : "The answer stream failed.";
          state = { ...state, running: false, error: message, assistant: { ...state.assistant, status: "error", error: message } };
        }
      }
      setStream(state);
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.conversation(workspaceId, init.conversationId) }),
        qc.invalidateQueries({ queryKey: keys.conversations(workspaceId) }),
      ]);
      // The persisted conversation now contains the answer; drop the draft.
      setStream((current) => (current && current.assistant.id === state.assistant.id && !current.running ? null : current));
      return state;
    },
    [qc, workspaceId],
  );

  const send = useCallback(
    ({ conversationId, content, filters, model }: SendOptions) =>
      run(
        `/api/workspaces/${workspaceId}/conversations/${conversationId}/messages`,
        { content, filters: filters ?? {}, model: model ?? null },
        initialStream(conversationId, content, null),
      ),
    [run, workspaceId],
  );

  const regenerate = useCallback(
    (conversationId: string, messageId: string, replyToId: string | null, model?: string | null) =>
      run(
        `/api/workspaces/${workspaceId}/conversations/${conversationId}/messages/${messageId}/regenerate`,
        { model: model ?? null },
        initialStream(conversationId, null, replyToId),
      ),
    [run, workspaceId],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  return { stream, send, regenerate, stop };
}
