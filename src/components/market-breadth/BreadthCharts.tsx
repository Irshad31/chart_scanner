import { useEffect, useId, useMemo, useRef, useState } from "react";

const RIGHT = 54, TOP = 8;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(Math.floor(el.getBoundingClientRect().width));
    const ro = new ResizeObserver(e => { const r = e[0]; if (r) setW(Math.floor(r.contentRect.width)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceStep(span: number, n: number) {
  const raw = span / Math.max(1, n), mag = 10 ** Math.floor(Math.log10(raw || 1)), r = raw / mag;
  return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * mag;
}
export const fmtNum = (v: number) => (Math.abs(v) >= 1e5 ? `${(v / 1e5).toFixed(1)}L` : Math.abs(v) >= 1e3 ? `${(v / 1e3).toFixed(Math.abs(v) >= 1e4 ? 0 : 1)}k` : `${Math.round(v)}`);
export const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Month labels along the bottom, at least 44px apart; January shows the year. Over ~18 months: years only. */
function monthTicks(dates: string[], x: (i: number) => number, maxX: number) {
  const out: Array<{ i: number; label: string }> = [];
  const yearsOnly = dates.length > 380;
  let last = -Infinity;
  dates.forEach((d, i) => {
    if (i > 0 && d.slice(5, 7) === dates[i - 1]!.slice(5, 7)) return;
    if (yearsOnly && (i === 0 || d.slice(0, 4) === dates[i - 1]!.slice(0, 4))) return;
    if (i === 0 && dates.length > 1 && dates[1]!.slice(5, 7) === d.slice(5, 7) && Number(d.slice(8)) > 7) return; // partial first month
    const px = x(i);
    if (px - last < 44 || px < 14 || px > maxX - 14) return;
    const m = Number(d.slice(5, 7)) - 1;
    out.push({ i, label: m === 0 ? d.slice(0, 4) : MONTHS[m]! }); last = px;
  });
  return out;
}

type Tip = { label: string; value: string; color?: string };
function Tooltip({ x, width, date, rows }: { x: number; width: number; date: string; rows: Tip[] }) {
  const left = x + 12 + 170 > width ? x - 12 - 170 : x + 12;
  return (
    <div className="chart-tip pointer-events-none absolute top-1 z-10 w-[170px] !gap-0.5 !p-2 !text-[11px]" style={{ left }}>
      <b>{dateLabel(date)}</b>
      {rows.map(r => (
        <span key={r.label} className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-sans text-muted-foreground">{r.color && <i className="block h-0.5 w-3" style={{ background: r.color }} />}{r.label}</span>
          <b className="font-mono">{r.value}</b>
        </span>
      ))}
    </div>
  );
}

export type LineSeries = { key: string; label: string; color: string; values: Array<number | null> };

/** Line chart with crosshair + tooltip. `hover`/`onHover` let two stacked charts share one crosshair. */
export function LineChart({ dates, series, height, yMin, yMax, bands, format, xAxis = true, title, hover, onHover, ariaLabel }: {
  dates: string[]; series: LineSeries[]; height: number; yMin?: number; yMax?: number;
  bands?: Array<{ from: number; to: number; color: string }>; format: (v: number) => string; xAxis?: boolean; title?: string;
  hover?: number | null; onHover?: (i: number | null) => void; ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [own, setOwn] = useState<number | null>(null);
  const clipId = useId(); // lines past a fixed yMin/yMax are cut at the plot edge (the tooltip keeps the real value)
  const hv = hover !== undefined ? hover : own, setHv = onHover ?? setOwn;
  const bottom = xAxis ? 18 : 4, plotW = Math.max(10, width - RIGHT), plotH = height - TOP - bottom, n = dates.length;
  const g = useMemo(() => {
    const vals = series.flatMap(s => s.values.filter((v): v is number => v != null));
    if (!width || (!vals.length && (yMin == null || yMax == null))) return null; // fixed scales keep their grid with every line hidden
    let lo = yMin ?? Math.min(...vals), hi = yMax ?? Math.max(...vals);
    if (yMin == null || yMax == null) { const pad = (hi - lo || Math.abs(hi) || 1) * 0.06; if (yMin == null) lo -= pad; if (yMax == null) hi += pad; }
    const x = (i: number) => (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW), y = (v: number) => TOP + ((hi - v) / (hi - lo || 1)) * plotH;
    const step = niceStep(hi - lo, Math.max(2, Math.floor(plotH / 40))), ticks: number[] = [];
    for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) ticks.push(Math.round(t / step) * step);
    const paths = series.map(s => { let d = "", pen = false; s.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; }); return d; });
    return { x, y, ticks, paths, months: monthTicks(dates, x, plotW) };
  }, [series, dates, width, plotW, plotH, yMin, yMax, n]);
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), i = Math.round(((e.clientX - r.left) / plotW) * (n - 1));
    setHv(i >= 0 && i < n ? i : null);
  };
  return (
    <div ref={ref} className="relative w-full select-none" style={{ height }}>
      {g && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} onPointerMove={onMove} onPointerLeave={() => setHv(null)} className="block">
          {bands?.map(b => <rect key={b.from} x={0} y={g.y(b.to)} width={plotW} height={Math.max(0, g.y(b.from) - g.y(b.to))} fill={b.color} fillOpacity={0.07} />)}
          {g.ticks.map(t => <line key={t} x1={0} x2={plotW} y1={g.y(t)} y2={g.y(t)} stroke="var(--chart-grid)" />)}
          {g.ticks.map(t => <text key={`l${t}`} x={plotW + 6} y={g.y(t) + 3} fontSize={10} fill="var(--muted-foreground)" fontFamily="var(--font-mono)">{format(t)}</text>)}
          {xAxis && g.months.map(m => <text key={m.i} x={g.x(m.i)} y={height - 4} fontSize={10} textAnchor="middle" fill="var(--muted-foreground)">{m.label}</text>)}
          <clipPath id={clipId}><rect x={-4} y={TOP - 2} width={plotW + 8} height={plotH + 4} /></clipPath>
          {g.paths.map((d, k) => <path key={series[k]!.key} d={d} clipPath={`url(#${clipId})`} fill="none" stroke={series[k]!.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
          {title && <text x={6} y={TOP + 12} fontSize={11} fontWeight={600} fill="var(--foreground)">{title}</text>}
          {hv != null && <g pointerEvents="none">
            <line x1={g.x(hv)} x2={g.x(hv)} y1={TOP} y2={TOP + plotH} stroke="var(--foreground)" strokeOpacity={0.3} />
            {series.map(s => { const v = s.values[hv]; return v == null || (yMax != null && v > yMax) || (yMin != null && v < yMin) ? null : <circle key={s.key} cx={g.x(hv)} cy={g.y(v)} r={4} fill={s.color} stroke="var(--card)" strokeWidth={2} />; })}
          </g>}
        </svg>
      )}
      {g && hv != null && dates[hv] && <Tooltip x={g.x(hv)} width={width} date={dates[hv]} rows={series.map(s => ({ label: s.label, color: s.color, value: s.values[hv] == null ? "–" : format(s.values[hv]!) }))} />}
    </div>
  );
}

