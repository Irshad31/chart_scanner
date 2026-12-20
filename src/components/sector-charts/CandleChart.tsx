import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { EMA_COLORS, PERIOD_SPAN, isIntraday, type Bar, type Period, type Timeframe } from "@/lib/sector-charts/types";

const UP = "var(--signal-positive)", DOWN = "var(--signal-failed)", VWAP = "#2563eb";
// Volume bar opacity comes from the theme (--chart-vol-opacity in styles.css).
const VOL_STYLE = { fillOpacity: "var(--chart-vol-opacity, 0.6)" } as const;
const IST = 5.5 * 3600 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EMAS = ["e10", "e21", "e50"] as const;
export type EmaKey = (typeof EMAS)[number];
export type EmaVisibility = Record<EmaKey, boolean>;
/** Which EMAs every chart on the page draws (set from the chart key's checkboxes). */
export const EmaVisibilityContext = createContext<EmaVisibility>({ e10: false, e21: true, e50: true });
const EMA_LABEL: Record<EmaKey, string> = { e10: "EMA10", e21: "EMA21", e50: "EMA50" };

const ist = (t: number) => new Date(t * 1000 + IST);
const dayKey = (t: number) => ist(t).toISOString().slice(0, 10);
export function barLabel(t: number, tf: Timeframe, period: Period, long = false) {
  const d = ist(t), hm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  if (isIntraday(tf)) return long ? `${day}, ${hm}` : period === "1S" ? hm : day;
  return long ? `${day} ${d.getUTCFullYear()}` : period === "1Y" ? `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}` : day;
}
// Time-axis labels where a calendar unit starts, TradingView-style:
// daily → month names (the year at January; weeks for a 1-month view),
// intraday "Today" → hours, intraday multi-day → each day.
function timeTicks(bars: Bar[], tf: Timeframe, period: Period) {
  const out: Array<{ i: number; label: string }> = [];
  bars.forEach((bar, i) => {
    const prev = bars[i - 1];
    if (!prev) return;
    const b = ist(bar.t), p = ist(prev.t), day = `${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}`;
    if (!isIntraday(tf)) {
      if (period === "1M") { if (b.getUTCDay() < p.getUTCDay() || bar.t - prev.t > 4 * 86400) out.push({ i, label: day }); }
      else if (b.getUTCMonth() !== p.getUTCMonth()) out.push({ i, label: b.getUTCMonth() === 0 ? String(b.getUTCFullYear()) : MONTHS[b.getUTCMonth()]! });
    } else if (period === "1S") {
      if (b.getUTCHours() !== p.getUTCHours()) out.push({ i, label: `${String(b.getUTCHours()).padStart(2, "0")}:00` });
    } else if (dayKey(bar.t) !== dayKey(prev.t)) out.push({ i, label: day });
  });
  return out;
}
const price = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Round price-axis step (1, 2, 2.5 or 5 × 10ⁿ) giving about `count` levels over the range. */
function niceStep(range: number, count: number) {
  const raw = range / Math.max(1, count), mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
}
/** Axis label: one decimal for steps of 1 or more (3,250.0), two below that. */
const axisPrice = (n: number, step: number) => n.toLocaleString("en-IN", { minimumFractionDigits: step >= 1 ? 1 : 2, maximumFractionDigits: step >= 1 ? 1 : 2 });
export const compactVol = (n: number) => new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(n);

