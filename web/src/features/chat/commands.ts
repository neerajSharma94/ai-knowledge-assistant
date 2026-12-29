export const SLASH_COMMANDS = [
  { name: "search", args: "<query>", description: "Show the best-matching passages - no AI, free" },
  { name: "docs", args: "[collection]", description: "List documents in this workspace" },
  { name: "summarize", args: "<document title>", description: "Cited summary of one document" },
  { name: "help", args: "", description: "Show available commands" },
] as const;

export function matchCommands(input: string) {
  if (!input.startsWith("/") || input.includes(" ") || input.includes("\n")) return [];
  const q = input.slice(1).toLowerCase();
  return SLASH_COMMANDS.filter((c) => c.name.startsWith(q));
}
