/**
 * In-browser ingestion for demo uploads: a TypeScript port of the backend's Markdown, plain text
 * and HTML extractors (backend/app/services/ingestion/extract.py) and its structure-aware chunker
 * (chunking.py). Chunks are exact spans of the canonical text, so citations highlight precisely.
 * PDF and DOCX extraction needs the Python backend and is not available in the static demo.
 */

type BlockKind = "heading" | "paragraph" | "list" | "code" | "table";

interface Block {
  kind: BlockKind;
  text: string;
  level: number;
  start: number;
  end: number;
}

export interface Extracted {
  title: string;
  text: string;
  blocks: Block[];
}

export interface ChunkDraft {
  ord: number;
  text: string;
  heading_path: string;
  char_start: number;
  char_end: number;
  token_count: number;
}

export class ExtractionError extends Error {}

export const DEMO_UPLOAD_KINDS: Record<string, { kind: "markdown" | "text" | "html"; mime: string }> = {
  ".md": { kind: "markdown", mime: "text/markdown" },
  ".markdown": { kind: "markdown", mime: "text/markdown" },
  ".txt": { kind: "text", mime: "text/plain" },
  ".text": { kind: "text", mime: "text/plain" },
  ".html": { kind: "html", mime: "text/html" },
  ".htm": { kind: "html", mime: "text/html" },
};

const block = (kind: BlockKind, text: string, level = 0): Block => ({ kind, text, level, start: 0, end: 0 });
const clean = (text: string) => text.replace(/[ \t\u00a0]+/g, " ").trim();

function assemble(title: string, blocks: Block[]): Extracted {
  const parts: string[] = [];
  const kept: Block[] = [];
  let pos = 0;
  for (const b of blocks) {
    const body = b.kind === "code" ? b.text : b.kind === "paragraph" || b.kind === "heading" ? b.text.split(/\s+/).filter(Boolean).join(" ") : clean(b.text);
    if (!body) continue;
    let rendered = b.kind === "heading" ? `${"#".repeat(Math.max(1, Math.min(b.level, 6)))} ${body}` : body;
    if (b.kind === "list" && !/^([-*•]|\d+[.)])\s/.test(rendered)) rendered = `- ${rendered}`;
    if (parts.length) pos += 2;
    b.text = body;
    b.start = pos;
    b.end = pos + rendered.length;
    parts.push(rendered);
    pos = b.end;
    kept.push(b);
  }
  const text = parts.join("\n\n");
  if (!text.trim()) throw new ExtractionError("No extractable text found in document.");
  return { title, text, blocks: kept };
}

const MD_HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const MD_LIST = /^\s*([-*+]|\d+[.)])\s+/;
const SETEXT = /^(=+|-+)\s*$/;

function looksLikeTextHeading(stripped: string, lines: string[], i: number): boolean {
  if (stripped.length > 70 || /[.,;]$/.test(stripped)) return false;
  const prevBlank = i === 0 || !lines[i - 1]!.trim();
  const nextBlank = i + 1 >= lines.length || !lines[i + 1]!.trim();
  if (!(prevBlank && nextBlank)) return false;
  const hasLetters = /\p{L}/u.test(stripped);
  return hasLetters && (stripped === stripped.toUpperCase() || stripped.endsWith(":"));
}

