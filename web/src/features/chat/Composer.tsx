import { ArrowUp, Check, ChevronDown, Cpu, FileText, Layers, Square, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Collection, DocumentItem, Filters } from "../../api/types";
import { Popover } from "../../components/ui";
import { cn, modelLabel } from "../../lib/format";
import { matchCommands } from "./commands";


export function SlashMenu({
  input,
  activeIndex,
  onSelect,
}: {
  input: string;
  activeIndex: number;
  onSelect: (name: string) => void;
}) {
  const matches = matchCommands(input);
  if (!matches.length) return null;
  return (
    <div role="listbox" aria-label="Commands" className="absolute bottom-full left-0 z-20 mb-2 w-full max-w-md overflow-hidden rounded-xl border border-zinc-200 bg-white p-1 shadow-xl animate-fade-in dark:border-zinc-800 dark:bg-zinc-900">
      <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium tracking-wide text-zinc-400 uppercase">Commands</div>
      {matches.map((c, i) => (
        <button
          key={c.name}
          role="option"
          aria-selected={i === activeIndex}
          onMouseDown={(e) => {
            e.preventDefault();
            onSelect(c.name);
          }}
          className={cn(
            "flex w-full cursor-pointer items-baseline gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px]",
            i === activeIndex ? "bg-brand-50 text-brand-900 dark:bg-brand-950 dark:text-brand-100" : "text-zinc-700 dark:text-zinc-300",
          )}
        >
          <span className="font-mono font-medium">/{c.name}</span>
          {c.args && <span className="font-mono text-[12px] text-zinc-400">{c.args}</span>}
          <span className="ml-auto truncate text-[12px] text-zinc-500">{c.description}</span>
        </button>
      ))}
    </div>
  );
}

function ChipFilter<T extends { id: string }>({
  icon,
  label,
  items,
  selected,
  onChange,
  render,
}: {
  icon: ReactNode;
  label: string;
  items: T[];
  selected: string[];
  onChange: (ids: string[]) => void;
  render: (item: T) => string;
}) {
  const [open, setOpen] = useState(false);
  const active = items.filter((i) => selected.includes(i.id));
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={`Filter by ${label.toLowerCase()}`}
        className={cn(
          "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[12px] font-medium transition-colors",
          active.length
            ? "bg-brand-50 text-brand-700 ring-1 ring-brand-200 dark:bg-brand-950 dark:text-brand-300 dark:ring-brand-800"
            : "text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800",
        )}
      >
        {icon}
        <span className={cn("max-w-40 truncate", active.length === 0 && "hidden sm:inline")}>
          {active.length === 0 ? label : active.length === 1 ? render(active[0]!) : `${active.length} ${label.toLowerCase()}`}
        </span>
        {active.length > 0 ? (
          <X
            className="h-3 w-3"
            onClick={(e) => {
              e.stopPropagation();
              onChange([]);
            }}
          />
        ) : (
          <ChevronDown className="h-3 w-3" />
        )}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} className="bottom-full mb-1.5 max-h-72 w-64 overflow-y-auto">
        {items.length === 0 && <div className="px-2.5 py-2 text-[13px] text-zinc-500">Nothing here yet</div>}
        {items.map((item) => {
          const on = selected.includes(item.id);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChange(on ? selected.filter((s) => s !== item.id) : [...selected, item.id])}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <span className={cn("flex h-4 w-4 items-center justify-center rounded border", on ? "border-brand-600 bg-brand-600 text-white" : "border-zinc-300 dark:border-zinc-600")}>
                {on && <Check className="h-3 w-3" />}
              </span>
              <span className="truncate">{render(item)}</span>
            </button>
          );
        })}
      </Popover>
    </div>
  );
}

export interface ComposerProps {
  onSend: (content: string, filters: Filters, model: string) => void;
  onStop: () => void;
  running: boolean;
  collections: Collection[];
  documents: DocumentItem[];
  models: string[];
  defaultModel: string;
  autoFocus?: boolean;
}

