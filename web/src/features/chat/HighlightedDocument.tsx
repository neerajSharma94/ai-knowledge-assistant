import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { cn } from "../../lib/format";
import { splitBlocks } from "./blocks";


/**
 * Renders a document with the cited span [start, end) highlighted, and scrolls it into view.
 * Highlight ranges can cross block boundaries; each block renders its own slice of the mark.
 */
export function HighlightedDocument({ text, start, end }: { text: string; start: number; end: number }) {
  const blocks = useMemo(() => splitBlocks(text), [text]);
  const markRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    markRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [start, end, text]);

  const firstMarkBlock = blocks.findIndex((b) => Math.max(start, b.start) < Math.min(end, b.end));
  return (
    <div className="space-y-3 font-serif text-[15px] leading-7 text-zinc-700 dark:text-zinc-300">
      {blocks.map((b, blockIndex) => {
        const lo = Math.max(start, b.start);
        const hi = Math.min(end, b.end);
        const hasMark = lo < hi;
        const prefixLen = b.heading ? b.heading + 1 : 0;
        const render = (from: number, to: number) => text.slice(from, to);
        const contentStart = b.start + prefixLen;
        let inner: ReactNode;
        if (hasMark) {
          const markStart = Math.max(lo, contentStart);
          const isFirst = blockIndex === firstMarkBlock;
          inner = (
            <>
              {render(contentStart, markStart)}
              <mark
                ref={isFirst ? (el) => { markRef.current = el; } : undefined}
                data-testid={isFirst ? "source-highlight" : undefined}
                className="rounded-[3px] bg-amber-200/80 px-0.5 text-zinc-900 box-decoration-clone dark:bg-amber-400/30 dark:text-amber-50"
              >
                {render(markStart, hi)}
              </mark>
              {render(hi, b.end)}
            </>
          );
        } else {
          inner = render(contentStart, b.end);
        }
        if (b.heading) {
          return (
            <div
              key={b.start}
              role="heading"
              aria-level={Math.min(b.heading + 2, 6)}
              className={cn(
                "pt-2 font-sans font-semibold tracking-tight text-zinc-900 dark:text-zinc-50",
                b.heading === 1 ? "text-xl" : b.heading === 2 ? "text-[17px]" : "text-[15px]",
              )}
            >
              {inner}
            </div>
          );
        }
        return (
          <p key={b.start} className={cn("whitespace-pre-wrap", b.text.startsWith("- ") && "pl-3")}>
            {inner}
          </p>
        );
      })}
    </div>
  );
}

/** Highlight a quote inside a standalone passage (used on shared pages). */
export function HighlightedPassage({ text, quote }: { text: string; quote: string }) {
  const idx = quote ? text.indexOf(quote) : -1;
  if (idx < 0) return <HighlightedDocument text={text} start={0} end={0} />;
  return <HighlightedDocument text={text} start={idx} end={idx + quote.length} />;
}
