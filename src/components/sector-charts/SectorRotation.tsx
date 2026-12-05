import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useWidth } from "@/components/sector-charts/StageTrack";
import { short } from "@/components/sector-charts/stage-display";
import { FAST_W, MOM_W, QUADRANTS, SLOW_W, quadrantOf, type Quadrant, type RotationPoint } from "@/lib/sector-charts/rotation";
import { cn } from "@/lib/utils";

// A relative rotation graph: one trail per sector or index over its last weeks, the
// newest week the big dot. Right of 100 = stronger than the benchmark than usual,
// above 100 = that strength is rising.

export const QUAD_COLOR: Record<Quadrant, string> = { Leading: "var(--stage-strong)", Weakening: "var(--stage-weakening)", Lagging: "var(--stage-weak)", Improving: "var(--stage-improving)" };
const QUAD_NOTE: Record<Quadrant, string> = { Leading: "strong and gaining", Weakening: "strong but fading", Lagging: "weak and fading", Improving: "weak but gaining" };
const PAD = { l: 46, r: 14, t: 12, b: 36 };

export type RotationSeries = { name: string; note?: string; pts: RotationPoint[] };
type Placed = RotationSeries & { tail: Array<{ x: number; y: number; i: number }>; head: { x: number; y: number }; q: Quadrant };

