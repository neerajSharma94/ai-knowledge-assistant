import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Collection, DocumentItem } from "../../api/types";
import { DocumentsTable } from "./DocumentsTable";

const collection: Collection = { id: "col1", name: "Support", description: "", color: "emerald", created_at: "2026-12-01T00:00:00Z", document_count: 3 };

function doc(partial: Partial<DocumentItem>): DocumentItem {
  return {
    id: "d",
    collection_id: "col1",
    title: "Doc",
    source_type: "upload",
    filename: "doc.md",
    source_url: null,
    mime_type: "text/markdown",
    size_bytes: 2048,
    status: "ready",
    stage: "ready",
    progress: 100,
    attempts: 1,
    error: null,
    chunk_count: 12,
    page_count: null,
    token_count: 3000,
    created_at: "2026-12-20T00:00:00Z",
    updated_at: "2026-12-20T00:00:00Z",
    processed_at: "2026-12-20T00:00:00Z",
    uploaded_by: null,
    ...partial,
  };
}

const docs = [
  doc({ id: "a", title: "Refund policy" }),
  doc({ id: "b", title: "Pricing guide", filename: "pricing.pdf", mime_type: "application/pdf", status: "processing", stage: "embedding", progress: 62, chunk_count: 0 }),
  doc({ id: "c", title: "Broken scan", filename: "scan.pdf", mime_type: "application/pdf", status: "failed", stage: "failed", progress: 0, error: "No extractable text (scanned PDF?)" }),
];

function setup() {
  const handlers = { onOpen: vi.fn(), onRetry: vi.fn(), onReingest: vi.fn(), onDelete: vi.fn() };
  render(<DocumentsTable documents={docs} collections={[collection]} {...handlers} />);
  return handlers;
}

describe("DocumentsTable", () => {
  it("renders one row per document with its status", () => {
    setup();
    const rows = screen.getAllByTestId("doc-row");
    expect(rows).toHaveLength(3);
    expect(screen.getAllByTestId("doc-status").map((s) => s.getAttribute("data-status"))).toEqual(["ready", "processing", "failed"]);
    expect(within(rows[0]!).getByText("12")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("Support")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("2.0 KB")).toBeInTheDocument();
  });

  it("shows progress and stage while processing", () => {
    setup();
    const row = screen.getAllByTestId("doc-row")[1]!;
    expect(within(row).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "62");
    expect(within(row).getByText("62%")).toBeInTheDocument();
    expect(within(row).getByText("Embedding")).toBeInTheDocument();
  });

  it("shows the error and a Retry action for failed documents", async () => {
    const h = setup();
    const row = screen.getAllByTestId("doc-row")[2]!;
    expect(within(row).getByText(/No extractable text/)).toBeInTheDocument();
    await userEvent.click(within(row).getByRole("button", { name: /retry/i }));
    expect(h.onRetry).toHaveBeenCalledWith(expect.objectContaining({ id: "c" }));
    expect(h.onOpen).not.toHaveBeenCalled();
  });

  it("opens a row and exposes re-ingest / delete in the row menu", async () => {
    const h = setup();
    await userEvent.click(screen.getByText("Refund policy"));
    expect(h.onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for Refund policy" }));
    await userEvent.click(screen.getByRole("button", { name: /delete/i }));
    expect(h.onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
  });
});
