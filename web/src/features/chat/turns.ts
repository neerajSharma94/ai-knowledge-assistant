import type { Message } from "../../api/types";

export interface Turn {
  user: Message;
  answers: Message[];
}

/** Group a flat message list into user turns with their (possibly regenerated) answers. */
export function groupTurns(messages: Message[]): Turn[] {
  const turns: Turn[] = [];
  const byUser = new Map<string, Turn>();
  for (const m of messages) {
    if (m.role === "user") {
      const turn = { user: m, answers: [] };
      turns.push(turn);
      byUser.set(m.id, turn);
    } else if (m.reply_to_id && byUser.has(m.reply_to_id)) {
      byUser.get(m.reply_to_id)!.answers.push(m);
    }
  }
  return turns;
}
