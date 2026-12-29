import type { DocumentItem } from "../../api/types";

export const COLLECTION_COLORS: Record<string, string> = {
  indigo: "bg-indigo-500",
  emerald: "bg-emerald-500",
  amber: "bg-amber-500",
  rose: "bg-rose-500",
  sky: "bg-sky-500",
  violet: "bg-violet-500",
  zinc: "bg-zinc-500",
};

export function collectionDot(color: string): string {
  return COLLECTION_COLORS[color] ?? "bg-indigo-500";
}

export function typeLabel(doc: Pick<DocumentItem, "mime_type" | "source_type" | "filename">): string {
  if (doc.source_type === "url") return "URL";
  const ext = doc.filename?.split(".").pop();
  if (ext && ext !== doc.filename) return ext.toUpperCase();
  return doc.mime_type.split("/").pop()?.toUpperCase() ?? "FILE";
}
