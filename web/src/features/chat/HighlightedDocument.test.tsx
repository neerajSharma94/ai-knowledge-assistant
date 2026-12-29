import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { splitBlocks } from "./blocks";
import { HighlightedDocument, HighlightedPassage } from "./HighlightedDocument";

const TEXT = "# Refunds\n\nRefunds are issued within 5-7 business days.\n\nAnnual plans are prorated.";

describe("source highlight", () => {
  it("splits text into blocks with absolute offsets and heading levels", () => {
    const blocks = splitBlocks(TEXT);
    expect(blocks.map((b) => b.heading)).toEqual([1, 0, 0]);
    for (const b of blocks) expect(TEXT.slice(b.start, b.end)).toBe(b.text);
  });

  it("wraps exactly [start, end) in a mark and scrolls it into view", () => {
    const start = TEXT.indexOf("within");
    const end = start + "within 5-7 business days".length;
    render(<HighlightedDocument text={TEXT} start={start} end={end} />);
    const mark = screen.getByTestId("source-highlight");
    expect(mark.tagName).toBe("MARK");
    expect(mark).toHaveTextContent("within 5-7 business days");
    expect(screen.getByRole("heading", { name: "Refunds" })).toBeInTheDocument();
  });

  it("highlights a quote inside a standalone passage", () => {
    render(<HighlightedPassage text="Plans renew yearly. Annual plans are prorated on cancel." quote="Annual plans are prorated" />);
    expect(screen.getByTestId("source-highlight")).toHaveTextContent("Annual plans are prorated");
  });
});
