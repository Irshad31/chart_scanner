import { useEffect, useMemo, useRef, useState } from "react";
import { STAGE_COLOR, pct, short, span, stageTone } from "@/components/sector-charts/stage-display";
import { EMA_COLORS } from "@/lib/sector-charts/types";
import { FAST, SLOW, ema, type StageRun } from "@/lib/sector-charts/stages";
import { cn } from "@/lib/utils";

const H = 300, TOP = 24, BOTTOM = 24, RIGHT = 56;

/** A sector's average price as a chart: its stages shaded, its own 10 and 50-day averages, % since the start of the period. */
export function StageChart({ name, line, from, dates, start, runs, ticks, periodLabel }: {
  name: string; line: number[]; from: number; // line[0] is date number `from` of the whole history
  dates: string[]; start: number; // the dates shown, and the number of the first one
  runs: StageRun[]; ticks: number[]; periodLabel: string;
}) {
  const box = useRef<HTMLDivElement>(null), [W, setW] = useState(0), [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const ro = new ResizeObserver(() => setW(box.current?.clientWidth ?? 0));
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const { price, fast, slow } = useMemo(() => {
    const base = line[Math.max(0, start - 1 - from)] ?? NaN; // the close before the period
    const cut = (v: number[]) => dates.map((_, i) => { const x = v[start + i - from]; return x == null || Number.isNaN(x) ? null : (x / base - 1) * 100; });
    return { price: cut(line), fast: cut(ema(line, FAST)), slow: cut(ema(line, SLOW)) };
  }, [line, from, dates, start]);

  const n = dates.length, all = [...price, ...fast, ...slow, 0].filter((v): v is number => v != null), min = Math.min(...all), max = Math.max(...all), pad = (max - min) * 0.06 || 1, lo = min - pad, hi = max + pad;
  const w = Math.max(0, W - RIGHT), x = (i: number) => ((i + 0.5) / n) * w, y = (v: number) => TOP + ((hi - v) / (hi - lo)) * (H - TOP - BOTTOM);
  const path = (v: Array<number | null>) => { let pen = false; return v.map((p, i) => { if (p == null) { pen = false; return ""; } const d = `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(p).toFixed(1)}`; pen = true; return d; }).join(""); };
  const step = [0.5, 1, 2, 5, 10, 20, 50, 100].find(s => (hi - lo) / s <= 6) ?? 200, grid: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) grid.push(Math.abs(v) < 1e-9 ? 0 : v);
  const last = price.at(-1), at = hover != null && price[hover] != null ? hover : null;
  const runAt = (d: string) => runs.find(r => r.from <= d && d <= r.to), run = at != null ? runAt(dates[at]!) : undefined;
  const bands = runs.filter(r => r.to >= dates[0]!).map(r => ({ r, a: Math.max(0, dates.indexOf(r.from)), b: dates.indexOf(r.to) }));
  return (
    <div className="rounded-md border border-border bg-card">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 pt-2 text-[11px] text-muted-foreground">
        {last != null && <span className="text-xs text-foreground"><b className="font-semibold">{name}</b> <b className={cn("font-mono", stageTone(last))}>{pct(last)}</b> over {periodLabel}</span>}
        <Key color="var(--foreground)" label="Average price of its stocks" /><Key color={EMA_COLORS.e10} label={`${FAST}-day average`} /><Key color={EMA_COLORS.e50} label={`${SLOW}-day average`} />
      </div>
      <div ref={box} className="relative" style={{ height: H }}>
        {W > 0 && (
          <svg width={W} height={H} className="block" role="img" aria-label={`${name}: average price of its stocks over ${periodLabel}, with its stages shaded`}
            onPointerMove={e => { const i = Math.floor(((e.clientX - e.currentTarget.getBoundingClientRect().left) / w) * n); setHover(i >= 0 && i < n ? i : null); }} onPointerLeave={() => setHover(null)}>
            {bands.map(({ r, a, b }) => {
              const x0 = (a / n) * w, bw = ((b - a + 1) / n) * w, label = [`${r.stage} ${pct(r.chg)}`, r.stage].find(t => t.length * 6.2 <= bw - 8);
              return <g key={r.from}><rect x={x0 + 0.5} width={Math.max(0, bw - 1)} y={0} height={H - BOTTOM} fill={STAGE_COLOR[r.stage]} fillOpacity={0.15} /><rect x={x0 + 0.5} width={Math.max(0, bw - 1)} y={0} height={3} fill={STAGE_COLOR[r.stage]} />{label && <text x={x0 + 5} y={16} fontSize={11} fontWeight={600} fill="var(--foreground)">{label}</text>}</g>;
            })}
            {grid.map(v => <g key={v}><line x1={0} x2={w} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--muted-foreground)" : "var(--chart-grid)"} strokeDasharray={v === 0 ? "4 3" : undefined} /><text x={w + 6} y={y(v) + 3.5} fontSize={10.5} fill="var(--muted-foreground)">{v > 0 ? "+" : ""}{step < 1 ? v.toFixed(1) : v}%</text></g>)}
            {ticks.map(i => <text key={i} x={(i / n) * w} y={H - 7} fontSize={10.5} fill="var(--muted-foreground)">{short(dates[i]!)}</text>)}
            <path d={path(slow)} fill="none" stroke={EMA_COLORS.e50} strokeWidth={1.5} />
            <path d={path(fast)} fill="none" stroke={EMA_COLORS.e10} strokeWidth={1.5} />
            <path d={path(price)} fill="none" stroke="var(--foreground)" strokeWidth={2} strokeLinejoin="round" />
            {last != null && at == null && <circle cx={x(n - 1)} cy={y(last)} r={4} fill="var(--foreground)" stroke="var(--card)" strokeWidth={2} />}
            {at != null && <><line x1={x(at)} x2={x(at)} y1={0} y2={H - BOTTOM} stroke="var(--muted-foreground)" strokeDasharray="2 3" /><circle cx={x(at)} cy={y(price[at]!)} r={4} fill="var(--foreground)" stroke="var(--card)" strokeWidth={2} /></>}
          </svg>
        )}
        {at != null && (
          <div className="pointer-events-none absolute top-7 w-48 space-y-0.5 rounded-md border border-border bg-popover px-2.5 py-2 text-[11px] text-popover-foreground shadow-md" style={x(at) < w / 2 ? { left: x(at) + 12 } : { left: x(at) - 12, transform: "translateX(-100%)" }}>
            <b className="block font-semibold">{short(dates[at]!)} {dates[at]!.slice(0, 4)}</b>
            <span className="block"><b className={cn("font-mono", stageTone(price[at]!))}>{pct(price[at]!)}</b> since the start</span>
            {run && <span className="flex items-center gap-1.5"><i className="size-2.5 shrink-0 rounded-sm" style={{ background: STAGE_COLOR[run.stage] }} />{run.stage} {span(run)}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

const Key = ({ color, label }: { color: string; label: string }) => <span className="flex items-center gap-1.5"><i className="block w-3.5 border-t-2" style={{ borderColor: color }} />{label}</span>;
