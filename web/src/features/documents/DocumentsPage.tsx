import { useQueryClient } from "@tanstack/react-query";
import { FileStack, FolderPlus, Link2, Search, Upload, UploadCloud } from "lucide-react";
import { useMemo, useRef, useState, type DragEvent } from "react";
import { api } from "../../api/client";
import { keys, useCollections, useDocuments, useWorkspaceMutations } from "../../api/queries";
import type { Collection, DocumentItem, UploadResult } from "../../api/types";
import { useToast } from "../../components/toast";
import { Button, Dialog, EmptyState, Input, Label, PageHeader, Skeleton, Spinner } from "../../components/ui";
import { cn } from "../../lib/format";
import { useWorkspace } from "../../lib/workspace";
import { DocumentDrawer } from "./DocumentDrawer";
import { COLLECTION_COLORS, collectionDot } from "./docMeta";
import { DocumentsTable } from "./DocumentsTable";

const ACCEPT = ".pdf,.md,.markdown,.html,.htm,.docx,.txt";

function CollectionDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { workspace } = useWorkspace();
  const m = useWorkspaceMutations(workspace.id);
  const toast = useToast();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState("indigo");
  async function submit() {
    try {
      await m.createCollection.mutateAsync({ name: name.trim(), description: description.trim(), color });
      toast.success(`Collection “${name.trim()}” created`);
      setName("");
      setDescription("");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create collection");
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New collection"
      description="Group related documents so questions can be scoped to them."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={!name.trim()} loading={m.createCollection.isPending}>Create</Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void submit();
        }}
      >
        <div>
          <Label htmlFor="col-name">Name</Label>
          <Input id="col-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Engineering handbook" />
        </div>
        <div>
          <Label htmlFor="col-desc">Description</Label>
          <Input id="col-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" />
        </div>
        <div>
          <Label>Color</Label>
          <div className="flex gap-2">
            {Object.keys(COLLECTION_COLORS).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={c}
                className={cn(
                  "h-6 w-6 cursor-pointer rounded-full ring-offset-2 dark:ring-offset-zinc-900",
                  collectionDot(c),
                  color === c ? "ring-2 ring-zinc-900 dark:ring-zinc-100" : "",
                )}
              />
            ))}
          </div>
        </div>
      </form>
    </Dialog>
  );
}

