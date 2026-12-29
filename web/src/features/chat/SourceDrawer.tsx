import { Download, FileText, Layers } from "lucide-react";
import { useState } from "react";
import { authFetch } from "../../api/client";
import { useDocument } from "../../api/queries";
import type { Citation } from "../../api/types";
import { Badge, Button, Drawer, Skeleton } from "../../components/ui";
import { useToast } from "../../components/toast";
import { HighlightedDocument } from "./HighlightedDocument";

export function SourceDrawer({
  workspaceId,
  citation,
  onClose,
}: {
  workspaceId: string;
  citation: Citation | null;
  onClose: () => void;
}) {
  const { data: doc, isLoading, error } = useDocument(workspaceId, citation?.document_id ?? null);
  const toast = useToast();
  const [downloading, setDownloading] = useState(false);

  async function download() {
    if (!doc) return;
    setDownloading(true);
    try {
      const res = await authFetch(`/api/workspaces/${workspaceId}/documents/${doc.id}/file`);
      if (!res.ok) throw new Error("Original file is not available for this document.");
      const url = URL.createObjectURL(await res.blob());
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Download failed");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Drawer
      open={!!citation}
      onClose={onClose}
      testId="source-drawer"
      width="max-w-2xl"
      title={
        <span className="flex items-center gap-2">
          <FileText className="h-4 w-4 shrink-0 text-brand-500" />
          <span className="truncate">{citation?.document_title}</span>
        </span>
      }
      subtitle={
        citation && (
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge tone="brand">Source {citation.n}</Badge>
            {citation.collection_name && (
              <Badge>
                <Layers className="h-3 w-3" />
                {citation.collection_name}
              </Badge>
            )}
            {citation.heading_path && <span className="truncate">{citation.heading_path}</span>}
            {citation.page != null && <span>· page {citation.page}</span>}
          </span>
        )
      }
      actions={
        doc?.source_type === "upload" ? (
          <Button size="sm" variant="outline" onClick={download} loading={downloading}>
            <Download className="h-3.5 w-3.5" /> Original
          </Button>
        ) : doc?.source_url ? (
          <a href={doc.source_url} target="_blank" rel="noreferrer">
            <Button size="sm" variant="outline">Open URL</Button>
          </a>
        ) : null
      }
    >
      {citation && (
        <div className="border-b border-amber-100 bg-amber-50/60 px-6 py-4 dark:border-amber-900/40 dark:bg-amber-950/20">
          <div className="mb-1 text-[11px] font-semibold tracking-wide text-amber-700 uppercase dark:text-amber-400">
            Cited passage
          </div>
          <blockquote className="font-serif text-[15px] leading-relaxed text-zinc-800 dark:text-zinc-200">
            “{citation.cited_text}”
          </blockquote>
        </div>
      )}
      <div className="px-6 py-6">
        {isLoading && (
          <div className="space-y-3">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        )}
        {error && <p className="text-sm text-red-600">Could not load this document.</p>}
        {doc?.content_text && citation && (
          <HighlightedDocument text={doc.content_text} start={citation.start} end={citation.end} />
        )}
      </div>
    </Drawer>
  );
}
