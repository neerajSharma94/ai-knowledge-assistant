import { ArrowDown, BookOpenText, Link2, MessageSquareQuote, Share2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import {
  useCollections,
  useConversation,
  useConversations,
  useDocuments,
  useMeta,
  useWorkspaceMutations,
} from "../../api/queries";
import type { Citation, Filters, Message } from "../../api/types";
import { Badge, Button, Dialog, Input, Skeleton } from "../../components/ui";
import { useToast } from "../../components/toast";
import { useWorkspace } from "../../lib/workspace";
import { Composer } from "./Composer";
import { groupTurns } from "./turns";
import { EXAMPLE_QUESTIONS } from "./examples";
import { AssistantMessage, UserBubble } from "./MessageView";
import { SourceDrawer } from "./SourceDrawer";
import { useChatStream } from "./useChatStream";

const DEMO = import.meta.env.VITE_DEMO === "1";
const DEMO_CHIP =
  "group flex h-full w-full cursor-pointer items-start gap-2.5 rounded-xl border border-zinc-200 bg-white p-3 text-left text-sm text-zinc-700 shadow-xs transition hover:-translate-y-px hover:border-brand-300 hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-brand-700";


export function ShareDialog({
  open,
  onClose,
  conversationId,
  shareToken,
}: {
  open: boolean;
  onClose: () => void;
  conversationId: string;
  shareToken: string | null;
}) {
  const { workspace } = useWorkspace();
  const m = useWorkspaceMutations(workspace.id);
  const toast = useToast();
  const [url, setUrl] = useState<string | null>(shareToken ? `${window.location.origin}${import.meta.env.BASE_URL}share/${shareToken}` : null);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Share conversation"
      description="Anyone with the link can read this conversation and the passages it cites - nothing else in the workspace."
      footer={
        url ? (
          <>
            <Button
              variant="ghost"
              onClick={async () => {
                await m.unshare.mutateAsync(conversationId);
                setUrl(null);
                toast.success("Sharing turned off");
              }}
            >
              Stop sharing
            </Button>
            <Button
              variant="primary"
              onClick={async () => {
                await navigator.clipboard?.writeText(url);
                toast.success("Link copied");
              }}
            >
              Copy link
            </Button>
          </>
        ) : (
          <Button
            variant="primary"
            loading={m.share.isPending}
            onClick={async () => {
              const res = await m.share.mutateAsync(conversationId);
              setUrl(`${window.location.origin}${import.meta.env.BASE_URL}share/${res.share_token}`);
            }}
          >
            <Link2 className="h-4 w-4" /> Create read-only link
          </Button>
        )
      }
    >
      {url ? (
        <Input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Share link" />
      ) : (
        <p className="text-sm text-zinc-500">This conversation is private.</p>
      )}
    </Dialog>
  );
}

