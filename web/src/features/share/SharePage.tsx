import { useQuery } from "@tanstack/react-query";
import { FileText, Link2Off } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { api } from "../../api/client";
import type { Chunk, Citation, Message, SharedConversation } from "../../api/types";
import { Logo } from "../../components/AppShell";
import { Badge, Button, Drawer, EmptyState, Skeleton } from "../../components/ui";
import { modelLabel, timeAgo } from "../../lib/format";
import { AnswerMarkdown } from "../chat/AnswerMarkdown";
import { HighlightedPassage } from "../chat/HighlightedDocument";
import { groupTurns } from "../chat/turns";
import { UserBubble } from "../chat/MessageView";

function SharedAnswer({ message, onCite }: { message: Message; onCite: (c: Citation) => void }) {
  const refused = message.status === "refused";
  const sources = [...new Map(message.citations.map((c) => [c.document_id, c])).values()];
  return (
    <div data-testid="assistant-message" className="space-y-3">
      {refused && <Badge tone="amber">Not in the documents</Badge>}
      <div className={refused ? "rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 dark:border-amber-900 dark:bg-amber-950/30" : ""}>
        <AnswerMarkdown content={message.content} citations={message.citations} onOpenCitation={onCite} />
      </div>
      {sources.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {sources.map((c) => (
            <button
              key={c.document_id}
              onClick={() => onCite(c)}
              className="inline-flex max-w-72 cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-200 px-2 py-1 text-[12px] text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              <FileText className="h-3 w-3 shrink-0" />
              <span className="truncate">{c.document_title}</span>
            </button>
          ))}
        </div>
      )}
      {message.model && <div className="text-[11.5px] text-zinc-400">{modelLabel(message.model)}</div>}
    </div>
  );
}

function SharedSource({ token, citation, onClose }: { token: string; citation: Citation | null; onClose: () => void }) {
  const chunk = useQuery({
    queryKey: ["shared", token, "chunk", citation?.chunk_id],
    queryFn: () => api<Chunk>(`/api/shared/${token}/chunks/${citation!.chunk_id}`),
    enabled: !!citation,
    staleTime: Infinity,
  });
  return (
    <Drawer
      open={!!citation}
      onClose={onClose}
      testId="source-drawer"
      title={citation ? `[${citation.n}] ${citation.document_title}` : ""}
      subtitle={citation ? [citation.collection_name, citation.heading_path, citation.page != null ? `p. ${citation.page}` : null].filter(Boolean).join(" · ") : undefined}
    >
      <div className="p-5">
        {chunk.isLoading && <Skeleton className="h-40" />}
        {chunk.isError && <p className="text-sm text-zinc-500">This passage is no longer available.</p>}
        {chunk.data && citation && (
          <div className="font-serif text-[15.5px] leading-[1.75] text-zinc-800 dark:text-zinc-200">
            <HighlightedPassage text={chunk.data.text} quote={citation.cited_text} />
          </div>
        )}
        <p className="mt-6 text-[12px] text-zinc-400">Shared links only expose the passages cited in this conversation.</p>
      </div>
    </Drawer>
  );
}

export function SharePage() {
  const { token = "" } = useParams();
  const [citation, setCitation] = useState<Citation | null>(null);
  const shared = useQuery({
    queryKey: ["shared", token],
    queryFn: () => api<SharedConversation>(`/api/shared/${token}`),
    retry: false,
  });
  const turns = shared.data ? groupTurns(shared.data.messages) : [];

  return (
    <div className="min-h-dvh bg-white dark:bg-zinc-950">
      <header className="sticky top-0 z-10 border-b border-zinc-100 bg-white/85 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/85">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-5">
          <Link to="/">
            <Logo />
          </Link>
          <Link to="/login">
            <Button size="sm" variant="outline">Try Footnote</Button>
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 pt-8 pb-20">
        {shared.isLoading && (
          <div className="space-y-4">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-32" />
          </div>
        )}
        {shared.isError && (
          <EmptyState icon={<Link2Off className="h-5 w-5" />} title="Link unavailable" description="This link is invalid or sharing was turned off." />
        )}
        {shared.data && (
          <>
            <div className="mb-8">
              <div className="text-[12.5px] text-zinc-500">
                Shared from <span className="font-medium text-zinc-700 dark:text-zinc-300">{shared.data.workspace_name}</span>
                {shared.data.shared_at && <> · {timeAgo(shared.data.shared_at)}</>}
              </div>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight">{shared.data.title}</h1>
            </div>
            <div className="space-y-8">
              {turns.map((turn) => {
                const answer = turn.answers[turn.answers.length - 1];
                return (
                  <div key={turn.user.id} className="space-y-4">
                    <UserBubble message={turn.user} />
                    {answer && <SharedAnswer message={answer} onCite={setCitation} />}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </main>
      <SharedSource token={token} citation={citation} onClose={() => setCitation(null)} />
    </div>
  );
}
