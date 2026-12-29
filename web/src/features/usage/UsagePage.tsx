import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Check, Info, Table2, ThumbsDown, ThumbsUp } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { api } from "../../api/client";
import { keys, useMeta } from "../../api/queries";
import type { Usage, UsageGroup } from "../../api/types";
import { Badge, PageHeader, Skeleton } from "../../components/ui";
import { cn, formatCost, formatMs, formatNumber, modelLabel, timeAgo } from "../../lib/format";
import { useWorkspace } from "../../lib/workspace";
import { ColumnChart, Legend, type ChartDatum, type ChartSeries } from "./ColumnChart";

const RANGES = [7, 30, 90] as const;
const KIND_LABEL: Record<string, string> = { answer: "Answers", rewrite: "Query rewrite", suggest: "Follow-up suggestions" };

const compact = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : n.toLocaleString());
const axisCost = (n: number) => (n === 0 ? "$0" : n < 0.01 ? `$${n.toFixed(3)}` : n < 1 ? `$${n.toFixed(2)}` : `$${+n.toFixed(1)}`);
const pct = (v: number | null) => (v == null ? "-" : `${Math.round(v * 100)}%`);

function shortDate(iso: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function Card({ title, subtitle, actions, children, className }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("viz-root rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900", className)}>
      <header className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[12px] text-zinc-500 dark:text-zinc-400">{subtitle}</p>}
        </div>
        {actions}
      </header>
      {children}
    </section>
  );
}

function StatTile({ label, value, sub, hero }: { label: string; value: ReactNode; sub?: ReactNode; hero?: boolean }) {
  return (
    <div className={cn("rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900", hero && "col-span-2")}>
      <div className="text-[12.5px] text-zinc-500 dark:text-zinc-400">{label}</div>
      <div className={cn("mt-1 font-semibold tracking-tight text-zinc-900 dark:text-zinc-50", hero ? "text-[48px] leading-none" : "text-[24px] whitespace-nowrap")}>{value}</div>
      {sub && <div className="mt-1.5 text-[12px] text-zinc-500 dark:text-zinc-400">{sub}</div>}
    </div>
  );
}