export function RotationChart({ title, controls, series, weeks, end, trail, shown, onShow, presets, onPick, bench, noun, footer }: {
  title: ReactNode; controls?: ReactNode; series: RotationSeries[]; weeks: string[]; end: number; trail: number;
  shown: string[]; onShow: (names: string[]) => void; presets: Array<{ label: string; names: string[] }>;
  onPick?: ((name: string) => void) | undefined; bench: string; noun: string; footer?: ReactNode;
}) {
  const [box, width] = useWidth(), [hover, setHover] = useState<string | null>(null), [tip, setTip] = useState<{ name: string; i: number } | null>(null), [choose, setChoose] = useState(false);
  const on = useMemo(() => new Set(shown), [shown]);
  const heads = useMemo(() => series.flatMap(s => { const p = s.pts[end]; return p ? [{ name: s.name, q: quadrantOf(p.x, p.y) }] : []; }), [series, end]);
  const vis = useMemo<Placed[]>(() => series.filter(s => on.has(s.name) && s.pts[end]).map(s => {
    const tail: Placed["tail"] = [];
    for (let i = Math.max(0, end - trail + 1); i <= end; i++) { const p = s.pts[i]; if (p) tail.push({ ...p, i }); }
    const head = s.pts[end]!;
    return { ...s, tail, head, q: quadrantOf(head.x, head.y) };
  }), [series, on, end, trail]);

  const W = Math.max(width, 320), H = Math.round(Math.min(640, Math.max(380, W * 0.52))), pw = W - PAD.l - PAD.r, ph = H - PAD.t - PAD.b;
  const xr = reach(vis, "x"), yr = reach(vis, "y");
  const X = (v: number) => PAD.l + ((v - 100 + xr) / (2 * xr)) * pw, Y = (v: number) => PAD.t + ((100 + yr - v) / (2 * yr)) * ph;
  const labels = useMemo(() => placeLabels(vis, X, Y, W, H, hover), [vis, xr, yr, W, H, hover]); // eslint-disable-line react-hooks/exhaustive-deps
  const tipRow = tip && vis.find(s => s.name === tip.name), tipPt = tipRow?.pts[tip!.i];

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-muted/50 px-3 py-2 text-xs">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="flex flex-wrap gap-x-3 gap-y-1">{QUADRANTS.map(q => (
          <span key={q} className="flex items-center gap-1"><i className="size-2.5 rounded-sm" style={{ background: QUAD_COLOR[q] }} />{q} <b className="font-mono">{heads.filter(h => h.q === q).length}</b></span>
        ))}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">{controls}</div>
      </div>
      <div ref={box} className="relative" onMouseLeave={() => { setHover(null); setTip(null); }}>
        {width > 0 && (
          <svg width={W} height={H} role="img" aria-label={`${noun} rotation against ${bench}, week ending ${weeks[end] ? short(weeks[end]!) : ""}`} className="block select-none">
            {QUADRANTS.map(q => {
              const right = q === "Leading" || q === "Weakening", top = q === "Leading" || q === "Improving";
              const x0 = right ? X(100) : PAD.l, y0 = top ? PAD.t : Y(100), w = right ? PAD.l + pw - X(100) : X(100) - PAD.l, h = top ? Y(100) - PAD.t : PAD.t + ph - Y(100);
              const tx = right ? PAD.l + pw - 8 : PAD.l + 8, ty = top ? PAD.t + 16 : PAD.t + ph - 9, anchor = right ? "end" : "start";
              return (
                <g key={q}>
                  <rect x={x0} y={y0} width={Math.max(0, w)} height={Math.max(0, h)} fill={QUAD_COLOR[q]} fillOpacity={0.07} />
                  <text x={tx} y={ty} textAnchor={anchor} fontSize={11} fill="var(--muted-foreground)"><tspan fontWeight={700} fill={QUAD_COLOR[q]}>■ </tspan><tspan fontWeight={600} fill="var(--foreground)">{q}</tspan>{pw > 620 && ` · ${QUAD_NOTE[q]}`}</text>
                </g>
              );
            })}
            {ticks(xr).map(v => <g key={`x${v}`}><line x1={X(v)} x2={X(v)} y1={PAD.t} y2={PAD.t + ph} stroke="var(--border)" strokeOpacity={v === 100 ? 0 : 0.7} /><text x={X(v)} y={PAD.t + ph + 14} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)">{fmt(v, xr)}</text></g>)}
            {ticks(yr).map(v => <g key={`y${v}`}><line x1={PAD.l} x2={PAD.l + pw} y1={Y(v)} y2={Y(v)} stroke="var(--border)" strokeOpacity={v === 100 ? 0 : 0.7} /><text x={PAD.l - 6} y={Y(v) + 3} textAnchor="end" fontSize={10} fill="var(--muted-foreground)">{fmt(v, yr)}</text></g>)}
            <line x1={X(100)} x2={X(100)} y1={PAD.t} y2={PAD.t + ph} stroke="var(--muted-foreground)" strokeOpacity={0.6} />
            <line x1={PAD.l} x2={PAD.l + pw} y1={Y(100)} y2={Y(100)} stroke="var(--muted-foreground)" strokeOpacity={0.6} />
            <text x={PAD.l + pw / 2} y={H - 6} textAnchor="middle" fontSize={10.5} fill="var(--muted-foreground)">RS-Ratio: strength vs {bench} against its usual level →</text>
            <text x={11} y={PAD.t + ph / 2} textAnchor="middle" fontSize={10.5} fill="var(--muted-foreground)" transform={`rotate(-90 11 ${PAD.t + ph / 2})`}>RS-Momentum: is that strength rising →</text>
            <defs><clipPath id={`rot-${noun}`}><rect x={PAD.l} y={PAD.t} width={pw} height={ph} /></clipPath></defs>
            <g clipPath={`url(#rot-${noun})`}>
              {vis.map(s => {
                const c = QUAD_COLOR[s.q], dim = hover && hover !== s.name, d = smooth(s.tail.map(p => [X(p.x), Y(p.y)]));
                return (
                  <g key={s.name} opacity={dim ? 0.15 : 1} onMouseEnter={() => setHover(s.name)} onClick={onPick && (() => onPick(s.name))} className={onPick ? "cursor-pointer" : undefined}>
                    <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
                    <path d={d} fill="none" stroke={c} strokeWidth={hover === s.name ? 3 : 2} strokeLinecap="round" />
                    {s.tail.slice(0, -1).map(p => <circle key={p.i} cx={X(p.x)} cy={Y(p.y)} r={hover === s.name ? 3.5 : 2.5} fill={c} onMouseEnter={() => setTip({ name: s.name, i: p.i })} />)}
                  </g>
                );
              })}
              {/* newest weeks above every trail, so none is hidden under another sector's trail */}
              {vis.map(s => (
                <circle key={s.name} cx={X(s.head.x)} cy={Y(s.head.y)} r={hover === s.name ? 7 : 5.5} fill={QUAD_COLOR[s.q]} stroke="var(--card)" strokeWidth={2} opacity={hover && hover !== s.name ? 0.15 : 1}
                  onMouseEnter={() => { setHover(s.name); setTip({ name: s.name, i: end }); }} onClick={onPick && (() => onPick(s.name))} className={onPick ? "cursor-pointer" : undefined} />
              ))}
            </g>
            {vis.map(s => { const l = labels.get(s.name); return l && (
              <text key={s.name} x={l.x} y={l.y} textAnchor={l.anchor} fontSize={11} fontWeight={hover === s.name ? 700 : 500} fill="var(--foreground)" opacity={hover && hover !== s.name ? 0.2 : 1}
                stroke="var(--card)" strokeWidth={3} paintOrder="stroke" strokeLinejoin="round" className="pointer-events-none">{l.text}</text>
            ); })}
            {!vis.length && <text x={PAD.l + pw / 2} y={PAD.t + ph / 2} textAnchor="middle" fontSize={12} fill="var(--muted-foreground)">{shown.length ? `Not enough weeks of prices yet` : `No ${noun} picked: choose some below`}</text>}
          </svg>
        )}
        {tipRow && tipPt && (
          <div className="pointer-events-none absolute z-10 w-max max-w-[260px] rounded-md border border-border bg-popover px-2.5 py-1.5 text-[11px] text-popover-foreground shadow-md"
            style={{ left: X(tipPt.x), top: Y(tipPt.y), transform: `translate(${X(tipPt.x) > W - 240 ? "calc(-100% - 10px)" : "10px"}, ${Y(tipPt.y) > H - 90 ? "calc(-100% - 6px)" : "6px"})` }}>
            <b className="block text-xs">{tipRow.name}</b>
            <span className="text-muted-foreground">Week ending {short(weeks[tip!.i]!)}{tipRow.note ? ` · ${tipRow.note}` : ""}</span>
            <span className="mt-0.5 flex items-center gap-1"><i className="size-2.5 rounded-sm" style={{ background: QUAD_COLOR[quadrantOf(tipPt.x, tipPt.y)] }} /><b>{quadrantOf(tipPt.x, tipPt.y)}</b> · {QUAD_NOTE[quadrantOf(tipPt.x, tipPt.y)]}</span>
            <span className="block font-mono">RS-Ratio {tipPt.x.toFixed(2)} · RS-Momentum {tipPt.y.toFixed(2)}</span>
            {onPick && <span className="block text-muted-foreground">Click to open its charts</span>}
          </div>
        )}
      </div>
      <div className="border-t border-border px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button type="button" onClick={() => setChoose(c => !c)} aria-expanded={choose} className="flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium hover:bg-accent">
            Showing {vis.length} of {series.length} {noun}{choose ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
          {choose && presets.map(p => <button key={p.label} type="button" onClick={() => onShow(p.names)} className="rounded-md border border-border px-2 py-0.5 hover:bg-accent">{p.label}</button>)}
          {footer}
        </div>
        {choose && (
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={`${noun} to show`}>
            {[...series].sort((a, b) => a.name.localeCompare(b.name)).map(s => {
              const h = heads.find(x => x.name === s.name), pressed = on.has(s.name);
              return (
                <button key={s.name} type="button" aria-pressed={pressed} onClick={() => onShow(pressed ? shown.filter(n => n !== s.name) : [...shown, s.name])}
                  className={cn("flex items-center gap-1.5 rounded-full border px-2 py-0.5", pressed ? "border-primary bg-accent font-medium" : "border-border text-muted-foreground hover:bg-accent")}
                  title={h ? `${h.q} now${s.note ? ` · ${s.note}` : ""}` : "Not enough weeks of prices yet"}>
                  <i className="size-2 rounded-full" style={{ background: h ? QUAD_COLOR[h.q] : "var(--muted-foreground)" }} />{s.name}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** Half-width of an axis around 100: every newest point fits; a long trail of one outlier may run off the edge. */
function reach(vis: Placed[], k: "x" | "y") {
  const all = vis.flatMap(s => s.tail.map(p => Math.abs(p[k] - 100))).sort((a, b) => a - b);
  const heads = Math.max(0, ...vis.map(s => Math.abs(s.head[k] - 100)));
  const typical = (all[Math.floor(all.length * 0.9)] ?? 0) * 1.6;
  return Math.max(0.5, heads, Math.min(all.at(-1) ?? 0, typical)) * 1.12;
}
function ticks(r: number) {
  const step = [0.25, 0.5, 1, 2, 2.5, 5, 10, 20].find(s => (2 * r) / s <= 8) ?? 50, out: number[] = [];
  for (let v = Math.ceil((100 - r) / step) * step; v <= 100 + r; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}
const fmt = (v: number, r: number) => (r < 1.5 ? v.toFixed(2).replace(/0$/, "") : r < 6 ? v.toFixed(1).replace(/\.0$/, "") : v.toFixed(0));

/** A smooth curve through the points (Catmull-Rom as cubic Béziers). */
function smooth(p: Array<[number, number]>) {
  if (!p.length) return "";
  let d = `M${p[0]![0].toFixed(1)} ${p[0]![1].toFixed(1)}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] ?? p[i]!, b = p[i]!, c = p[i + 1]!, e = p[i + 2] ?? c;
    d += `C${(b[0] + (c[0] - a[0]) / 6).toFixed(1)} ${(b[1] + (c[1] - a[1]) / 6).toFixed(1)} ${(c[0] - (e[0] - b[0]) / 6).toFixed(1)} ${(c[1] - (e[1] - b[1]) / 6).toFixed(1)} ${c[0].toFixed(1)} ${c[1].toFixed(1)}`;
  }
  return d;
}

/** Name labels at the newest points, farthest from the centre first; a label that would overlap another is left out (hover shows it). */
function placeLabels(vis: Placed[], X: (v: number) => number, Y: (v: number) => number, W: number, H: number, hover: string | null) {
  const out = new Map<string, { x: number; y: number; anchor: "start" | "end" | "middle"; text: string }>(), boxes: Array<[number, number, number, number]> = [];
  for (const s of vis) { const x = X(s.head.x), y = Y(s.head.y); boxes.push([x - 6, y - 6, x + 6, y + 6]); }
  const order = [...vis].sort((a, b) => (b.name === hover ? 1 : 0) - (a.name === hover ? 1 : 0) || Math.hypot(b.head.x - 100, b.head.y - 100) - Math.hypot(a.head.x - 100, a.head.y - 100));
  for (const s of order) {
    const text = s.name.length > 26 ? `${s.name.slice(0, 25)}…` : s.name, w = text.length * 6.1, x = X(s.head.x), y = Y(s.head.y);
    const tries: Array<[number, number, "start" | "end" | "middle", number]> = [[x + 9, y + 4, "start", x + 9], [x - 9, y + 4, "end", x - 9 - w], [x, y - 10, "middle", x - w / 2], [x, y + 18, "middle", x - w / 2]];
    for (const [tx, ty, anchor, left] of tries) {
      const b: [number, number, number, number] = [left, ty - 10, left + w, ty + 3];
      if (b[0] < PAD.l || b[2] > W - PAD.r || b[1] < PAD.t || b[3] > H - PAD.b) continue;
      if (s.name !== hover && boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1] && !(o[0] === x - 6 && o[1] === y - 6))) continue;
      boxes.push(b); out.set(s.name, { x: tx, y: ty, anchor, text });
      break;
    }
  }
  return out;
}

export const ROTATION_NOTE = `Each trail is the last weeks of one line, the big dot its newest week. RS-Ratio: the line ÷ the benchmark, its ${FAST_W}-week average against its ${SLOW_W}-week average (100 = its usual level). RS-Momentum: how RS-Ratio changed over ${MOM_W} weeks. Lines usually turn clockwise: Improving → Leading → Weakening → Lagging. The newest week can be part of a week.`;
