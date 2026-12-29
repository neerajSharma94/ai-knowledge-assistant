import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { matchCommands } from "./commands";
import { Composer } from "./Composer";

function setup() {
  const onSend = vi.fn();
  render(
    <Composer
      onSend={onSend}
      onStop={() => undefined}
      running={false}
      collections={[]}
      documents={[]}
      models={["claude-sonnet-5-6", "claude-haiku-5-5"]}
      defaultModel="claude-sonnet-5-6"
    />,
  );
  return { onSend, input: screen.getByTestId("composer-input") as HTMLTextAreaElement };
}

describe("slash command menu", () => {
  it("filters commands by prefix", () => {
    expect(matchCommands("/s").map((c) => c.name)).toEqual(["search", "summarize"]);
    expect(matchCommands("/search foo")).toEqual([]);
    expect(matchCommands("hello")).toEqual([]);
  });

  it("supports arrow keys, Enter to complete and Escape to dismiss", async () => {
    const user = userEvent.setup();
    const { input, onSend } = setup();
    await user.type(input, "/");
    let options = screen.getAllByRole("option");
    expect(options).toHaveLength(4);
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowDown}{ArrowDown}");
    options = screen.getAllByRole("option");
    expect(options[2]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowUp}");
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{Enter}");
    expect(input.value).toBe("/docs ");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onSend).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, "/he");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("wraps around and completes with Tab", async () => {
    const user = userEvent.setup();
    const { input } = setup();
    await user.type(input, "/s");
    await user.keyboard("{ArrowUp}{Tab}");
    expect(input.value).toBe("/summarize ");
  });

  it("sends on Enter and keeps newlines on Shift+Enter", async () => {
    const user = userEvent.setup();
    const { input, onSend } = setup();
    await user.type(input, "line one{Shift>}{Enter}{/Shift}line two{Enter}");
    expect(onSend).toHaveBeenCalledWith("line one\nline two", {}, "claude-sonnet-5-6");
    expect(input.value).toBe("");
  });
});