function UrlDialog({ open, onClose, collections, defaultCollection }: { open: boolean; onClose: () => void; collections: Collection[]; defaultCollection: string | null }) {
  const { workspace } = useWorkspace();
  const qc = useQueryClient();
  const toast = useToast();
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [collectionId, setCollectionId] = useState<string>(defaultCollection ?? collections[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const target = collectionId || defaultCollection || collections[0]?.id || "";
  async function submit() {
    setBusy(true);
    try {
      const res = await api<UploadResult>(`/api/workspaces/${workspace.id}/documents/url`, {
        method: "POST",
        json: { url: url.trim(), collection_id: target, title: title.trim() || undefined },
      });
      await qc.invalidateQueries({ queryKey: keys.documents(workspace.id) });
      await qc.invalidateQueries({ queryKey: keys.collections(workspace.id) });
      if (res.duplicate) toast.info("That URL is already in this workspace");
      else toast.success("URL added - fetching and indexing");
      setUrl("");
      setTitle("");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add URL");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add a web page"
      description="Footnote fetches the page, extracts the readable text and indexes it."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={busy} disabled={!/^https?:\/\/\S+$/.test(url.trim()) || !target}>Add URL</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <Label htmlFor="url">URL</Label>
          <Input id="url" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/docs/page" />
        </div>
        <div>
          <Label htmlFor="url-title">Title <span className="font-normal text-zinc-400">(optional)</span></Label>
          <Input id="url-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="url-col">Collection</Label>
          <select
            id="url-col"
            value={target}
            onChange={(e) => setCollectionId(e.target.value)}
            className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
          >
            {collections.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
      </div>
    </Dialog>
  );
}

interface UploadingFile {
  key: string;
  name: string;
}

export function DocumentsPage() {
  const { workspace } = useWorkspace();
  const collections = useCollections(workspace.id);
  const documents = useDocuments(workspace.id);
  const m = useWorkspaceMutations(workspace.id);
  const qc = useQueryClient();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState<UploadingFile[]>([]);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [urlOpen, setUrlOpen] = useState(false);
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DocumentItem | null>(null);

  const cols = useMemo(() => collections.data ?? [], [collections.data]);
  const uploadTarget = active ?? cols[0]?.id ?? null;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (documents.data ?? []).filter(
      (d) =>
        (!active || d.collection_id === active) &&
        (!q || d.title.toLowerCase().includes(q) || (d.filename ?? d.source_url ?? "").toLowerCase().includes(q)),
    );
  }, [documents.data, active, query]);
  const total = documents.data?.length ?? 0;

  async function uploadFiles(files: File[]) {
    if (!files.length) return;
    if (!uploadTarget) {
      toast.error("Create a collection first");
      return;
    }
    const batch = files.map((f, i) => ({ key: `${Date.now()}-${i}-${f.name}`, name: f.name }));
    setUploading((u) => [...u, ...batch]);
    const results = await Promise.allSettled(
      files.map(async (file, i) => {
        const form = new FormData();
        form.append("file", file);
        form.append("collection_id", uploadTarget);
        try {
          return await api<UploadResult>(`/api/workspaces/${workspace.id}/documents`, { method: "POST", body: form });
        } finally {
          setUploading((u) => u.filter((x) => x.key !== batch[i]!.key));
        }
      }),
    );
    await qc.invalidateQueries({ queryKey: keys.documents(workspace.id) });
    await qc.invalidateQueries({ queryKey: keys.collections(workspace.id) });
    const ok = results.filter((r) => r.status === "fulfilled").map((r) => (r as PromiseFulfilledResult<UploadResult>).value);
    const dupes = ok.filter((r) => r.duplicate);
    const fresh = ok.length - dupes.length;
    if (fresh) toast.success(`${fresh} file${fresh === 1 ? "" : "s"} uploaded - indexing now`);
    for (const d of dupes) toast.info(`“${d.document.title}” is already uploaded (identical content)`);
    results.forEach((r, i) => {
      if (r.status === "rejected") {
        toast.error(`${files[i]!.name}: ${r.reason instanceof Error ? r.reason.message : "upload failed"}`);
      }
    });
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    void uploadFiles(Array.from(e.dataTransfer.files));
  }

  async function run(label: string, fn: () => Promise<unknown>) {
    try {
      await fn();
      toast.success(label);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    }
  }

  return (
    <div
      className="relative min-h-full"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <PageHeader
        title="Documents"
        description="Everything Footnote can cite. Uploads are chunked, embedded and indexed in the background."
        actions={
          <>
            <Button variant="outline" onClick={() => setUrlOpen(true)} disabled={!cols.length}>
              <Link2 className="h-4 w-4" /> Add URL
            </Button>
            <Button onClick={() => inputRef.current?.click()} disabled={!cols.length}>
              <Upload className="h-4 w-4" /> Upload
            </Button>
          </>
        }
      />
      <input
        ref={inputRef}
        data-testid="upload-input"
        type="file"
        multiple
        accept={ACCEPT}
        className="sr-only"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void uploadFiles(files);
        }}
      />

      <div className="space-y-5 px-6 py-5 md:px-8">
        {/* Collections */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setActive(null)}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-[13px] font-medium transition-colors",
              active === null
                ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                : "border-zinc-200 text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900",
            )}
          >
            All documents <span className="tabular-nums opacity-60">{total}</span>
          </button>
          {collections.isLoading && <Skeleton className="h-8 w-40" />}
          {cols.map((c) => (
            <button
              key={c.id}
              onClick={() => setActive(c.id === active ? null : c.id)}
              title={c.description || undefined}
              className={cn(
                "inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-[13px] font-medium transition-colors",
                active === c.id
                  ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                  : "border-zinc-200 text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900",
              )}
            >
              <span className={cn("h-2 w-2 rounded-full", collectionDot(c.color))} />
              {c.name}
              <span className="tabular-nums opacity-60">{c.document_count}</span>
            </button>
          ))}
          <button
            onClick={() => setCollectionOpen(true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-zinc-300 px-3 py-1.5 text-[13px] font-medium text-zinc-500 hover:border-zinc-400 hover:text-zinc-800 dark:border-zinc-700 dark:hover:text-zinc-200"
          >
            <FolderPlus className="h-3.5 w-3.5" /> New collection
          </button>
        </div>

        {/* Dropzone */}
        <button
          onClick={() => inputRef.current?.click()}
          disabled={!cols.length}
          className={cn(
            "flex w-full cursor-pointer items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-5 text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-60",
            dragging
              ? "border-brand-400 bg-brand-50 text-brand-700 dark:border-brand-600 dark:bg-brand-950/40 dark:text-brand-300"
              : "border-zinc-200 text-zinc-500 hover:border-zinc-300 hover:bg-zinc-50/60 dark:border-zinc-800 dark:hover:bg-zinc-900/40",
          )}
        >
          <UploadCloud className="h-5 w-5 shrink-0" />
          <span>
            <span className="font-medium text-zinc-800 dark:text-zinc-200">Drop files here</span> or click to browse · PDF, Markdown,
            HTML, DOCX, TXT
            {uploadTarget && (
              <>
                {" "}· into <span className="font-medium text-zinc-700 dark:text-zinc-300">{cols.find((c) => c.id === uploadTarget)?.name}</span>
              </>
            )}
          </span>
        </button>

        {uploading.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {uploading.map((u) => (
              <span key={u.key} className="inline-flex items-center gap-2 rounded-lg bg-zinc-100 px-2.5 py-1 text-[12px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                <Spinner className="h-3 w-3" /> Uploading {u.name}
              </span>
            ))}
          </div>
        )}

        {/* Search + table */}
        <div className="flex items-center gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by title or filename" className="pl-9" aria-label="Search documents" />
          </div>
          <span className="text-[12.5px] whitespace-nowrap text-zinc-400">
            {visible.length} of {total}
          </span>
        </div>

        {documents.isLoading ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800">
            <EmptyState
              icon={<FileStack className="h-5 w-5" />}
              title={total === 0 ? "No documents yet" : "No matching documents"}
              description={total === 0 ? "Upload a few files or add a URL - answers can only cite what's indexed here." : "Try a different search or collection."}
              action={
                total === 0 && cols.length > 0 ? (
                  <Button onClick={() => inputRef.current?.click()}>
                    <Upload className="h-4 w-4" /> Upload files
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <DocumentsTable
            documents={visible}
            collections={cols}
            onOpen={(d) => setOpenDoc(d.id)}
            onRetry={(d) => void run(`Retrying “${d.title}”`, () => m.retryDocument.mutateAsync(d.id))}
            onReingest={(d) => void run(`Re-ingesting “${d.title}”`, () => m.reingestDocument.mutateAsync(d.id))}
            onDelete={setDeleting}
          />
        )}
      </div>

      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center bg-brand-500/10 backdrop-blur-[1px]">
          <div className="rounded-2xl border-2 border-dashed border-brand-400 bg-white px-10 py-8 text-center shadow-xl dark:bg-zinc-900">
            <UploadCloud className="mx-auto h-8 w-8 text-brand-500" />
            <p className="mt-2 text-sm font-medium">Drop to upload</p>
          </div>
        </div>
      )}

      <CollectionDialog open={collectionOpen} onClose={() => setCollectionOpen(false)} />
      {urlOpen && <UrlDialog open onClose={() => setUrlOpen(false)} collections={cols} defaultCollection={uploadTarget} />}
      <DocumentDrawer documentId={openDoc} onClose={() => setOpenDoc(null)} collections={cols} />
      <Dialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete document?"
        description={deleting ? `“${deleting.title}” and its ${deleting.chunk_count} chunks will be removed from search.` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
            <Button
              variant="danger"
              loading={m.deleteDocument.isPending}
              onClick={async () => {
                if (!deleting) return;
                await run("Document deleted", () => m.deleteDocument.mutateAsync(deleting.id));
                setDeleting(null);
              }}
            >
              Delete
            </Button>
          </>
        }
      />
    </div>
  );
}