export function Composer({ onSend, onStop, running, collections, documents, models, defaultModel, autoFocus }: ComposerProps) {
  const [value, setValue] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [collectionIds, setCollectionIds] = useState<string[]>([]);
  const [documentIds, setDocumentIds] = useState<string[]>([]);
  const [modelChoice, setModel] = useState<string | null>(null);
  const model = modelChoice && models.includes(modelChoice) ? modelChoice : defaultModel;
  const [modelOpen, setModelOpen] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  const matches = matchCommands(value);
  const menuOpen = matches.length > 0 && !menuDismissed;
  const readyDocs = useMemo(() => documents.filter((d) => d.status === "ready"), [documents]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value]);

  function complete(name: string) {
    setValue(`/${name} `);
    setActiveIndex(0);
    ref.current?.focus();
  }

  function submit() {
    const content = value.trim();
    if (!content || running) return;
    const filters: Filters = {};
    if (collectionIds.length) filters.collection_ids = collectionIds;
    if (documentIds.length) filters.document_ids = documentIds;
    onSend(content, filters, model);
    setValue("");
    setMenuDismissed(false);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (menuOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % matches.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => (i - 1 + matches.length) % matches.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const choice = matches[Math.min(activeIndex, matches.length - 1)];
        if (choice) complete(choice.name);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMenuDismissed(true);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <div className="relative">
      {menuOpen && <SlashMenu input={value} activeIndex={Math.min(activeIndex, matches.length - 1)} onSelect={complete} />}
      <div className="rounded-2xl border border-zinc-200 bg-white shadow-[0_2px_12px_-4px_rgba(0,0,0,0.08)] transition focus-within:border-brand-400 focus-within:ring-4 focus-within:ring-brand-500/10 dark:border-zinc-800 dark:bg-zinc-900">
        <textarea
          ref={ref}
          data-testid="composer-input"
          rows={1}
          value={value}
          autoFocus={autoFocus}
          onChange={(e) => {
            setValue(e.target.value);
            setMenuDismissed(false);
            setActiveIndex(0);
          }}
          onKeyDown={onKeyDown}
          placeholder="Ask about your documents…  (type / for commands)"
          aria-label="Ask a question"
          className="block max-h-56 w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[15px] leading-6 text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100"
        />
        <div className="flex items-center gap-1 px-2.5 pb-2.5">
          <ChipFilter
            icon={<Layers className="h-3.5 w-3.5" />}
            label="Collections"
            items={collections}
            selected={collectionIds}
            onChange={setCollectionIds}
            render={(c) => c.name}
          />
          <ChipFilter
            icon={<FileText className="h-3.5 w-3.5" />}
            label="Documents"
            items={readyDocs}
            selected={documentIds}
            onChange={setDocumentIds}
            render={(d) => d.title}
          />
          <div className="relative">
            <button
              type="button"
              onClick={() => setModelOpen((o) => !o)}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[12px] font-medium text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              aria-label="Choose model"
            >
              <Cpu className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">{modelLabel(model)}</span>
              <ChevronDown className="h-3 w-3" />
            </button>
            <Popover open={modelOpen} onClose={() => setModelOpen(false)} className="bottom-full mb-1.5 w-60">
              {models.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setModel(m);
                    setModelOpen(false);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <span className="w-4">{m === model && <Check className="h-3.5 w-3.5 text-brand-600" />}</span>
                  {modelLabel(m)}
                  <span className="ml-auto font-mono text-[11px] text-zinc-400">{m}</span>
                </button>
              ))}
            </Popover>
          </div>
          <div className="ml-auto">
            {running ? (
              <button
                type="button"
                onClick={onStop}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900"
                aria-label="Stop generating"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                data-testid="send-button"
                onClick={submit}
                disabled={!value.trim()}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-brand-600 text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-zinc-200 disabled:text-zinc-400 disabled:shadow-none dark:disabled:bg-zinc-800 dark:disabled:text-zinc-600"
                aria-label="Send"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
