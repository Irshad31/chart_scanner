import { useState, type ReactNode } from "react";
import { money } from "@/lib/base-scanner/display";
import type { CheatBars, Mark, SignalType, TodayRow } from "@/lib/cheat-entry/types";
import { EMA_COLORS } from "@/lib/sector-charts/types";

// Candles with EMA 21 / 50, the handle, the pivot and every signal. Hovering a signal
// (or picking one in the list, `focus`) draws the handle and pivot it was judged by.
const UP = "var(--signal-positive)", DOWN = "var(--signal-failed)", ZONE = "var(--signal-watch)", INK = "var(--foreground)", MUTED = "var(--muted-foreground)", CHEAT = "var(--primary)";
const W = 860, H = 380, RIGHT = 64, TOP = 10, BOTTOM = 36;

const SHAPES: Record<SignalType, { label: string; draw: (x: number, y: number) => ReactNode }> = {
  CHEAT: { label: "Cheat", draw: (x, y) => <path d={`M${x} ${y - 6}l6.5 11h-13z`} fill={CHEAT} stroke="var(--card)" /> },
  "CHEAT (repeat)": { label: "Cheat, later in a run", draw: (x, y) => <path d={`M${x} ${y - 5}l5.5 9.5h-11z`} fill="var(--card)" stroke={CHEAT} strokeWidth={1.5} /> },
  BREAKOUT: { label: "Breakout", draw: (x, y) => <rect x={x - 5} y={y - 5} width={10} height={10} fill={INK} stroke="var(--card)" /> },
  "NEAR-MISS": { label: "Near-miss", draw: (x, y) => <circle cx={x} cy={y} r={4} fill="none" stroke={MUTED} strokeWidth={1.5} /> },
};