function DataTable({ head, rows, align }: { head: string[]; rows: ReactNode[][]; align?: ("l" | "r")[] }) {
  if (!rows.length) return <p className="py-6 text-center text-[13px] text-zinc-400">No data in this range.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="border-b border-zinc-100 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            {head.map((h, i) => (
              <th key={h} className={cn("py-2 pr-3 font-medium whitespace-nowrap last:pr-0", align?.[i] === "r" ? "text-right" : "text-left")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
          {rows.map((r, ri) => (
            <tr key={ri} className="text-zinc-700 dark:text-zinc-300">
              {r.map((c, i) => (
                <td key={i} className={cn("py-2 pr-3 last:pr-0", align?.[i] === "r" ? "text-right tabular-nums whitespace-nowrap" : "text-left")}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TableToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      onClick={onToggle}
      aria-pressed={on}
      className={cn(
        "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium",
        on ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100" : "text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800/60",
      )}
    >
      <Table2 className="h-3.5 w-3.5" /> Table
    </button>
  );
}

function groupRows(groups: UsageGroup[], label: (k: string) => string) {
  return groups.map((g) => [
    label(g.key),
    g.calls.toLocaleString(),
    formatNumber(g.input_tokens),
    formatNumber(g.output_tokens),
    formatNumber(g.cache_read_tokens),
    formatCost(g.cost_usd),
  ]);
}
const GROUP_HEAD = ["", "Calls", "Input", "Output", "Cache read", "Cost"];
const GROUP_ALIGN: ("l" | "r")[] = ["l", "r", "r", "r", "r", "r"];

const TOKEN_SERIES: ChartSeries[] = [
  { name: "Input tokens", color: "var(--series-1)" },
  { name: "Output tokens", color: "var(--series-2)" },
];
const COST_SERIES: ChartSeries[] = [{ name: "Cost", color: "var(--series-1)" }];

export default function UsagePage() {
  const { workspace } = useWorkspace();
  const meta = useMeta();
  const [days, setDays] = useState<number>(30);
  const [costTable, setCostTable] = useState(false);
  const [tokenTable, setTokenTable] = useState(false);
  const usage = useQuery({
    queryKey: keys.usage(workspace.id, days),
    queryFn: () => api<Usage>(`/api/workspaces/${workspace.id}/usage?days=${days}`),
    placeholderData: keepPreviousData,
  });
  const u = usage.data;
  const t = u?.totals;
  const costData: ChartDatum[] = (u?.daily ?? []).map((d) => ({ label: shortDate(d.date), tick: shortDate(d.date), values: [Number(d.cost_usd)] }));
  const tokenData: ChartDatum[] = (u?.daily ?? []).map((d) => ({ label: shortDate(d.date), tick: shortDate(d.date), values: [d.input_tokens, d.output_tokens] }));
  const feedbackTotal = (t?.thumbs_up ?? 0) + (t?.thumbs_down ?? 0);

  return (
    <div>
      <PageHeader title="Usage" description="Tokens, cost, latency and answer quality for this workspace. Visible to owners only." />
      <div className="space-y-5 px-6 py-5 md:px-8">
        {/* Filter row: date range first, scopes everything below. */}
        <div className="flex flex-wrap items-center gap-3">
          <div role="radiogroup" aria-label="Date range" className="inline-flex rounded-lg border border-zinc-200 p-0.5 dark:border-zinc-800">
            {RANGES.map((r) => (
              <button
                key={r}
                role="radio"
                aria-checked={days === r}
                onClick={() => setDays(r)}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1 rounded-md px-3 py-1 text-[13px] font-medium",
                  days === r ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800",
                )}
              >
                {days === r && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                Last {r} days
              </button>
            ))}
          </div>
          {meta.data?.demo_mode && (
            <span className="inline-flex items-center gap-1.5 text-[12.5px] text-zinc-500">
              <Info className="h-3.5 w-3.5" /> Demo mode: mock answers are not billed, so cost stays at $0.
            </span>
          )}
        </div>

        {!u ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-28" />)}
          </div>
        ) : (
          <div className={cn("space-y-5 transition-opacity", usage.isPlaceholderData && "opacity-60")}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">
              <StatTile hero label={`Spend, last ${u.days} days`} value={formatCost(t!.cost_usd)} sub={`${t!.llm_calls.toLocaleString()} model calls`} />
              <StatTile label="Answers" value={compact(t!.answers)} sub={`${t!.refusals.toLocaleString()} refused by the grounding gate`} />
              <StatTile label="Tokens in / out" value={`${formatNumber(t!.input_tokens)} / ${formatNumber(t!.output_tokens)}`} sub={`${compact(t!.cache_read_tokens)} read from cache`} />
              <StatTile label="Cache hit rate" value={pct(t!.cache_hit_rate)} sub="Input tokens read from prompt cache" />
              <StatTile label="Avg latency" value={formatMs(t!.avg_latency_ms == null ? null : Math.round(t!.avg_latency_ms))} sub="Question to final token" />
              <StatTile
                label="Rated helpful"
                value={feedbackTotal > 0 ? `${Math.round((t!.thumbs_up / feedbackTotal) * 100)}%` : "-"}
                sub={
                  <span className="inline-flex items-center gap-1.5">
                    <ThumbsUp className="h-3 w-3" aria-label="Thumbs up" /> {t!.thumbs_up}
                    <ThumbsDown className="ml-1 h-3 w-3" aria-label="Thumbs down" /> {t!.thumbs_down}
                  </span>
                }
              />
            </div>

            <div className="grid gap-5 xl:grid-cols-2">
              <Card title="Daily cost" subtitle="USD, all model calls" actions={<TableToggle on={costTable} onToggle={() => setCostTable((v) => !v)} />}>
                {costTable ? (
                  <DataTable head={["Day", "Cost", "Calls"]} align={["l", "r", "r"]} rows={[...u.daily].reverse().map((d) => [shortDate(d.date), formatCost(d.cost_usd), d.calls])} />
                ) : (
                  <ColumnChart data={costData} series={COST_SERIES} format={(v) => formatCost(v)} axisFormat={axisCost} ariaLabel={`Daily cost over the last ${u.days} days`} />
                )}
              </Card>
              <Card
                title="Daily tokens"
                subtitle="Input and output tokens per day"
                actions={
                  <div className="flex items-center gap-3">
                    <Legend series={TOKEN_SERIES} />
                    <TableToggle on={tokenTable} onToggle={() => setTokenTable((v) => !v)} />
                  </div>
                }
              >
                {tokenTable ? (
                  <DataTable
                    head={["Day", "Input", "Output"]}
                    align={["l", "r", "r"]}
                    rows={[...u.daily].reverse().map((d) => [shortDate(d.date), d.input_tokens.toLocaleString(), d.output_tokens.toLocaleString()])}
                  />
                ) : (
                  <ColumnChart data={tokenData} series={TOKEN_SERIES} format={(v) => v.toLocaleString()} axisFormat={compact} ariaLabel={`Daily input and output tokens over the last ${u.days} days`} />
                )}
              </Card>
            </div>

            <div className="grid gap-5 xl:grid-cols-2">
              <Card title="By model">
                <DataTable head={GROUP_HEAD} align={GROUP_ALIGN} rows={groupRows(u.by_model, modelLabel)} />
              </Card>
              <Card title="By call type">
                <DataTable head={GROUP_HEAD} align={GROUP_ALIGN} rows={groupRows(u.by_kind, (k) => KIND_LABEL[k] ?? k)} />
              </Card>
            </div>

            <Card title="By member">
              <DataTable
                head={["Member", "Answers", "Cost"]}
                align={["l", "r", "r"]}
                rows={u.by_user.map((r) => [
                  <span key="n">
                    <span className="font-medium text-zinc-900 dark:text-zinc-100">{r.name}</span> <span className="text-zinc-400">{r.email}</span>
                  </span>,
                  r.answers.toLocaleString(),
                  formatCost(r.cost_usd),
                ])}
              />
            </Card>

            <Card title="Recent answers" subtitle="Latest 25 assistant messages">
              <DataTable
                head={["When", "Conversation", "Member", "Model", "Status", "Tools", "Tokens in/out", "Cache", "Latency", "Cost"]}
                align={["l", "l", "l", "l", "l", "r", "r", "r", "r", "r"]}
                rows={u.recent.map((r) => [
                  <span key="w" className="whitespace-nowrap text-zinc-500">{timeAgo(r.created_at)}</span>,
                  <Link key="c" to={`/chat/${r.conversation_id}`} className="line-clamp-1 max-w-56 font-medium text-zinc-900 hover:underline dark:text-zinc-100">
                    {r.conversation_title}
                  </Link>,
                  <span key="u" className="whitespace-nowrap">{r.user}</span>,
                  <span key="m" className="whitespace-nowrap">{modelLabel(r.model)}</span>,
                  <Badge key="s" tone={r.status === "complete" ? "green" : r.status === "refused" ? "amber" : r.status === "error" ? "red" : "zinc"}>
                    {r.status}
                  </Badge>,
                  r.tool_calls,
                  `${formatNumber(r.input_tokens)} / ${formatNumber(r.output_tokens)}`,
                  formatNumber(r.cache_read_tokens),
                  formatMs(r.latency_ms),
                  formatCost(r.cost_usd),
                ])}
              />
            </Card>

            <Card title="Recent feedback">
              {u.feedback.length === 0 ? (
                <p className="py-6 text-center text-[13px] text-zinc-400">No ratings yet. Thumbs on answers show up here.</p>
              ) : (
                <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                  {u.feedback.map((f) => (
                    <li key={f.message_id} className="flex items-start gap-3 py-2.5">
                      <span
                        className={cn(
                          "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
                          f.rating > 0 ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300",
                        )}
                        aria-label={f.rating > 0 ? "Helpful" : "Not helpful"}
                      >
                        {f.rating > 0 ? <ThumbsUp className="h-3 w-3" /> : <ThumbsDown className="h-3 w-3" />}
                      </span>
                      <div className="min-w-0 flex-1 text-[13px]">
                        <div className="text-zinc-800 dark:text-zinc-200">
                          <span className="font-medium">{f.user}</span> <span className="text-zinc-400">on</span> {f.conversation_title}
                        </div>
                        {f.comment && <p className="mt-0.5 text-zinc-600 dark:text-zinc-400">“{f.comment}”</p>}
                      </div>
                      <span className="text-[12px] whitespace-nowrap text-zinc-400">{timeAgo(f.created_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
