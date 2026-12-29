import { Download, ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { authFetch } from "../../api/client";
import { useChunks, useDocument, useWorkspaceMutations } from "../../api/queries";
import type { Collection } from "../../api/types";
import { useToast } from "../../components/toast";
import { Button, Drawer, Skeleton } from "../../components/ui";
import { cn, formatBytes, formatNumber, timeAgo } from "../../lib/format";
import { useWorkspace } from "../../lib/workspace";
import { collectionDot, typeLabel } from "./docMeta";
import { DocTypeIcon, StatusCell } from "./DocumentsTable";

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[11.5px] font-medium tracking-wide text-zinc-400 uppercase">{label}</dt>
      <dd className="mt-0.5 text-[13px] text-zinc-800 dark:text-zinc-200">{children}</dd>
    </div>
  );
}

export function DocumentDrawer({ documentId, onClose, collections }: { documentId: string | null; onClose: () => void; collections: Collection[] }) {
  const { workspace } = useWorkspace();
  const doc = useDocument(workspace.id, documentId);
  const chunks = useChunks(workspace.id, documentId);
  const toast = useToast();
  const m = useWorkspaceMutations(workspace.id);
  const [downloading, setDownloading] = useState(false);
  const d = doc.data;
  const col = collections.find((c) => c.id === d?.collection_id);

  async function download() {
    if (!d) return;
    setDownloading(true);
    try {
      const res = await authFetch(`/api/workspaces/${workspace.id}/documents/${d.id}/file`);
      if (!res.ok) throw new Error("Download failed");
      const blob = await res.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = d.filename ?? d.title;
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Download failed");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Drawer
      open={!!documentId}
      onClose={onClose}
      width="max-w-2xl"
      title={
        <span className="flex items-center gap-2">
          {d && <DocTypeIcon doc={d} />}
          {d?.title ?? "Document"}
        </span>
      }
      subtitle={d ? (d.source_type === "url" ? d.source_url : d.filename) : undefined}
      actions={
        d &&
        (d.source_type === "url" && d.source_url ? (
          <a href={d.source_url} target="_blank" rel="noreferrer">
            <Button size="sm" variant="outline">
              <ExternalLink className="h-3.5 w-3.5" /> Open
            </Button>
          </a>
        ) : (
          <Button size="sm" variant="outline" onClick={download} loading={downloading}>
            <Download className="h-3.5 w-3.5" /> Original
          </Button>
        ))
      }
    >
      {!d ? (
        <div className="space-y-3 p-5">
          <Skeleton className="h-20" />
          <Skeleton className="h-40" />
        </div>
      ) : (
        <div className="space-y-6 p-5">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-xl border border-zinc-100 bg-zinc-50/60 p-4 sm:grid-cols-3 dark:border-zinc-800 dark:bg-zinc-900/40">
            <Meta label="Status">
              <StatusCell doc={d} onRetry={() => m.retryDocument.mutate(d.id, { onSuccess: () => void doc.refetch() })} />
            </Meta>
            <Meta label="Collection">
              {col ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className={cn("h-2 w-2 rounded-full", collectionDot(col.color))} />
                  {col.name}
                </span>
              ) : (
                "-"
              )}
            </Meta>
            <Meta label="Type">{typeLabel(d)}</Meta>
            <Meta label="Size">{d.size_bytes ? formatBytes(d.size_bytes) : "-"}</Meta>
            <Meta label="Pages">{d.page_count ?? "-"}</Meta>
            <Meta label="Chunks / tokens">
              {formatNumber(d.chunk_count)} / {formatNumber(d.token_count)}
            </Meta>
            <Meta label="Added">{timeAgo(d.created_at)}</Meta>
            <Meta label="Indexed">{d.processed_at ? timeAgo(d.processed_at) : "-"}</Meta>
            <Meta label="Attempts">{d.attempts}</Meta>
          </dl>
          {d.error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              {d.error}
            </div>
          )}
          <section>
            <h3 className="mb-2 text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
              Chunks <span className="font-normal text-zinc-400">({chunks.data?.length ?? 0})</span>
            </h3>
            {chunks.isLoading && <Skeleton className="h-32" />}
            {chunks.data?.length === 0 && <p className="text-[13px] text-zinc-500">No chunks yet.</p>}
            <ol className="space-y-2.5">
              {chunks.data?.map((c) => (
                <li key={c.id} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                  <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-zinc-400">
                    <span className="font-mono font-medium text-zinc-500">#{c.ord}</span>
                    {c.heading_path && <span className="truncate text-zinc-600 dark:text-zinc-300">{c.heading_path}</span>}
                    {c.page_start != null && (
                      <span>
                        p. {c.page_start}
                        {c.page_end != null && c.page_end !== c.page_start ? `-${c.page_end}` : ""}
                      </span>
                    )}
                    <span className="ml-auto tabular-nums">
                      {c.token_count} tok · chars {c.char_start}-{c.char_end}
                    </span>
                  </div>
                  <p className="line-clamp-6 text-[13px] leading-relaxed whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">{c.text.replace(/\n{2,}/g, "\n")}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
    </Drawer>
  );
}