// Width of the element, kept current with a ResizeObserver.
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(entries => { const e = entries[0]; if (e) setW(Math.floor(e.contentRect.width)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

type Props = {
  bars: Bar[];
  timeframe: Timeframe;
  period: Period;
  height: number;
  /** Dashed line at this price (close before the period). */
  baseLine?: number | null;
  /** Green dashed "52W high" line at this price (Near 52W high page). */
  highLine?: number | null;
  /** Price axis, time axis and the full hover readout. */
  axes?: boolean;
  label: string;
  /** RS line: stock ÷ benchmark per bar, drawn in the lower part of the price area on its own scale. */
  rs?: RsLine | null | undefined;
  /** Green zones where the stock was relatively strong vs the benchmark (daily charts). */
  zones?: RsZones | null | undefined;
};
/** `values` line up with `bars` (null where the benchmark has no bar); `dots`: bar indexes of new 52-week RS highs. */
export type RsLine = { values: Array<number | null>; dots?: ReadonlySet<number> | undefined; bench: string };
/** Relatively strong periods on this chart: `a`–`z` are bar indexes; `from`/`to` the whole period's days (may run past the bars shown); `pct` how far it beat the benchmark. */
export type RsZones = { zones: Array<{ a: number; z: number; from: string; to: string; pct: number }>; bench: string };
const RS_COLOR = "#2563eb";
const ZONE_FILL = "var(--signal-positive)", ZONE_OPACITY = 0.09;
const zoneDay = (d: string) => { const [y, m, dd] = d.split("-"); return `${Number(dd)} ${MONTHS[Number(m) - 1]} ${y!.slice(2)}`; };
const RS_BAND = 0.32; // share of the price area the RS line uses, at the bottom

/**
 * Lightweight SVG candlestick chart with volume, 10/21/50 EMAs and (intraday)
 * VWAP. Plain paths, so a hundred of them on one page stay fast.
 */
export function CandleChart({ bars, timeframe, period, height, baseLine, highLine, axes = false, label, rs, zones }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  // Time axis on every chart tall enough for it (not the small Focus-view strip).
  const showTime = axes || height >= 120;
  const right = axes ? 58 : 0, bottom = showTime ? 18 : 0;
  const plotW = Math.max(10, width - right), plotH = height - bottom;
  const volH = Math.round(plotH * 0.2), priceH = plotH - volH - 3;
  const intraday = isIntraday(timeframe);
  const show = useContext(EmaVisibilityContext);
  const shownEmas = useMemo(() => EMAS.filter(k => show[k]), [show]);

  const g = useMemo(() => {
    if (!bars.length || width === 0) return null;
    const vals = bars.flatMap(b => [b.l, b.h]);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    // Let EMAs and the base line widen the scale a little, not squash the candles.
    const span0 = hi - lo || hi * 0.01 || 1;
    for (const b of bars) for (const k of shownEmas) { const v = b[k]; if (v != null && v > lo - span0 * 0.35 && v < hi + span0 * 0.35) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    for (const v of [baseLine, highLine]) if (v != null && v > lo - span0 * 0.35 && v < hi + span0 * 0.35) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const pad = (hi - lo || 1) * 0.05; lo -= pad; hi += pad;
    const y = (v: number) => ((hi - v) / (hi - lo)) * priceH;
    // Daily: room for the whole period (20 trading days a month, a little under the
    // real count so fully listed stocks still fill the width) so a recently
    // listed stock keeps normal-width candles, drawn on the right after empty space.
    const slots = intraday ? bars.length : Math.max(bars.length, PERIOD_SPAN[period] * 20), offset = slots - bars.length;
    const step = plotW / slots, bw = Math.max(0.8, Math.min(12, step * 0.66));
    const x = (i: number) => (i + offset) * step + step / 2;
    const vmax = Math.max(1, ...bars.map(b => b.v));
    let wu = "", wd = "", bu = "", bd = "", vu = "", vd = "";
    bars.forEach((b, i) => {
      const cx = x(i), up = b.c >= b.o;
      const wick = `M${cx.toFixed(1)} ${y(b.h).toFixed(1)}V${y(b.l).toFixed(1)}`;
      const top = y(Math.max(b.o, b.c)), bh = Math.max(0.8, Math.abs(y(b.o) - y(b.c)));
      const body = `M${(cx - bw / 2).toFixed(1)} ${top.toFixed(1)}h${bw.toFixed(1)}v${bh.toFixed(1)}h${(-bw).toFixed(1)}Z`;
      const vh = Math.max(b.v > 0 ? 0.6 : 0, (b.v / vmax) * volH);
      const vbar = `M${(cx - bw / 2).toFixed(1)} ${(plotH - vh).toFixed(1)}h${bw.toFixed(1)}V${plotH}h${(-bw).toFixed(1)}Z`;
      if (up) { wu += wick; bu += body; vu += vbar; } else { wd += wick; bd += body; vd += vbar; }
    });
    const line = (k: (typeof EMAS)[number]) => {
      let d = "", pen = false;
      bars.forEach((b, i) => { const v = b[k]; if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; });
      return d;
    };
    const emas = { e10: line("e10"), e21: line("e21"), e50: line("e50") };
    // VWAP restarts each session (intraday only).
    let vwapD = "";
    if (intraday) {
      let pv = 0, vv = 0, day = "";
      bars.forEach((b, i) => {
        const k = dayKey(b.t), first = k !== day;
        if (first) { day = k; pv = 0; vv = 0; }
        pv += ((b.h + b.l + b.c) / 3) * Math.max(b.v, 1); vv += Math.max(b.v, 1);
        vwapD += `${first ? "M" : "L"}${x(i).toFixed(1)} ${y(pv / vv).toFixed(1)}`;
      });
    }
    const seps: number[] = [];
    if (intraday && period !== "1S") bars.forEach((b, i) => { const p = bars[i - 1]; if (p && dayKey(b.t) !== dayKey(p.t)) seps.push((i + offset) * step); });
    // Price levels at round numbers, about one every 50px (TradingView-style).
    const tickStep = niceStep(hi - lo, Math.floor(priceH / 50));
    const ticks: number[] = [];
    for (let t = Math.ceil(lo / tickStep) * tickStep; t <= hi; t += tickStep) if (y(t) > 6 && y(t) < priceH - 4) ticks.push(Math.round(t / tickStep) * tickStep);
    // Keep labels at least 56px apart and clear of the edges.
    const xTicks: Array<{ i: number; label: string }> = [];
    if (showTime) {
      let last = -Infinity;
      for (const t of timeTicks(bars, timeframe, period)) {
        const px = x(t.i);
        if (px < 16 || px > plotW - 16 || px - last < 56) continue;
        xTicks.push(t); last = px;
      }
    }
    return { y, x, step, offset, wu, wd, bu, bd, vu, vd, emas, vwapD, seps, ticks, tickStep, vmax, xTicks };
  }, [bars, width, plotW, priceH, plotH, volH, baseLine, highLine, intraday, period, timeframe, showTime, shownEmas]);

  // RS line: own scale in the bottom RS_BAND of the price area (no axis numbers); small strip charts skip it.
  const r = useMemo(() => {
    if (!g || !rs || height < 100) return null;
    const vals = rs.values.filter((v): v is number => v != null);
    if (vals.length < 2) return null;
    const lo = Math.min(...vals), hi = Math.max(...vals), band = priceH * RS_BAND;
    const ry = (v: number) => priceH - 4 - ((v - lo) / (hi - lo || 1)) * (band - 8);
    let d = "", pen = false;
    rs.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${g.x(i).toFixed(1)} ${ry(v).toFixed(1)}`; pen = true; });
    const first = vals[0]!, last = vals[vals.length - 1]!;
    const dots = [...(rs.dots ?? [])].filter(i => rs.values[i] != null).map(i => ({ i, x: g.x(i), y: ry(rs.values[i]!) }));
    return { d, dots, first, chg: (last / first - 1) * 100, tagY: ry(last) };
  }, [g, rs, height, priceH]);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!g) return;
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left) / g.step) - g.offset;
    setHover(i >= 0 && i < bars.length ? i : null);
  };
  const hb = hover != null ? bars[hover] : undefined;
  const thin = axes ? 1.4 : 1;
  // Small strip charts (under 100px) skip the zones, like the RS line.
  const zs = zones && height >= 100 ? zones.zones : [];
  const hz = hover != null ? zs.find(z => hover >= z.a && hover <= z.z) : undefined;

  return (
    <div ref={ref} className="relative w-full select-none" style={{ height }}>
      {g && (
        <svg width={width} height={height} role="img" aria-label={label} onPointerMove={onMove} onPointerLeave={() => setHover(null)} className="block">
          {zs.map(z => {
            const x1 = Math.max(0, g.x(z.a) - g.step / 2), x2 = Math.min(plotW, g.x(z.z) + g.step / 2);
            return <rect key={`z${z.a}`} x={x1} y={0} width={Math.max(1, x2 - x1)} height={plotH} fill={ZONE_FILL} fillOpacity={ZONE_OPACITY} pointerEvents="none" />;
          })}
          {g.ticks.map(t => <line key={t} x1={0} x2={plotW} y1={g.y(t)} y2={g.y(t)} stroke="var(--chart-grid)" strokeWidth={1} />)}
          {g.xTicks.map(t => <line key={`v${t.i}`} x1={g.x(t.i)} x2={g.x(t.i)} y1={0} y2={plotH} stroke="var(--chart-grid)" strokeWidth={1} />)}
          {g.seps.map(s => <line key={s} x1={s} x2={s} y1={0} y2={plotH} stroke="var(--border)" strokeDasharray="2 3" />)}
          <path d={g.vu} fill={UP} style={VOL_STYLE} />
          <path d={g.vd} fill={DOWN} style={VOL_STYLE} />
          {baseLine != null && g.y(baseLine) >= 0 && g.y(baseLine) <= priceH && (
            <line x1={0} x2={plotW} y1={g.y(baseLine)} y2={g.y(baseLine)} stroke="var(--muted-foreground)" strokeDasharray="4 4" strokeWidth={1} strokeOpacity={0.6} />
          )}
          {highLine != null && g.y(highLine) >= 0 && g.y(highLine) <= priceH && <>
            <line x1={0} x2={plotW} y1={g.y(highLine)} y2={g.y(highLine)} stroke="var(--signal-positive)" strokeDasharray="5 4" strokeWidth={1} />
            {axes && <text x={4} y={g.y(highLine) + (g.y(highLine) < 14 ? 12 : -4)} fontSize={10} fill="var(--signal-positive)" fontFamily="var(--font-mono)">52W high {price(highLine)}</text>}
          </>}
          {g.vwapD && <path d={g.vwapD} fill="none" stroke={VWAP} strokeWidth={thin} strokeDasharray="5 3" strokeOpacity={0.85} />}
          <path d={g.wu} stroke={UP} strokeWidth={1} />
          <path d={g.wd} stroke={DOWN} strokeWidth={1} />
          <path d={g.bu} fill={UP} />
          <path d={g.bd} fill={DOWN} />
          {shownEmas.map(k => <path key={k} d={g.emas[k]} fill="none" stroke={EMA_COLORS[k]} strokeWidth={thin} strokeLinejoin="round" />)}
          {r && <g pointerEvents="none">
            <path d={r.d} fill="none" stroke={RS_COLOR} strokeWidth={axes ? 1.6 : 1.2} strokeLinejoin="round" />
            {r.dots.map(p => <circle key={p.i} cx={p.x} cy={p.y} r={axes ? 3.5 : 2.5} fill={RS_COLOR} stroke="var(--card)" strokeWidth={1.5}><title>RS at a new 52-week high vs {rs!.bench}</title></circle>)}
            {axes && <>
              <rect x={plotW + 1} y={r.tagY - 8} width={right - 2} height={16} rx={3} fill={RS_COLOR} />
              <text x={plotW + 4} y={r.tagY + 3.5} fontSize={9.5} fill="#fff" fontFamily="var(--font-mono)">RS {r.chg > 0 ? "+" : ""}{r.chg.toFixed(0)}%</text>
            </>}
          </g>}
          {axes && <>
            {/* Volume scale: separator at the top of the volume bars, labelled with the largest volume in view. */}
            <line x1={0} x2={plotW + right} y1={plotH - volH} y2={plotH - volH} stroke="var(--chart-grid)" strokeWidth={1} />
            <text x={plotW + 6} y={plotH - volH + 11} fontSize={10} fill="var(--muted-foreground)" fontFamily="var(--font-mono)">{compactVol(g.vmax)}</text>
          </>}
          {axes && g.ticks.map(t => (
            <text key={`t${t}`} x={plotW + 6} y={g.y(t) + 3} fontSize={10} fill="var(--muted-foreground)" fontFamily="var(--font-mono)">{axisPrice(t, g.tickStep)}</text>
          ))}
          {g.xTicks.map(t => (
            <text key={`x${t.i}`} x={g.x(t.i)} y={height - 4} fontSize={10} textAnchor="middle" fill="var(--muted-foreground)" fontFamily="var(--font-sans)">{t.label}</text>
          ))}
          {hb && hover != null && (
            <g pointerEvents="none">
              <line x1={g.x(hover)} x2={g.x(hover)} y1={0} y2={plotH} stroke="var(--foreground)" strokeOpacity={0.35} />
              {axes && <>
                <line x1={0} x2={plotW} y1={g.y(hb.c)} y2={g.y(hb.c)} stroke="var(--foreground)" strokeOpacity={0.25} strokeDasharray="3 3" />
                <rect x={plotW + 1} y={g.y(hb.c) - 8} width={right - 2} height={16} rx={3} fill="var(--foreground)" />
                <text x={plotW + 6} y={g.y(hb.c) + 3} fontSize={10} fill="var(--background)" fontFamily="var(--font-mono)">{price(hb.c)}</text>
              </>}
            </g>
          )}
        </svg>
      )}
      {hb && (
        <div className="chart-tip pointer-events-none absolute left-1 top-0 z-10 !gap-0.5 !p-1.5 !text-[10px]">
          <b>{barLabel(hb.t, timeframe, period, true)}{intraday ? " IST" : ""}</b>
          <span>O {price(hb.o)} · H {price(hb.h)} · L {price(hb.l)} · C {price(hb.c)}</span>
          <span>Vol {compactVol(hb.v)}</span>
          {r && hover != null && rs!.values[hover] != null && (
            <span style={{ color: RS_COLOR }}>RS vs {rs!.bench} {((rs!.values[hover]! / r.first - 1) * 100 > 0 ? "+" : "")}{((rs!.values[hover]! / r.first - 1) * 100).toFixed(1)}% since period start{rs!.dots?.has(hover) ? " · new 52W high" : ""}</span>
          )}
          {hz && (
            <span className="text-positive">RS strong vs {zones!.bench}: {zoneDay(hz.from)} → {hz.z === bars.length - 1 ? "now" : zoneDay(hz.to)} · {hz.pct > 0 ? "+" : ""}{hz.pct.toFixed(1)}%</span>
          )}
          {axes && shownEmas.length > 0 && (
            <span>
              {shownEmas.map((k, i) => (
                <span key={k}>{i > 0 && " · "}<span style={{ color: EMA_COLORS[k] }}>{EMA_LABEL[k]} {hb[k] != null ? price(hb[k]) : "–"}</span></span>
              ))}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** Key for the lines drawn on every chart; each EMA has a checkbox to show or hide it. */
export function ChartKey({ intraday, emas, onToggleEma, rsLine, rsZones }: {
  intraday: boolean; emas: EmaVisibility; onToggleEma: (k: EmaKey, on: boolean) => void;
  /** RS line checkbox (pages that draw it). */
  rsLine?: { on: boolean; bench: string; onToggle: (on: boolean) => void };
  /** "RS strong" zones checkbox (pages that draw them). */
  rsZones?: { on: boolean; bench: string; onToggle: (on: boolean) => void };
}) {
  const sw = (color: string, text: string, dashed = false) => (
    <span className="flex items-center gap-1"><i className="block w-3.5" style={{ borderTop: `2px ${dashed ? "dashed" : "solid"} ${color}` }} />{text}</span>
  );
  return (
    <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
      {EMAS.map(k => (
        <label key={k} className="flex cursor-pointer items-center gap-1 hover:text-foreground" title={`Show or hide the ${k.slice(1)}-period EMA`}>
          <input type="checkbox" checked={emas[k]} onChange={e => onToggleEma(k, e.target.checked)} className="size-3 cursor-pointer" style={{ accentColor: EMA_COLORS[k] }} />
          <i className="block w-3.5" style={{ borderTop: `2px solid ${EMA_COLORS[k]}`, opacity: emas[k] ? 1 : 0.35 }} />
          <span className={emas[k] ? "" : "line-through opacity-60"}>EMA {k.slice(1)}</span>
        </label>
      ))}
      {rsLine && (
        <label className="flex cursor-pointer items-center gap-1 hover:text-foreground" title={`RS line: stock ÷ ${rsLine.bench}, drawn in the lower part of each chart on its own scale. Blue dot = RS at a new 52-week high (daily charts).`}>
          <input type="checkbox" checked={rsLine.on} onChange={e => rsLine.onToggle(e.target.checked)} className="size-3 cursor-pointer" style={{ accentColor: RS_COLOR }} />
          <i className="block w-3.5" style={{ borderTop: `2px solid ${RS_COLOR}`, opacity: rsLine.on ? 1 : 0.35 }} />
          <span className={rsLine.on ? "" : "line-through opacity-60"}>RS line <span className="text-[10px]">(÷ {rsLine.bench}, <i className="inline-block size-1.5 rounded-full align-middle" style={{ background: RS_COLOR }} /> = 52W RS high)</span></span>
        </label>
      )}
      {rsZones && (
        <label className="flex cursor-pointer items-center gap-1 hover:text-foreground" title={`Green zones: periods when the stock was relatively strong vs ${rsZones.bench} — the RS line above its 50-day average while that average was rising (at least 10 sessions, beating ${rsZones.bench} by 2% or more). Daily charts; from the last year of data, so the first ~3 months can't start a zone.`}>
          <input type="checkbox" checked={rsZones.on} onChange={e => rsZones.onToggle(e.target.checked)} className="size-3 cursor-pointer" style={{ accentColor: "var(--signal-positive)" }} />
          <i className="block h-2.5 w-3.5 rounded-sm" style={{ background: ZONE_FILL, opacity: rsZones.on ? 0.35 : 0.12 }} />
          <span className={rsZones.on ? "" : "line-through opacity-60"}>RS strong</span>
        </label>
      )}
      {intraday && sw(VWAP, "VWAP", true)}
      {sw("var(--muted-foreground)", "Prev. close / period start", true)}
      <span className="flex items-center gap-1"><i className="block h-2.5 w-1.5 bg-positive/60" /><i className="block h-2.5 w-1.5 bg-failed/60" />Volume</span>
    </div>
  );
}
