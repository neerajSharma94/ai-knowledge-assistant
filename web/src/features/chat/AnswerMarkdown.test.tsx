import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Citation } from "../../api/types";
import { AnswerMarkdown } from "./AnswerMarkdown";

const cite = (n: number, title: string): Citation => ({
  n,
  chunk_id: `c${n}`,
  document_id: `d${n}`,
  document_title: title,
  collection_name: "Handbook",
  heading_path: "Policies > Leave",
  page: null,
  cited_text: `Quoted passage ${n}`,
  start: 0,
  end: 10,
});

describe("AnswerMarkdown citations", () => {
  it("renders [n](#cite-n) markers as citation chips, not links", () => {
    render(
      <AnswerMarkdown
        content={"Employees get **20 days** of leave [1](#cite-1) and can carry over five [2](#cite-2).\n\n- See [docs](https://example.com)"}
        citations={[cite(1, "Leave policy"), cite(2, "Carry-over FAQ")]}
      />,
    );
    const chips = screen.getAllByTestId("citation-chip");
    expect(chips.map((c) => c.textContent)).toEqual(["1", "2"]);
    expect(chips[0]).toHaveAccessibleName("Source 1: Leave policy");
    // Hover card carries title + cited text.
    expect(screen.getByText("Quoted passage 2")).toBeInTheDocument();
    // Normal links still render as links.
    expect(screen.getByRole("link", { name: "docs" })).toHaveAttribute("href", "https://example.com");
    expect(screen.getByText("20 days").tagName).toBe("STRONG");
  });

  it("opens the matching citation on click", async () => {
    const onOpen = vi.fn();
    render(<AnswerMarkdown content="Fact [1](#cite-1)." citations={[cite(1, "Leave policy")]} onOpenCitation={onOpen} />);
    await userEvent.click(screen.getByTestId("citation-chip"));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ chunk_id: "c1" }));
  });
});
