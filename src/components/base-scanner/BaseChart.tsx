import { useMemo } from "react";
import {
  Bar, CartesianGrid, ComposedChart, Customized, Line, ReferenceArea, ReferenceDot, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { barLabel, isSwing, zoneLabels, type ChartData, type Setup, type Timeframe } from "@/lib/base-scanner/types";
import { EMA_COLORS } from "@/lib/sector-charts/types";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
// Same palette as the Sector charts candles: theme colours for up/down, the shared EMA colours.
const UP = "var(--signal-positive)", DOWN = "var(--signal-failed)", VWAP = "#2563eb", EMA21 = EMA_COLORS.e21, EMA50 = EMA_COLORS.e50, ZONE = "var(--signal-watch)", POLE = "var(--muted-foreground)";
const PDH = "var(--signal-positive)", PDL = "var(--signal-failed)", PDC = "var(--muted-foreground)";

type Row = ChartData["bars"][number] & { vwapA: number | null; vwapB: number | null };
type AxisLike = { scale?: ((v: unknown) => number) & { bandwidth?: () => number }; yAxisId?: string };
type LayerProps = { data?: Row[]; xAxisMap?: Record<string, AxisLike>; yAxisMap?: Record<string, AxisLike>; offset?: { width: number } };

// OHLC candles drawn with the chart's own axis scales.
function Candles({ data = [], xAxisMap = {}, yAxisMap = {}, offset }: LayerProps) {
  const x = Object.values(xAxisMap)[0]?.scale, y = Object.values(yAxisMap).find(a => a.yAxisId === "price")?.scale;
  if (!x || !y || !offset) return null;
  const band = typeof x.bandwidth === "function" ? x.bandwidth() : offset.width / Math.max(1, data.length);
  const w = Math.max(1.5, Math.min(9, band * 0.65));
  return (
    <g>
      {data.map(c => {
        const left = x(c.date);
        if (left == null || Number.isNaN(left)) return null;
        const cx = left + band / 2, color = c.close >= c.open ? UP : DOWN;
        const top = Math.min(y(c.open), y(c.close)), h = Math.max(1, Math.abs(y(c.open) - y(c.close)));
        return (
          <g key={c.date}>
            <line x1={cx} x2={cx} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth={1} />
            <rect x={cx - w / 2} y={top} width={w} height={h} fill={color} />
          </g>
        );
      })}
    </g>
  );
}

export function BaseChart({ data, setups, selected, onSelect }: { data: ChartData; setups: Setup[]; selected?: Setup | null; onSelect?: (s: Setup) => void }) {
  // Swing charts span many sessions: no VWAP (it resets daily) and no session divider.
  const swing = isSwing(data.timeframe), longBars = data.timeframe === "1d" || data.timeframe === "1wk";
  const { rows, sessionStart, domain, volMax } = useMemo(() => {
    const sessions = swing ? [] : [...new Set(data.bars.map(b => b.session))];
    let rows: Row[] = data.bars.map(b => ({ ...b, vwapA: b.session === sessions[0] ? b.vwap : null, vwapB: b.session === sessions[1] ? b.vwap : null }));
    // Zoom to the selected base (90 bars before it, 70 after) so a short base on a
    // 1-min chart is not a sliver at the edge of a 375-bar session.
    if (selected && selected.symbol === data.symbol && rows.length > 180) {
      const from = rows.findIndex(r => r.date === (selected.pole ?? selected.zone).startDate), to = rows.findIndex(r => r.date === selected.zone.endDate);
      if (from >= 0 && to >= 0) rows = rows.slice(Math.max(0, from - 90), Math.min(rows.length, to + 71));
    }
    const today = swing ? [] : rows.filter(r => r.session === data.session);
    const L = longBars ? null : data.levels, prices = rows.flatMap(r => [r.high, r.low]);
    // Keep yesterday's levels in view only if they are reasonably close to today's prices.
    const near = [L?.pdh, L?.pdl, L?.pdc, selected?.target, selected?.stop, selected?.trigger].filter((v): v is number => v != null);
    const lo = Math.min(...prices), hi = Math.max(...prices), span = hi - lo;
    const extra = near.filter(v => v > lo - span * 0.5 && v < hi + span * 0.5);
    const min = Math.min(lo, ...extra), max = Math.max(hi, ...extra), pad = (max - min) * 0.06;
    return {
      rows, sessionStart: today[0]?.date,
      domain: [min - pad, max + pad] as [number, number], volMax: Math.max(1, ...rows.map(r => r.volume)),
    };
  }, [data, selected, swing, longBars]);
  // Previous-day levels mean little on daily and weekly bars.
  const L = longBars ? null : data.levels, shown = new Set(rows.map(r => r.date));
  const inSession = setups.filter(s => s.symbol === data.symbol && s.kind === "BREAKOUT" && (swing ? shown.has(`${s.session} ${s.time}`) : s.session === data.session));
  const level = (y: number | null | undefined, label: string, color: string) =>
    y == null || y < domain[0] || y > domain[1] ? null : (
      <ReferenceLine yAxisId="price" y={y} stroke={color} strokeDasharray="4 4" strokeWidth={1} strokeOpacity={0.7}
        label={{ value: `${label} ${money(y)}`, position: "insideBottomRight", fill: color, fontSize: 10 }} ifOverflow="hidden" />
    );
  const zone = selected && selected.symbol === data.symbol ? selected.zone : null;
  // A level base can start before the first bar shown: shade it from the chart's left edge.
  const zoneStart = zone ? (rows[0] && zone.startDate < rows[0].date ? rows[0].date : zone.startDate) : "";
  const pole = selected && selected.symbol === data.symbol ? selected.pole : null;

  return (
    <div className="h-[380px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="date" stroke="var(--muted-foreground)" tickFormatter={v => (longBars ? barLabel("1d", String(v)) : swing ? barLabel(data.timeframe, String(v)) : String(v).slice(11))} minTickGap={40} tick={{ fontSize: 10 }} />
          <YAxis yAxisId="price" stroke="var(--muted-foreground)" domain={domain} orientation="right" width={62} tick={{ fontSize: 10 }} tickFormatter={v => Number(v).toFixed(v > 1000 ? 0 : 1)} allowDataOverflow />
          <YAxis yAxisId="vol" hide domain={[0, volMax * 4]} />
          <Tooltip
            content={({ active, payload }) => {
              const r = active && payload?.[0]?.payload as Row | undefined;
              if (!r) return null;
              return (
                <div className="chart-tip">
                  <b>{longBars ? barLabel(data.timeframe, r.date) : `${r.date} IST`}</b>
                  <span>O {money(r.open)} · H {money(r.high)}</span>
                  <span>L {money(r.low)} · C {money(r.close)}</span>
                  <span>{swing ? `21 EMA ${money(r.ema21)} · 50 EMA ${money(r.ema50)}` : `VWAP ${money(r.vwap)} · 21 EMA ${money(r.ema21)}`}</span>
                  <span>Vol {r.volume.toLocaleString("en-IN")}</span>
                </div>
              );
            }}
          />
          <Bar yAxisId="vol" dataKey="volume" fill="var(--chart-volume)" opacity={0.35} isAnimationActive={false} />
          {sessionStart && <ReferenceLine yAxisId="price" x={sessionStart} stroke="var(--muted-foreground)" strokeDasharray="2 4" />}
          {pole && (
            <ReferenceArea yAxisId="price" x1={pole.startDate} x2={pole.endDate} y1={pole.low} y2={pole.high} fill={POLE} fillOpacity={0.08} stroke={POLE} strokeOpacity={0.5} strokeDasharray="3 3" ifOverflow="hidden"
              label={{ value: "Pole", position: "insideTopLeft", fontSize: 10, fill: POLE }} />
          )}
          {zone && selected && (
            <ReferenceArea yAxisId="price" x1={zoneStart} x2={zone.endDate} y1={zone.low} y2={zone.high} fill={ZONE} fillOpacity={0.14} stroke={ZONE} strokeOpacity={0.8} ifOverflow="hidden"
              label={{ value: zoneLabels[selected.pattern], position: "insideBottomLeft", fontSize: 10, fill: ZONE }} />
          )}
          {level(L?.pdh, "PDH", PDH)}
          {level(L?.pdl, "PDL", PDL)}
          {level(L?.pdc, "Prev close", PDC)}
          <Customized component={Candles} />
          <Line yAxisId="price" dataKey="ema50" stroke={EMA50} strokeWidth={1.2} dot={false} isAnimationActive={false} />
          <Line yAxisId="price" dataKey="ema21" stroke={EMA21} strokeWidth={1.4} dot={false} isAnimationActive={false} />
          <Line yAxisId="price" dataKey="vwapA" stroke={VWAP} strokeWidth={1.4} strokeDasharray="5 3" dot={false} connectNulls={false} isAnimationActive={false} />
          <Line yAxisId="price" dataKey="vwapB" stroke={VWAP} strokeWidth={1.6} dot={false} connectNulls={false} isAnimationActive={false} />
          {/* Selected trade plan, drawn across the chart. Labels sit on the side away from
              the entry line so entry and stop labels do not collide on tight stops. */}
          {selected && selected.symbol === data.symbol && (["entry", "stop", "target"] as const).map(k => {
            const long = selected.direction === "LONG", color = k === "stop" ? DOWN : k === "target" ? UP : "var(--foreground)";
            const above = k === "target" ? long : k === "stop" ? !long : long;
            const name = k === "entry" ? (selected.kind === "FORMING" ? "Trigger" : "Entry") : k === "stop" ? "Stop" : "Target 2R";
            return (
              <ReferenceLine key={k} yAxisId="price" y={selected[k]} stroke={color} strokeWidth={1.2} strokeOpacity={0.9} strokeDasharray={selected.kind === "FORMING" && k === "entry" ? "6 3" : undefined}
                label={{ value: `${name} ${money(selected[k])}`, position: above ? "insideTopLeft" : "insideBottomLeft", fontSize: 10, fill: color }} />
            );
          })}
          {inSession.map(s => (
            <ReferenceDot key={s.id} yAxisId="price" x={`${s.session} ${s.time}`} y={s.direction === "LONG" ? s.entry : s.entry}
              r={selected?.id === s.id ? 7 : 5} fill={s.direction === "LONG" ? UP : DOWN} stroke="var(--background)" strokeWidth={2}
              onClick={() => onSelect?.(s)} style={{ cursor: "pointer" }} />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ChartLegend({ timeframe }: { timeframe: Timeframe }) {
  // Same swatches as the Sector charts key.
  const line = (color: string, label: string, dashed = false) => (
    <span className="flex items-center gap-1"><i className="block w-3.5" style={{ borderTop: `2px ${dashed ? "dashed" : "solid"} ${color}` }} />{label}</span>
  );
  const dot = (color: string, label: string) => <span className="flex items-center gap-1"><i className="block size-2 rounded-full" style={{ background: color }} />{label}</span>;
  const swing = isSwing(timeframe), levels = timeframe !== "1d" && timeframe !== "1wk";
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
      {!swing && line(VWAP, "VWAP")}{line(EMA21, "EMA 21")}{line(EMA50, "EMA 50")}
      <span className="flex items-center gap-1"><i className="block h-2.5 w-3.5 rounded-sm border border-watch bg-watch/15" />Base / range / flag</span>
      <span className="flex items-center gap-1"><i className="block h-2.5 w-3.5 rounded-sm border border-dashed border-muted-foreground bg-muted-foreground/10" />Flag pole</span>
      {levels && <>{line(PDH, "Prev. day high", true)}{line(PDL, "Prev. day low", true)}</>}{dot(UP, "Long signal")}{dot(DOWN, "Short signal")}
    </div>
  );
}
