import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { niceScale } from "./scale";

export interface ChartSeries {
  name: string;
  /** CSS color, normally a role variable like var(--series-1). */
  color: string;
}

export interface ChartDatum {
  label: string;
  /** Short label for the x axis. */
  tick: string;
  values: number[];
}


function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(240, Math.floor(entry.contentRect.width)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * Stacked column chart in SVG: ≤24px columns, 4px rounded data-end (square at the
 * baseline), 2px surface gap between stacked segments, hairline grid, one y axis,
 * per-column hover + keyboard tooltip. Text uses ink roles, never series colors.
 */
export function ColumnChart({
  data,
  series,
  format,
  axisFormat,
  height = 200,
  ariaLabel,
}: {
  data: ChartDatum[];
  series: ChartSeries[];
  format: (v: number) => string;
  axisFormat: (v: number) => string;
  height?: number;
  ariaLabel: string;
}) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const margin = { top: 8, right: 4, bottom: 22, left: 48 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;
  const totals = data.map((d) => d.values.reduce((a, b) => a + b, 0));
  const { max, step } = niceScale(Math.max(0, ...totals));
  const band = data.length ? innerW / data.length : innerW;
  const barW = Math.max(2, Math.min(24, band * 0.62));
  const y = (v: number) => innerH - (v / max) * innerH;
  const tickEvery = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(innerW / 64))));
  const gridValues: number[] = [];
  for (let v = 0; v <= max + step / 2; v += step) gridValues.push(v);

  function onKey(e: KeyboardEvent) {
    if (!data.length) return;
    if (e.key === "ArrowRight") setActive((a) => Math.min(data.length - 1, (a ?? -1) + 1));
    else if (e.key === "ArrowLeft") setActive((a) => Math.max(0, (a ?? data.length) - 1));
    else if (e.key === "Escape") setActive(null);
    else return;
    e.preventDefault();
  }

  const activeDatum = active != null ? data[active] : undefined;
  const tipLeft = active != null ? margin.left + band * active + band / 2 : 0;

  return (
    <div ref={wrapRef} className="relative">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={ariaLabel}
        tabIndex={0}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        onPointerLeave={() => setActive(null)}
        className="block outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2 rounded-sm"
      >
        <g transform={`translate(${margin.left},${margin.top})`}>
          {gridValues.map((v) => (
            <g key={v}>
              <line x1={0} x2={innerW} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--viz-axis)" : "var(--viz-grid)"} strokeWidth={1} shapeRendering="crispEdges" />
              <text x={-8} y={y(v)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--viz-ink-2)" style={{ fontVariantNumeric: "tabular-nums" }}>
                {axisFormat(v)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const cx = band * i + band / 2;
            let acc = 0;
            const segs = d.values.map((v, si) => {
              const y0 = y(acc);
              acc += v;
              const y1 = y(acc);
              return { si, y0, y1, v };
            });
            const visible = segs.filter((s) => s.v > 0);
            const topIndex = visible.length ? visible[visible.length - 1]!.si : -1;
            return (
              <g key={d.label} opacity={active == null || active === i ? 1 : 0.55}>
                {visible.map((s, k) => {
                  // 2px surface gap between stacked segments (taken from the lower segment's top).
                  const gap = k < visible.length - 1 ? 2 : 0;
                  const top = s.y1 + gap;
                  const h = Math.max(0, s.y0 - top);
                  if (h <= 0) return null;
                  const r = s.si === topIndex ? Math.min(4, h, barW / 2) : 0;
                  const x0 = cx - barW / 2;
                  const path =
                    r > 0
                      ? `M${x0},${s.y0}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + barW - r}Q${x0 + barW},${top} ${x0 + barW},${top + r}V${s.y0}Z`
                      : `M${x0},${s.y0}V${top}H${x0 + barW}V${s.y0}Z`;
                  return <path key={s.si} d={path} fill={series[s.si]?.color} />;
                })}
                {i % tickEvery === 0 && (
                  <text x={cx} y={innerH + 15} textAnchor="middle" fontSize={11} fill="var(--viz-ink-2)">
                    {d.tick}
                  </text>
                )}
                {/* Hit target: the whole band, taller than the mark. */}
                <rect x={band * i} y={0} width={band} height={innerH} fill="transparent" onPointerEnter={() => setActive(i)} onPointerMove={() => setActive(i)} />
              </g>
            );
          })}
        </g>
      </svg>
      {totals.every((v) => v === 0) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-6 pl-12 text-[12.5px] text-zinc-400">
          Nothing recorded in this range
        </div>
      )}
      {activeDatum && (
        <div
          role="status"
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg border border-zinc-200 bg-white px-3 py-2 text-[12px] shadow-lg dark:border-zinc-700 dark:bg-zinc-800"
          style={{ left: Math.min(Math.max(tipLeft, 100), width - 100) }}
        >
          <div className="mb-1 text-zinc-500 dark:text-zinc-400">{activeDatum.label}</div>
          {series.map((s, si) => (
            <div key={s.name} className="flex items-center gap-2">
              <span className="h-0.5 w-3 rounded-full" style={{ background: s.color }} />
              <span className="font-semibold text-zinc-900 tabular-nums dark:text-zinc-50">{format(activeDatum.values[si] ?? 0)}</span>
              <span className="text-zinc-500 dark:text-zinc-400">{s.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Legend({ series }: { series: ChartSeries[] }) {
  if (series.length < 2) return null;
  return (
    <div className="flex items-center gap-4 text-[12px] text-zinc-600 dark:text-zinc-400">
      {series.map((s) => (
        <span key={s.name} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: s.color }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}