/** Positive/negative bars around zero (green up, red down) with a per-bar tooltip. */
export function BarChart({ dates, values, height, tip, ariaLabel }: { dates: string[]; values: number[]; height: number; tip: (i: number) => Tip[]; ariaLabel: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hv, setHv] = useState<number | null>(null);
  const plotW = Math.max(10, width - RIGHT), plotH = height - TOP - 18, n = values.length;
  const g = useMemo(() => {
    if (!n || !width) return null;
    const m = Math.max(1, ...values.map(Math.abs)) * 1.08, step = niceStep(2 * m, Math.max(2, Math.floor(plotH / 40)));
    const y = (v: number) => TOP + ((m - v) / (2 * m)) * plotH, slot = plotW / n, bw = Math.max(1, slot - (slot > 4 ? 2 : 0.5));
    const ticks: number[] = []; for (let t = Math.ceil(-m / step) * step; t <= m; t += step) ticks.push(Math.round(t / step) * step);
    return { y, slot, bw, ticks, months: monthTicks(dates, i => i * slot + slot / 2, plotW) };
  }, [values, dates, width, plotW, plotH, n]);
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => { if (!g) return; const r = e.currentTarget.getBoundingClientRect(), i = Math.floor((e.clientX - r.left) / g.slot); setHv(i >= 0 && i < n ? i : null); };
  return (
    <div ref={ref} className="relative w-full select-none" style={{ height }}>
      {g && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} onPointerMove={onMove} onPointerLeave={() => setHv(null)} className="block">
          {g.ticks.map(t => <line key={t} x1={0} x2={plotW} y1={g.y(t)} y2={g.y(t)} stroke={t === 0 ? "var(--muted-foreground)" : "var(--chart-grid)"} strokeOpacity={t === 0 ? 0.5 : 1} />)}
          {g.ticks.map(t => <text key={`l${t}`} x={plotW + 6} y={g.y(t) + 3} fontSize={10} fill="var(--muted-foreground)" fontFamily="var(--font-mono)">{fmtNum(t)}</text>)}
          {values.map((v, i) => {
            const y0 = g.y(0), y1 = g.y(v), top = Math.min(y0, y1), h = Math.max(1, Math.abs(y1 - y0));
            return <rect key={i} x={i * g.slot + (g.slot - g.bw) / 2} y={top} width={g.bw} height={h} rx={g.bw > 4 ? 1.5 : 0} fill={v >= 0 ? "var(--signal-positive)" : "var(--signal-failed)"} fillOpacity={hv == null || hv === i ? 0.9 : 0.45} />;
          })}
          {g.months.map(m => <text key={m.i} x={m.i * g.slot + g.slot / 2} y={height - 4} fontSize={10} textAnchor="middle" fill="var(--muted-foreground)">{m.label}</text>)}
        </svg>
      )}
      {g && hv != null && dates[hv] && <Tooltip x={hv * g.slot + g.slot / 2} width={width} date={dates[hv]} rows={tip(hv)} />}
    </div>
  );
}