export function ChatPage() {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const { workspace } = useWorkspace();
  const ws = workspace.id;
  const meta = useMeta();
  const collections = useCollections(ws);
  const documents = useDocuments(ws);
  const conversations = useConversations(ws);
  const conversation = useConversation(ws, conversationId);
  const mutations = useWorkspaceMutations(ws);
  const { stream, send, regenerate, stop } = useChatStream(ws);
  const toast = useToast();
  const [citation, setCitation] = useState<Citation | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [variantIndex, setVariantIndex] = useState<Record<string, number>>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);

  const models = meta.data?.models ?? [];
  const defaultModel = meta.data?.answer_model ?? models[0] ?? "";
  const running = !!stream?.running;
  const convSummary = conversations.data?.find((c) => c.id === conversationId);

  const turns = useMemo(() => groupTurns(conversation.data?.messages ?? []), [conversation.data]);
  const liveStream = stream && stream.conversationId === conversationId ? stream : null;
  const liveUserPending =
    liveStream?.userMessage && !turns.some((t) => t.user.id === liveStream.userMessage!.id) ? liveStream.userMessage : null;
  const liveAnswerPersisted = liveStream ? turns.some((t) => t.answers.some((a) => a.id === liveStream.assistant.id)) : false;

  const scrollToBottom = useCallback((smooth = true) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  useEffect(() => {
    if (atBottom) scrollToBottom(false);
  }, [liveStream?.assistant.content, liveStream?.assistant.tool_steps.length, turns.length, atBottom, scrollToBottom]);

  // Reset per-conversation view state when switching threads (render-phase reset, no effect).
  const [viewedConversation, setViewedConversation] = useState(conversationId);
  if (viewedConversation !== conversationId) {
    setViewedConversation(conversationId);
    setVariantIndex({});
    setAtBottom(true);
  }

  async function handleSend(content: string, filters: Filters, model: string) {
    let id = conversationId;
    if (!id) {
      try {
        const conv = await mutations.createConversation.mutateAsync();
        id = conv.id;
        navigate(`/chat/${id}`);
      } catch {
        toast.error("Could not start a conversation");
        return;
      }
    }
    setAtBottom(true);
    const result = await send({ conversationId: id, content, filters, model });
    if (result.error) toast.error(result.error);
  }

  async function handleRegenerate(answer: Message, model: string | null) {
    if (!conversationId) return;
    const result = await regenerate(conversationId, answer.id, answer.reply_to_id, model);
    if (answer.reply_to_id) setVariantIndex((v) => ({ ...v, [answer.reply_to_id!]: Number.MAX_SAFE_INTEGER }));
    if (result.error) toast.error(result.error);
  }

  const feedback = useCallback(
    async (messageId: string, rating: 1 | -1, comment: string | null) => {
      try {
        await mutations.feedback.mutateAsync({ messageId, rating, comment });
        if (comment) toast.success("Thanks for the feedback");
      } catch {
        toast.error("Could not save feedback");
      }
    },
    [mutations.feedback, toast],
  );

  const quickSend = (q: string) => void handleSend(q, {}, defaultModel);
  const showEmpty = !conversationId || (conversation.isSuccess && turns.length === 0 && !liveStream);
  const docCount = documents.data?.filter((d) => d.status === "ready").length ?? 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {conversationId && (
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-zinc-100 px-4 md:px-6 dark:border-zinc-800/70">
          <h1 className="min-w-0 truncate text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">
            {convSummary?.title ?? conversation.data?.title ?? "Conversation"}
          </h1>
          {convSummary?.share_token && (
            <Badge tone="green">
              <Link2 className="h-3 w-3" /> Shared
            </Badge>
          )}
          <div className="ml-auto">
            <Button size="sm" variant="outline" onClick={() => setShareOpen(true)}>
              <Share2 className="h-3.5 w-3.5" /> Share
            </Button>
          </div>
        </header>
      )}

      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
        }}
        className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto scrollbar-thin"
      >
        {showEmpty ? (
          <div
            className={
              DEMO
                ? "mx-auto flex min-h-full max-w-4xl flex-col justify-center px-5 py-8"
                : "mx-auto flex min-h-full max-w-2xl flex-col justify-center px-5 py-12"
            }
          >
            <div className="mb-8 text-center">
              <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-lg shadow-brand-500/25">
                <MessageSquareQuote className="h-7 w-7" />
              </div>
              <h2 className="font-serif text-[28px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                Ask your documents anything
              </h2>
              <p className="mt-2 text-[15px] text-zinc-500 dark:text-zinc-400">
                Answers are grounded in {docCount ? `${docCount} indexed document${docCount === 1 ? "" : "s"}` : "your workspace"}, with
                a citation for every claim.
              </p>
            </div>
            <div className={DEMO ? "grid gap-2 sm:grid-cols-3" : "grid gap-2 sm:grid-cols-2"}>
              {EXAMPLE_QUESTIONS.map((q, i) => {
                const chip = (
                  <button
                    key={q}
                    onClick={() => quickSend(q)}
                    disabled={running}
                    className={
                      DEMO
                        ? DEMO_CHIP
                        : "group flex cursor-pointer items-start gap-2.5 rounded-xl border border-zinc-200 bg-white p-3.5 text-left text-sm text-zinc-700 shadow-xs transition hover:-translate-y-px hover:border-brand-300 hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-brand-700"
                    }
                  >
                    <BookOpenText className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
                    {q}
                  </button>
                );
                // The demo has a longer list; phones show the first four.
                return DEMO && i >= 4 ? (
                  <div key={q} className="hidden sm:block">
                    {chip}
                  </div>
                ) : (
                  chip
                );
              })}
            </div>
            {docCount === 0 && documents.isSuccess && (
              <p className="mt-6 text-center text-sm text-zinc-500">
                No documents yet -{" "}
                <button onClick={() => navigate("/documents")} className="font-medium text-brand-600 hover:underline">
                  upload some
                </button>{" "}
                to get started.
              </p>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-7 px-4 py-8 md:px-6">
            {conversation.isLoading && (
              <div className="space-y-6">
                <Skeleton className="ml-auto h-10 w-2/3 rounded-2xl" />
                <Skeleton className="h-24 w-full" />
              </div>
            )}
            {turns.map((turn) => {
              const liveHere = liveStream && !liveAnswerPersisted && liveStream.assistant.reply_to_id === turn.user.id;
              const answers = turn.answers;
              const total = answers.length + (liveHere ? 1 : 0);
              const requested = variantIndex[turn.user.id] ?? total - 1;
              const idx = Math.min(Math.max(requested, 0), total - 1);
              const showLive = liveHere && idx === total - 1;
              const current = showLive ? liveStream!.assistant : answers[idx];
              return (
                <div key={turn.user.id} className="space-y-5">
                  <UserBubble message={turn.user} />
                  {current && (
                    <AssistantMessage
                      message={current}
                      streaming={showLive ? liveStream!.running : false}
                      models={models}
                      variants={{
                        index: idx,
                        total,
                        onPrev: () => setVariantIndex((v) => ({ ...v, [turn.user.id]: idx - 1 })),
                        onNext: () => setVariantIndex((v) => ({ ...v, [turn.user.id]: idx + 1 })),
                      }}
                      onOpenCitation={setCitation}
                      onSuggestion={quickSend}
                      onRegenerate={running ? undefined : (model) => handleRegenerate(current, model)}
                      onFeedback={(rating, comment) => feedback(current.id, rating, comment)}
                    />
                  )}
                </div>
              );
            })}
            {liveUserPending && liveStream && (
              <div className="space-y-5">
                <UserBubble message={liveUserPending} />
                <AssistantMessage message={liveStream.assistant} streaming={liveStream.running} models={models} onOpenCitation={setCitation} />
              </div>
            )}
          </div>
        )}
        {!atBottom && !showEmpty && (
          <button
            onClick={() => scrollToBottom()}
            className="sticky bottom-3 left-1/2 mx-auto flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-zinc-200 bg-white shadow-md dark:border-zinc-700 dark:bg-zinc-800"
            aria-label="Scroll to latest"
          >
            <ArrowDown className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="shrink-0 px-4 pt-2 pb-4 md:px-6">
        <div className="mx-auto max-w-3xl">
          <Composer
            onSend={handleSend}
            onStop={stop}
            running={running}
            collections={collections.data ?? []}
            documents={documents.data ?? []}
            models={models}
            defaultModel={defaultModel}
            autoFocus
          />
          <p className="mt-2 hidden text-center text-[11px] text-zinc-400 sm:block">
            Answers cite your documents. Click a numbered chip to see the exact passage.
          </p>
        </div>
      </div>

      <SourceDrawer workspaceId={ws} citation={citation} onClose={() => setCitation(null)} />
      {conversationId && shareOpen && (
        <ShareDialog
          open
          onClose={() => setShareOpen(false)}
          conversationId={conversationId}
          shareToken={convSummary?.share_token ?? null}
        />
      )}
    </div>
  );
}