export function CheatChart({ bars, row, handleBars, focus }: { bars: CheatBars; row: TodayRow; handleBars: number; focus: string | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = bars.t.length, marks = new Map(bars.marks.map(m => [m.i, m])), focused = focus ? bars.t.indexOf(focus) : -1;
  const shown: Mark | undefined = (hover != null ? marks.get(hover) : undefined) ?? marks.get(focused);
  const level = shown ? { from: shown.i - handleBars, to: shown.i - 1, top: shown.top, low: shown.low, pivot: shown.pivot }
    : { from: bars.t.indexOf(row.handle_from), to: bars.t.indexOf(row.handle_to), top: row.handle_top, low: row.handle_low, pivot: row.pivot };

  const prices = [...bars.h, ...bars.l, ...bars.e21, ...bars.e50, ...(focused >= 0 ? [marks.get(focused)?.pivot ?? bars.h[focused]!] : [row.pivot, row.handle_low])];
  const min = Math.min(...prices), max = Math.max(...prices), pad = (max - min) * 0.05 || 1, lo = min - pad, hi = max + pad;
  const step = (W - RIGHT) / n, mid = (i: number) => (i + 0.5) * step, y = (p: number) => TOP + ((hi - p) / (hi - lo)) * (H - TOP - BOTTOM), w = step * 0.64;
  const x0 = Math.max(0, level.from) * step, x1 = Math.max(0, level.to + 1) * step;
  const at = hover != null && hover < n ? hover : null, mark = at != null ? marks.get(at) : undefined;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`${row.symbol} candles with EMA 21 and 50, pivot ${money(level.pivot)} and handle ${money(level.low)} to ${money(level.top)}`}
        onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(), i = Math.floor((((e.clientX - r.left) / r.width) * W) / step); setHover(i >= 0 && i < n ? i : null); }} onPointerLeave={() => setHover(null)}>
        {Array.from({ length: 5 }, (_, k) => lo + ((hi - lo) * (k + 0.5)) / 5).map(p => (
          <g key={p}><line x1={0} x2={W - RIGHT} y1={y(p)} y2={y(p)} stroke="var(--chart-grid)" /><text x={W - RIGHT + 6} y={y(p) + 3} fontSize={10} fill={MUTED}>{p.toFixed(hi > 1000 ? 0 : 1)}</text></g>
        ))}
        {Array.from({ length: 5 }, (_, k) => Math.floor(((k + 0.5) * n) / 5)).map(i => <text key={i} x={mid(i)} y={H - 6} fontSize={10} textAnchor="middle" fill={MUTED}>{bars.t[i]?.slice(2)}</text>)}
        {x1 > x0 && <rect x={x0} width={x1 - x0} y={y(level.top)} height={Math.max(1, y(level.low) - y(level.top))} fill={ZONE} fillOpacity={0.18} />}
        <line x1={x0} x2={W - RIGHT} y1={y(level.top)} y2={y(level.top)} stroke={ZONE} strokeWidth={1.5} />
        {level.pivot <= hi && <><line x1={0} x2={W - RIGHT} y1={y(level.pivot)} y2={y(level.pivot)} stroke={INK} strokeDasharray="5 3" /><text x={4} y={y(level.pivot) - 4} fontSize={10.5} fill={MUTED}>Pivot {money(level.pivot)}</text></>}
        {bars.t.map((t, i) => {
          const o = bars.o[i]!, c = bars.c[i]!, color = c >= o ? UP : DOWN;
          return <g key={t}><line x1={mid(i)} x2={mid(i)} y1={y(bars.h[i]!)} y2={y(bars.l[i]!)} stroke={color} /><rect x={mid(i) - w / 2} width={w} y={y(Math.max(o, c))} height={Math.max(1, Math.abs(y(o) - y(c)))} fill={color} /></g>;
        })}
        {([[EMA_COLORS.e21, bars.e21], [EMA_COLORS.e50, bars.e50]] as const).map(([color, v]) => <polyline key={color} points={v.map((p, i) => `${mid(i)},${y(p)}`).join(" ")} fill="none" stroke={color} strokeWidth={1.6} />)}
        {focused >= 0 && <line x1={mid(focused)} x2={mid(focused)} y1={TOP} y2={H - BOTTOM} stroke={CHEAT} strokeOpacity={0.5} />}
        {bars.marks.map(m => <g key={`${m.i}${m.type}`}>{SHAPES[m.type].draw(mid(m.i), Math.min(H - BOTTOM + 10, y(bars.l[m.i]!) + 12))}</g>)}
        {at != null && <line x1={mid(at)} x2={mid(at)} y1={TOP} y2={H - BOTTOM} stroke={MUTED} strokeDasharray="2 3" />}
      </svg>
      {at != null && (
        <div className="pointer-events-none absolute top-1 max-w-72 space-y-0.5 rounded-md border border-border bg-card px-2.5 py-2 text-[11px] shadow-sm" style={at < n / 2 ? { right: 72 } : { left: 8 }}>
          <b className="block font-medium">{bars.t[at]}</b>
          <span className="block font-mono">O {bars.o[at]} H {bars.h[at]} L {bars.l[at]} C {bars.c[at]}</span>
          <span className="block text-muted-foreground">EMA 21 {bars.e21[at]} · EMA 50 {bars.e50[at]} · volume {bars.x[at] == null ? "not available" : `${bars.x[at]}x average`}</span>
          {mark && <span className="block border-t border-border pt-1"><b className="font-medium">{SHAPES[mark.type].label}</b>: {mark.why || mark.result.toLowerCase()}{mark.gain != null && `. Best gain after: ${mark.gain.toFixed(1)}%`}</span>}
        </div>
      )}
    </div>
  );
}

export function CheatLegend() {
  const line = (color: string, label: string, dashed = false) => <span className="flex items-center gap-1"><i className="block w-3.5" style={{ borderTop: `2px ${dashed ? "dashed" : "solid"} ${color}` }} />{label}</span>;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
      {Object.values(SHAPES).map(s => <span key={s.label} className="flex items-center gap-1"><svg width={14} height={14} aria-hidden>{s.draw(7, 7)}</svg>{s.label}</span>)}
      {line(EMA_COLORS.e21, "EMA 21")}{line(EMA_COLORS.e50, "EMA 50")}{line(INK, "Pivot", true)}{line(ZONE, "Handle top")}
      <span className="flex items-center gap-1"><i className="block h-2.5 w-3.5 rounded-sm bg-watch/20" />Handle</span>
    </div>
  );
}
