import { memo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Citation } from "../../api/types";
import { cn } from "../../lib/format";

const CITE_HREF = /^#cite-(\d+)$/;

export function CitationChip({
  citation,
  n,
  onOpen,
}: {
  citation: Citation | undefined;
  n: number;
  onOpen?: (c: Citation) => void;
}) {
  return (
    <span className="group/cite relative inline-block align-baseline">
      <button
        type="button"
        data-testid="citation-chip"
        onClick={() => citation && onOpen?.(citation)}
        className={cn(
          "mx-0.5 inline-flex h-[18px] min-w-[18px] cursor-pointer items-center justify-center rounded-md px-1 align-[2px] text-[11px] leading-none font-semibold tabular-nums transition-colors",
          "bg-brand-50 text-brand-700 ring-1 ring-brand-200 ring-inset hover:bg-brand-600 hover:text-white hover:ring-brand-600",
          "dark:bg-brand-950 dark:text-brand-300 dark:ring-brand-800 dark:hover:bg-brand-500 dark:hover:text-white",
        )}
        aria-label={citation ? `Source ${n}: ${citation.document_title}` : `Source ${n}`}
      >
        {n}
      </button>
      {citation && (
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 w-72 -translate-x-1/2 rounded-xl border border-zinc-200 bg-white p-3 text-left text-xs opacity-0 shadow-xl transition-opacity delay-150 group-hover/cite:opacity-100 dark:border-zinc-700 dark:bg-zinc-900"
        >
          <span className="block font-semibold text-zinc-900 dark:text-zinc-100">{citation.document_title}</span>
          {citation.heading_path && (
            <span className="mt-0.5 block truncate text-[11px] text-zinc-500">{citation.heading_path}</span>
          )}
          <span className="mt-1.5 line-clamp-4 block border-l-2 border-amber-300 pl-2 font-serif text-[13px] leading-snug text-zinc-700 dark:text-zinc-300">
            {citation.cited_text}
          </span>
        </span>
      )}
    </span>
  );
}

interface Props {
  content: string;
  citations: Citation[];
  onOpenCitation?: (c: Citation) => void;
  streaming?: boolean;
}

function AnswerMarkdownImpl({ content, citations, onOpenCitation, streaming }: Props) {
  const byNumber = new Map(citations.map((c) => [c.n, c]));
  const components: Components = {
    a({ href, children }) {
      const match = href ? CITE_HREF.exec(href) : null;
      if (match) {
        const n = Number(match[1]);
        return <CitationChip n={n} citation={byNumber.get(n)} onOpen={onOpenCitation} />;
      }
      return (
        <a href={href} target="_blank" rel="noreferrer" className="text-brand-600 underline underline-offset-2 dark:text-brand-400">
          {children as ReactNode}
        </a>
      );
    },
  };
  return (
    <div className="prose-answer">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
      {streaming && <span className="ml-0.5 inline-block h-4 w-[7px] translate-y-[3px] animate-blink rounded-[1px] bg-brand-500" />}
    </div>
  );
}

export const AnswerMarkdown = memo(AnswerMarkdownImpl);
