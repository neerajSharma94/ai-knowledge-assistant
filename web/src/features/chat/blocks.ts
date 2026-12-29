export interface Block {
  start: number;
  end: number;
  text: string;
  heading: number; // 0 = paragraph, 1-6 = heading level
}

/** Split canonical document text into blocks while keeping absolute character offsets. */
export function splitBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const re = /\n{2,}/g;
  let pos = 0;
  let match: RegExpExecArray | null;
  const push = (start: number, end: number) => {
    const raw = text.slice(start, end);
    if (!raw.trim()) return;
    const heading = /^(#{1,6})\s/.exec(raw);
    blocks.push({ start, end, text: raw, heading: heading ? heading[1]!.length : 0 });
  };
  while ((match = re.exec(text))) {
    push(pos, match.index);
    pos = match.index + match[0].length;
  }
  push(pos, text.length);
  return blocks;
}