function paragraphsFromLines(lines: string[], markdown: boolean): Block[] {
  const blocks: Block[] = [];
  let buf: string[] = [];
  let bufKind: BlockKind = "paragraph";
  let inCode = false;
  let code: string[] = [];
  const flush = () => {
    if (buf.length) {
      const joined = bufKind === "table" ? buf.map((s) => s.trim()).join("\n") : buf.map((s) => s.trim()).join(" ");
      blocks.push(block(bufKind, joined));
    }
    buf = [];
    bufKind = "paragraph";
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.replace(/\n$/, "");
    const stripped = line.trim();
    if (markdown && stripped.startsWith("```")) {
      if (inCode) {
        blocks.push(block("code", code.join("\n")));
        code = [];
        inCode = false;
      } else {
        flush();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      code.push(line);
      continue;
    }
    const heading = markdown ? MD_HEADING.exec(stripped) : null;
    if (heading) {
      flush();
      blocks.push(block("heading", heading[2]!, heading[1]!.length));
    } else if (!stripped) {
      flush();
    } else if (i + 1 < lines.length && SETEXT.test(lines[i + 1]!.trim()) && !buf.length) {
      blocks.push(block("heading", stripped, lines[i + 1]!.trim().startsWith("=") ? 1 : 2));
      i += 1;
    } else if (!markdown && looksLikeTextHeading(stripped, lines, i)) {
      flush();
      blocks.push(block("heading", stripped.replace(/:+$/, ""), 2));
    } else if (MD_LIST.test(line)) {
      flush();
      buf = [line];
      bufKind = "list";
    } else if (markdown && stripped.startsWith("|")) {
      if (bufKind !== "table") {
        flush();
        bufKind = "table";
      }
      if (!/^\|?[\s:|-]+\|?$/.test(stripped)) buf.push(stripped);
    } else if (bufKind === "list" && /^[ \t]/.test(line)) {
      buf.push(stripped);
    } else {
      if (bufKind === "list" || bufKind === "table") flush();
      buf.push(stripped);
    }
  }
  if (inCode && code.length) blocks.push(block("code", code.join("\n")));
  flush();
  return blocks;
}

const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to"]);
function titleCase(text: string): string {
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((w, i) => (i && SMALL_WORDS.has(w) ? w : w.slice(0, 1).toUpperCase() + w.slice(1)))
    .join(" ");
}

export function extractMarkdown(source: string, fallbackTitle: string): Extracted {
  const text = source.replace(/^\uFEFF/, "").replace(/^---\n[\s\S]*?\n---\n/, "");
  const blocks = paragraphsFromLines(text.split(/\r?\n/), true);
  const title = blocks.find((b) => b.kind === "heading" && b.level === 1)?.text ?? fallbackTitle;
  return assemble(title.replace(/[*_`]/g, "").trim(), blocks);
}

export function extractText(source: string, fallbackTitle: string): Extracted {
  const blocks = paragraphsFromLines(source.replace(/^\uFEFF/, "").split(/\r?\n/), false);
  const first = blocks.find((b) => b.kind === "heading")?.text;
  const title = first ? (first === first.toUpperCase() ? titleCase(first) : first) : fallbackTitle;
  if (first && blocks[0]?.kind === "heading") blocks[0].level = 1;
  return assemble(title, blocks);
}

const HTML_DROP = ["script", "style", "noscript", "nav", "footer", "header", "aside", "form", "svg"];
const HTML_BLOCKS = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "pre", "blockquote", "tr", "dt", "dd"]);

function nodeText(el: Element): string {
  // selectolax's text(separator=" ") joins text nodes with spaces.
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) parts.push(n.textContent ?? "");
    else n.childNodes.forEach(walk);
  };
  walk(el);
  return parts.join(" ");
}

export function extractHtml(source: string, fallbackTitle: string): Extracted {
  const doc = new DOMParser().parseFromString(source, "text/html");
  const title = clean(doc.querySelector("title")?.textContent ?? "");
  for (const tag of HTML_DROP) doc.querySelectorAll(tag).forEach((n) => n.remove());
  const root = doc.querySelector("main") ?? doc.querySelector("article") ?? doc.body ?? doc.documentElement;
  const blocks: Block[] = [];
  for (const el of Array.from(root.querySelectorAll("*"))) {
    const tag = el.tagName.toLowerCase();
    if (!HTML_BLOCKS.has(tag)) continue;
    let parent = el.parentElement;
    let nested = false;
    while (parent && parent !== root) {
      if (HTML_BLOCKS.has(parent.tagName.toLowerCase())) {
        nested = true;
        break;
      }
      parent = parent.parentElement;
    }
    if (nested) continue;
    if (/^h[1-6]$/.test(tag)) blocks.push(block("heading", nodeText(el), Number(tag[1])));
    else if (tag === "li") blocks.push(block("list", nodeText(el)));
    else if (tag === "pre") blocks.push(block("code", el.textContent ?? ""));
    else if (tag === "tr") {
      const cells = Array.from(el.querySelectorAll("th, td")).map((c) => clean(nodeText(c)));
      blocks.push(block("table", cells.filter(Boolean).join(" | ")));
    } else blocks.push(block("paragraph", nodeText(el)));
  }
  const fallback = title || blocks.find((b) => b.kind === "heading")?.text || fallbackTitle;
  return assemble(clean(fallback) || fallbackTitle, blocks);
}

export function extract(source: string, kind: "markdown" | "text" | "html", fallbackTitle: string): Extracted {
  if (kind === "markdown") return extractMarkdown(source, fallbackTitle);
  if (kind === "html") return extractHtml(source, fallbackTitle);
  return extractText(source, fallbackTitle);
}

// ------------------------------------------------------------------------------------ chunking

const SENTENCE_END = /(?<=[.!?])\s+(?=[A-Z0-9"'(])/g;

export function estimateTokens(text: string): number {
  // Python's round() is banker's rounding; match it so token counts agree with the backend.
  const x = text.length / 4;
  const f = Math.floor(x);
  const r = x - f === 0.5 ? (f % 2 === 0 ? f : f + 1) : Math.round(x);
  return Math.max(1, r);
}

interface Unit {
  start: number;
  end: number;
}

function splitBlock(b: Block, text: string, maxTokens: number): Unit[] {
  const span = text.slice(b.start, b.end);
  if (estimateTokens(span) <= maxTokens || b.kind === "heading" || b.kind === "code" || b.kind === "table") return [{ start: b.start, end: b.end }];
  const units: Unit[] = [];
  let pieceStart = 0;
  for (const m of span.matchAll(SENTENCE_END)) {
    const cursor = m.index;
    if (estimateTokens(span.slice(pieceStart, cursor)) >= maxTokens * 0.6) {
      units.push({ start: b.start + pieceStart, end: b.start + cursor });
      pieceStart = m.index + m[0].length;
    }
  }
  units.push({ start: b.start + pieceStart, end: b.end });
  const hard = maxTokens * 4;
  const out: Unit[] = [];
  for (let u of units) {
    while (u.end - u.start > hard) {
      out.push({ start: u.start, end: u.start + hard });
      u = { start: u.start + hard, end: u.end };
    }
    out.push(u);
  }
  return out;
}

function overlapStart(text: string, start: number, end: number, overlapTokens: number): number {
  if (overlapTokens <= 0) return end;
  const target = end - overlapTokens * 4;
  if (target <= start) return end;
  let best = end;
  for (const m of text.slice(start, end).matchAll(SENTENCE_END)) {
    const boundary = start + m.index + m[0].length;
    if (boundary >= target) {
      best = boundary;
      break;
    }
  }
  if (best >= end) return end;
  return end - best <= Math.floor((end - start) / 2) ? best : end;
}

export function chunkDocument(doc: Extracted, targetTokens = 220, overlapTokens = 40): ChunkDraft[] {
  const { text } = doc;
  const chunks: ChunkDraft[] = [];
  const headings = new Map<number, string>();
  let curStart: number | null = null;
  let curEnd = 0;
  let curPath = "";
  const path = () =>
    [...headings.keys()]
      .sort((a, b) => a - b)
      .map((l) => headings.get(l))
      .join(" > ");
  const flush = (withOverlap: boolean): number | null => {
    if (curStart === null) return null;
    const body = text.slice(curStart, curEnd);
    if (body.trim()) {
      chunks.push({ ord: chunks.length, text: body, heading_path: curPath, char_start: curStart, char_end: curEnd, token_count: estimateTokens(body) });
    }
    const next = withOverlap ? overlapStart(text, curStart, curEnd, overlapTokens) : null;
    curStart = null;
    return next !== null && next < curEnd ? next : null;
  };
  for (const b of doc.blocks) {
    if (b.kind === "heading") {
      const tokens = curStart !== null ? estimateTokens(text.slice(curStart, curEnd)) : 0;
      if (curStart !== null && (b.level <= 2 || tokens >= targetTokens * 0.4)) flush(false);
      for (const level of [...headings.keys()]) if (level >= b.level) headings.delete(level);
      headings.set(b.level, b.text);
      if (curStart === null) {
        curStart = b.start;
        curPath = path();
      }
      curEnd = b.end;
      continue;
    }
    for (const unit of splitBlock(b, text, targetTokens)) {
      const unitTokens = estimateTokens(text.slice(unit.start, unit.end));
      const tokens: number = curStart !== null ? estimateTokens(text.slice(curStart, curEnd)) : 0;
      if (curStart !== null && tokens + unitTokens > targetTokens) {
        const from = flush(true);
        if (from !== null) curStart = from;
      }
      if (curStart === null) {
        curStart = unit.start;
        curPath = path();
      }
      curEnd = unit.end;
    }
  }
  flush(false);
  return chunks;
}
