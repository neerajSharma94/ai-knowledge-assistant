import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileSearch,
  ListTree,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import type { Citation, Message, RetrievalInfo, ToolStep } from "../../api/types";
import { Badge, Button, MenuItem, Popover, Textarea, Tooltip } from "../../components/ui";
import { cn, formatCost, formatMs, formatNumber, modelLabel } from "../../lib/format";
import { AnswerMarkdown } from "./AnswerMarkdown";

export function UserBubble({ message }: { message: Message }) {
  return (
    <div className="flex justify-end animate-fade-in">
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-zinc-100 px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
        {message.content}
      </div>
    </div>
  );
}

const TOOL_LABELS: Record<string, { label: string; icon: typeof Search }> = {
  search_documents: { label: "Searched documents", icon: Search },
  get_document_section: { label: "Read document section", icon: FileSearch },
  list_documents: { label: "Listed documents", icon: ListTree },
};

export function ToolSteps({ steps }: { steps: ToolStep[] }) {
  const [open, setOpen] = useState(true);
  if (!steps.length) return null;
  const running = steps.some((s) => s.status === "running");
  return (
    <div className="mb-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-900/50">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-[13px] font-medium text-zinc-600 dark:text-zinc-400"
      >
        {running ? <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-500" /> : <Wrench className="h-3.5 w-3.5" />}
        {running ? "Researching…" : `Used ${steps.length} tool${steps.length > 1 ? "s" : ""}`}
        <ChevronDown className={cn("ml-auto h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ol className="space-y-0 border-t border-zinc-200/70 px-3 py-2 dark:border-zinc-800">
          {steps.map((step, i) => {
            const meta = TOOL_LABELS[step.name] ?? { label: step.name, icon: Wrench };
            const Icon = meta.icon;
            const query = (step.input.query ?? step.input.heading ?? step.input.collection) as string | undefined;
            return (
              <li key={step.id} data-testid="tool-step" className="relative flex gap-3 py-1.5 pl-1">
                {i < steps.length - 1 && <span className="absolute top-7 bottom-0 left-[13px] w-px bg-zinc-200 dark:bg-zinc-800" />}
                <span
                  className={cn(
                    "relative z-10 mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ring-1",
                    step.status === "error"
                      ? "bg-red-50 text-red-600 ring-red-200"
                      : step.status === "running"
                        ? "bg-brand-50 text-brand-600 ring-brand-200 dark:bg-brand-950 dark:ring-brand-800"
                        : "bg-white text-zinc-500 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-700",
                  )}
                >
                  {step.status === "running" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Icon className="h-3 w-3" />}
                </span>
                <div className="min-w-0 flex-1 text-[13px]">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium text-zinc-800 dark:text-zinc-200">{meta.label}</span>
                    {query && <span className="truncate font-mono text-[12px] text-zinc-500">“{query}”</span>}
                    {step.duration_ms != null && <span className="text-[11px] text-zinc-400">{formatMs(step.duration_ms)}</span>}
                  </div>
                  {step.summary && <div className="text-[12px] text-zinc-500 dark:text-zinc-400">{step.summary}</div>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function score(v: number | null | undefined, digits = 3) {
  return v == null ? <span className="text-zinc-300 dark:text-zinc-600">-</span> : v.toFixed(digits);
}

export function RetrievalInspector({ retrieval, rewritten }: { retrieval: Partial<RetrievalInfo>; rewritten: string | null }) {
  const [open, setOpen] = useState(false);
  const passages = retrieval.passages ?? [];
  if (!passages.length && !rewritten) return null;
  return (
    <div className="mt-2">
      <button
        onClick={() => setOpen((o) => !o)}
        className="inline-flex cursor-pointer items-center gap-1 text-[12px] font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
      >
        <ChevronRight className={cn("h-3 w-3 transition-transform", open && "rotate-90")} />
        Retrieval · {passages.length} passages
        {retrieval.timings_ms?.total != null && <span className="text-zinc-400">· {retrieval.timings_ms.total} ms</span>}
      </button>
      {open && (
        <div className="mt-2 overflow-hidden rounded-xl border border-zinc-200 text-[12px] dark:border-zinc-800">
          {rewritten && (
            <div className="border-b border-zinc-100 bg-zinc-50 px-3 py-2 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              Follow-up rewritten to: <span className="font-medium text-zinc-900 dark:text-zinc-100">“{rewritten}”</span>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              <thead className="bg-zinc-50 text-[11px] tracking-wide text-zinc-500 uppercase dark:bg-zinc-900">
                <tr>
                  <th className="px-3 py-1.5 font-medium">Passage</th>
                  <th className="px-2 py-1.5 font-medium" title="Vector rank / cosine similarity">Vector</th>
                  <th className="px-2 py-1.5 font-medium" title="Full-text rank / ts_rank_cd">Keyword</th>
                  <th className="px-2 py-1.5 font-medium" title="Reciprocal rank fusion">RRF</th>
                  <th className="px-2 py-1.5 font-medium" title="Cross-encoder rerank score">Rerank</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {passages.map((p) => (
                  <tr key={p.chunk_id} className="align-top">
                    <td className="max-w-[320px] px-3 py-1.5">
                      <div className="truncate font-medium text-zinc-800 dark:text-zinc-200">{p.document_title}</div>
                      <div className="truncate text-zinc-500">{p.heading_path || p.snippet.slice(0, 80)}</div>
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      {p.vector_rank ? `#${p.vector_rank}` : "-"} <span className="text-zinc-400">{score(p.vector_similarity, 2)}</span>
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      {p.fts_rank ? `#${p.fts_rank}` : "-"} <span className="text-zinc-400">{score(p.fts_score, 2)}</span>
                    </td>
                    <td className="px-2 py-1.5">{score(p.rrf_score, 4)}</td>
                    <td className="px-2 py-1.5">{score(p.rerank_score, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function FeedbackControls({
  message,
  onFeedback,
}: {
  message: Message;
  onFeedback: (rating: 1 | -1, comment: string | null) => Promise<void>;
}) {
  const [rating, setRating] = useState<1 | -1 | null>(message.feedback?.rating ?? null);
  const [commentOpen, setCommentOpen] = useState(false);
  const [comment, setComment] = useState(message.feedback?.comment ?? "");

  async function rate(r: 1 | -1) {
    setRating(r);
    await onFeedback(r, null);
    setCommentOpen(true);
  }

  return (
    <div className="relative flex items-center">
      <Tooltip content="Good answer">
        <button
          onClick={() => rate(1)}
          aria-label="Thumbs up"
          aria-pressed={rating === 1}
          className={cn("rounded-md p-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800", rating === 1 ? "text-emerald-600" : "text-zinc-400")}
        >
          <ThumbsUp className="h-3.5 w-3.5" />
        </button>
      </Tooltip>
      <Tooltip content="Bad answer">
        <button
          onClick={() => rate(-1)}
          aria-label="Thumbs down"
          aria-pressed={rating === -1}
          className={cn("rounded-md p-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800", rating === -1 ? "text-red-500" : "text-zinc-400")}
        >
          <ThumbsDown className="h-3.5 w-3.5" />
        </button>
      </Tooltip>
      <Popover open={commentOpen} onClose={() => setCommentOpen(false)} className="top-full w-72 p-3">
        <div className="mb-2 text-[13px] font-medium">{rating === 1 ? "What was helpful?" : "What went wrong?"}</div>
        <Textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Optional comment" />
        <div className="mt-2 flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setCommentOpen(false)}>
            Skip
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={async () => {
              if (rating) await onFeedback(rating, comment.trim() || null);
              setCommentOpen(false);
            }}
          >
            Send
          </Button>
        </div>
      </Popover>
    </div>
  );
}

export interface AssistantMessageProps {
  message: Message;
  streaming?: boolean;
  variants?: { index: number; total: number; onPrev: () => void; onNext: () => void };
  models: string[];
  onOpenCitation: (c: Citation) => void;
  onSuggestion?: (q: string) => void;
  onRegenerate?: (model: string | null) => void;
  onFeedback?: (rating: 1 | -1, comment: string | null) => Promise<void>;
  readOnly?: boolean;
}

export function AssistantMessage({
  message,
  streaming,
  variants,
  models,
  onOpenCitation,
  onSuggestion,
  onRegenerate,
  onFeedback,
  readOnly,
}: AssistantMessageProps) {
  const [copied, setCopied] = useState(false);
  const [regenOpen, setRegenOpen] = useState(false);
  const refused = message.status === "refused";
  const failed = message.status === "error";
  const gate = message.model === "grounding-gate";
  const waiting = streaming && !message.content && !message.tool_steps.length;
  // A persisted "streaming" message that isn't the live stream was cut off (e.g. the connection dropped).
  const interrupted = !streaming && message.status === "streaming" && !message.id.startsWith("pending-");

  async function copy() {
    const plain = message.content.replace(/\s?\[(\d+)\]\(#cite-\d+\)/g, "");
    await navigator.clipboard?.writeText(plain);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div data-testid="assistant-message" data-status={message.status} className="group flex gap-3 animate-fade-in">
      <div
        className={cn(
          "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-serif text-[15px] font-bold text-white shadow-sm",
          refused ? "bg-amber-500" : failed ? "bg-red-500" : "bg-gradient-to-br from-brand-500 to-brand-700",
        )}
      >
        F
      </div>
      <div className="min-w-0 flex-1">
        <ToolSteps steps={message.tool_steps} />
        {waiting && (
          <div className="flex items-center gap-2 py-1 text-sm text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin text-brand-500" />
            {message.retrieval?.passages ? "Reading sources…" : "Searching your documents…"}
          </div>
        )}
        {refused && !streaming && (
          <div className="mb-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-2 py-1 text-[12px] font-medium text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900">
            <ShieldAlert className="h-3.5 w-3.5" />
            {gate ? "Not found in your documents - no model call was made" : "Answer declined"}
          </div>
        )}
        {message.content && (
          <div className={cn(refused && "text-zinc-600 dark:text-zinc-400")}>
            <AnswerMarkdown
              content={message.content}
              citations={message.citations}
              onOpenCitation={onOpenCitation}
              streaming={streaming}
            />
          </div>
        )}
        {interrupted && (
          <div className="mt-1 flex items-start gap-2 rounded-lg bg-zinc-50 px-3 py-2 text-sm text-zinc-600 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-400 dark:ring-zinc-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            This answer was interrupted before it finished. Regenerate to try again.
          </div>
        )}
        {failed && message.error && (
          <div className="mt-2 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200 dark:bg-red-950/40 dark:text-red-300 dark:ring-red-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            {message.error}
          </div>
        )}

        {!streaming && message.citations.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {message.citations.map((c) => (
              <button
                key={c.n}
                onClick={() => onOpenCitation(c)}
                className="inline-flex max-w-[260px] cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-[12px] text-zinc-600 transition hover:border-brand-300 hover:text-brand-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-brand-700 dark:hover:text-brand-300"
              >
                <span className="flex h-4 min-w-4 items-center justify-center rounded bg-brand-50 px-1 text-[10px] font-semibold text-brand-700 dark:bg-brand-950 dark:text-brand-300">
                  {c.n}
                </span>
                <span className="truncate">{c.document_title}</span>
                {c.page != null && <span className="text-zinc-400">p.{c.page}</span>}
              </button>
            ))}
          </div>
        )}

        {!streaming && !readOnly && message.suggestions.length > 0 && (
          <div className="mt-4 flex flex-col items-start gap-1.5">
            {message.suggestions.map((s) => (
              <button
                key={s}
                onClick={() => onSuggestion?.(s)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-zinc-300 px-3 py-1 text-left text-[13px] text-zinc-600 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700 dark:border-zinc-700 dark:text-zinc-400 dark:hover:border-brand-600 dark:hover:bg-brand-950/50 dark:hover:text-brand-300"
              >
                <Sparkles className="h-3 w-3" />
                {s}
              </button>
            ))}
          </div>
        )}

        {!streaming && (
          <>
            <RetrievalInspector retrieval={message.retrieval} rewritten={message.rewritten_query} />
            <div className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-1 text-[12px] text-zinc-400">
              {variants && variants.total > 1 && (
                <span className="mr-1 inline-flex items-center rounded-md ring-1 ring-zinc-200 dark:ring-zinc-800">
                  <button onClick={variants.onPrev} disabled={variants.index === 0} className="p-1 disabled:opacity-30" aria-label="Previous answer">
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="px-0.5 tabular-nums">
                    {variants.index + 1}/{variants.total}
                  </span>
                  <button onClick={variants.onNext} disabled={variants.index === variants.total - 1} className="p-1 disabled:opacity-30" aria-label="Next answer">
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </span>
              )}
              {!readOnly && (
                <div className="flex items-center">
                  <Tooltip content={copied ? "Copied" : "Copy answer"}>
                    <button onClick={copy} className="rounded-md p-1.5 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800" aria-label="Copy answer">
                      {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </Tooltip>
                  {onFeedback && !message.id.startsWith("pending-") && <FeedbackControls message={message} onFeedback={onFeedback} />}
                  {onRegenerate && (
                    <div className="relative">
                      <Tooltip content="Regenerate">
                        <button
                          onClick={() => setRegenOpen((o) => !o)}
                          className="rounded-md p-1.5 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
                          aria-label="Regenerate answer"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      </Tooltip>
                      <Popover open={regenOpen} onClose={() => setRegenOpen(false)} className="top-full">
                        <div className="px-2.5 py-1.5 text-[11px] font-medium tracking-wide text-zinc-400 uppercase">Regenerate with</div>
                        {models.map((m) => (
                          <MenuItem
                            key={m}
                            onClick={() => {
                              setRegenOpen(false);
                              onRegenerate(m);
                            }}
                            active={m === message.model}
                          >
                            {modelLabel(m)}
                            <span className="ml-auto font-mono text-[11px] text-zinc-400">{m}</span>
                          </MenuItem>
                        ))}
                      </Popover>
                    </div>
                  )}
                </div>
              )}
              <MetaLine message={message} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function MetaLine({ message }: { message: Message }) {
  const parts: string[] = [];
  if (message.input_tokens || message.output_tokens) {
    parts.push(`${formatNumber(message.input_tokens)} in · ${formatNumber(message.output_tokens)} out`);
  }
  if (message.cache_read_tokens) parts.push(`${formatNumber(message.cache_read_tokens)} cached`);
  if (message.cost_usd && Number(message.cost_usd) > 0) parts.push(formatCost(message.cost_usd));
  if (message.latency_ms) parts.push(formatMs(message.latency_ms));
  return (
    <span className="ml-auto inline-flex flex-wrap items-center gap-1.5">
      {message.model && (
        <Badge tone={message.model === "grounding-gate" ? "amber" : message.is_mock ? "blue" : "zinc"}>
          {modelLabel(message.model)}
        </Badge>
      )}
      {message.is_mock && message.model !== "mock-llm" && message.model !== "grounding-gate" && message.model !== "command" && (
        <Badge tone="blue">Demo</Badge>
      )}
      {parts.length > 0 && <span className="tabular-nums">{parts.join(" · ")}</span>}
    </span>
  );
}
