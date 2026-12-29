import {
  AlertTriangle,
  FileCode2,
  FileText,
  FileType2,
  Globe,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import type { Collection, DocumentItem } from "../../api/types";
import { Badge, MenuItem, Popover } from "../../components/ui";
import { cn, formatBytes, formatNumber, timeAgo } from "../../lib/format";
import { collectionDot, typeLabel } from "./docMeta";


export function DocTypeIcon({ doc, className = "h-4 w-4" }: { doc: Pick<DocumentItem, "mime_type" | "source_type" | "filename">; className?: string }) {
  if (doc.source_type === "url") return <Globe className={cn(className, "text-sky-500")} />;
  const m = doc.mime_type;
  if (m.includes("pdf")) return <FileType2 className={cn(className, "text-red-500")} />;
  if (m.includes("html")) return <FileCode2 className={cn(className, "text-orange-500")} />;
  if (m.includes("word") || m.includes("docx")) return <FileText className={cn(className, "text-blue-600")} />;
  if (m.includes("markdown")) return <FileCode2 className={cn(className, "text-zinc-500")} />;
  return <FileText className={cn(className, "text-zinc-400")} />;
}


const STAGE_LABEL: Record<string, string> = {
  queued: "Queued",
  extracting: "Extracting text",
  fetching: "Fetching page",
  chunking: "Chunking",
  embedding: "Embedding",
  indexing: "Indexing",
  retrying: "Retrying",
};

export function StatusCell({ doc, onRetry }: { doc: DocumentItem; onRetry: () => void }) {
  if (doc.status === "ready") {
    return (
      <Badge tone="green" data-testid="doc-status" data-status="ready">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Ready
      </Badge>
    );
  }
  if (doc.status === "failed") {
    return (
      <div className="flex flex-col items-start gap-1">
        <div className="flex items-center gap-2">
          <Badge tone="red" data-testid="doc-status" data-status="failed">
            <AlertTriangle className="h-3 w-3" /> Failed
          </Badge>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onRetry();
            }}
            className="inline-flex cursor-pointer items-center gap-1 text-[12px] font-medium text-brand-600 hover:underline dark:text-brand-400"
          >
            <RotateCcw className="h-3 w-3" /> Retry
          </button>
        </div>
        {doc.error && (
          <span className="line-clamp-2 max-w-64 text-[11.5px] text-red-600/90 dark:text-red-400/90" title={doc.error}>
            {doc.error}
          </span>
        )}
      </div>
    );
  }
  const pct = Math.max(0, Math.min(100, Math.round(doc.progress)));
  const stage = STAGE_LABEL[doc.stage] ?? (doc.stage ? doc.stage[0]!.toUpperCase() + doc.stage.slice(1) : "Queued");
  return (
    <div className="flex w-40 flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <Badge tone={doc.status === "queued" ? "zinc" : "blue"} data-testid="doc-status" data-status={doc.status}>
          <span className={cn("h-1.5 w-1.5 rounded-full", doc.status === "queued" ? "bg-zinc-400" : "animate-pulse bg-sky-500")} />
          {doc.status === "queued" ? "Queued" : "Processing"}
        </Badge>
        <span className="text-[11px] text-zinc-400 tabular-nums">{pct}%</span>
      </div>
      <div
        className="h-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${doc.title} progress`}
      >
        <div className="h-full rounded-full bg-sky-500 transition-[width] duration-500" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-[11px] text-zinc-500">{stage}</span>
    </div>
  );
}

function RowMenu({
  doc,
  onReingest,
  onDelete,
}: {
  doc: DocumentItem;
  onReingest: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
        aria-label={`Actions for ${doc.title}`}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} align="right" className="w-44">
        <MenuItem
          icon={<RefreshCw className="h-3.5 w-3.5" />}
          onClick={() => {
            setOpen(false);
            onReingest();
          }}
        >
          Re-ingest
        </MenuItem>
        <MenuItem
          danger
          icon={<Trash2 className="h-3.5 w-3.5" />}
          onClick={() => {
            setOpen(false);
            onDelete();
          }}
        >
          Delete
        </MenuItem>
      </Popover>
    </div>
  );
}

export function DocumentsTable({
  documents,
  collections,
  onOpen,
  onRetry,
  onReingest,
  onDelete,
}: {
  documents: DocumentItem[];
  collections: Collection[];
  onOpen: (doc: DocumentItem) => void;
  onRetry: (doc: DocumentItem) => void;
  onReingest: (doc: DocumentItem) => void;
  onDelete: (doc: DocumentItem) => void;
}) {
  const byId = new Map(collections.map((c) => [c.id, c]));
  return (
    <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
      <table className="w-full min-w-[760px] text-left text-[13px]">
        <thead className="bg-zinc-50/80 text-[11.5px] font-medium tracking-wide text-zinc-500 uppercase dark:bg-zinc-900/60">
          <tr>
            <th className="py-2.5 pr-3 pl-4 font-medium">Title</th>
            <th className="px-3 py-2.5 font-medium">Collection</th>
            <th className="px-3 py-2.5 font-medium">Type</th>
            <th className="px-3 py-2.5 text-right font-medium">Size</th>
            <th className="px-3 py-2.5 text-right font-medium">Chunks</th>
            <th className="px-3 py-2.5 font-medium">Status</th>
            <th className="w-10 px-2 py-2.5" />
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
          {documents.map((doc) => {
            const col = byId.get(doc.collection_id);
            return (
              <tr
                key={doc.id}
                data-testid="doc-row"
                data-status={doc.status}
                onClick={() => onOpen(doc)}
                className="cursor-pointer align-top transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-900/50"
              >
                <td className="py-3 pr-3 pl-4">
                  <div className="flex items-start gap-2.5">
                    <span className="mt-0.5 shrink-0">
                      <DocTypeIcon doc={doc} />
                    </span>
                    <div className="min-w-0">
                      <div className="max-w-[340px] truncate font-medium text-zinc-900 dark:text-zinc-100">{doc.title}</div>
                      <div className="max-w-[340px] truncate text-[12px] text-zinc-400">
                        {doc.source_type === "url" ? doc.source_url : doc.filename} · {timeAgo(doc.created_at)}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-3">
                  {col ? (
                    <span className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
                      <span className={cn("h-2 w-2 rounded-full", collectionDot(col.color))} />
                      {col.name}
                    </span>
                  ) : (
                    <span className="text-zinc-400">-</span>
                  )}
                </td>
                <td className="px-3 py-3 text-[12px] font-medium text-zinc-500">{typeLabel(doc)}</td>
                <td className="px-3 py-3 text-right text-zinc-600 tabular-nums dark:text-zinc-400">
                  {doc.size_bytes ? formatBytes(doc.size_bytes) : "-"}
                </td>
                <td className="px-3 py-3 text-right text-zinc-600 tabular-nums dark:text-zinc-400">
                  {doc.status === "ready" ? formatNumber(doc.chunk_count) : "-"}
                </td>
                <td className="px-3 py-3">
                  <StatusCell doc={doc} onRetry={() => onRetry(doc)} />
                </td>
                <td className="px-2 py-2.5">
                  <RowMenu doc={doc} onReingest={() => onReingest(doc)} onDelete={() => onDelete(doc)} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
