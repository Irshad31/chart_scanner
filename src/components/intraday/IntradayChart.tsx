import { useMemo } from "react";
import { Bar, CartesianGrid, ComposedChart, Customized, Line, ReferenceArea, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Candles } from "@/components/base-scanner/BaseChart";
import { EMA_COLORS } from "@/lib/sector-charts/types";
import type { ExitEvent, IntradayChart as ChartData, Signal } from "@/lib/intraday/types";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const UP = "var(--signal-positive)", DOWN = "var(--signal-failed)", VWAP = "#2563eb", EMA9 = EMA_COLORS.e10, EMA21 = EMA_COLORS.e21, ZONE = "var(--signal-watch)", MUTED = "var(--muted-foreground)";
// Exit markers: profit slices green, protective exits red, the rest grey.
const EXIT_COLOR: Record<ExitEvent["kind"], string> = { BREAKEVEN: MUTED, SLICE1: UP, SLICE2: UP, TRAIL: UP, RUNNER: UP, CLOSE: MUTED, STOP: DOWN, BASE: DOWN };
const EXIT_LABEL: Record<ExitEvent["kind"], string> = { BREAKEVEN: "1R", SLICE1: "2R", SLICE2: "Exh.", TRAIL: "Trail", RUNNER: "Runner", CLOSE: "15:15", STOP: "Stop", BASE: "Base" };

type Row = ChartData["bars"][number] & { vwapA: number | null; vwapB: number | null };

/** 5-min chart for the Intraday page: candles, VWAP, EMA 9/21, and the selected signal's base, levels and exits. */
export function IntradayChart({ data, signal, level }: { data: ChartData; signal?: Signal | null; level?: number | null }) {
  const { rows, domain, volMax, sessionStart } = useMemo(() => {
    const rows: Row[] = data.bars.map((b, i) => ({ ...b, vwapA: b.session !== data.session && data.bars[i - 1]?.session === b.session ? b.vwap : null, vwapB: b.session === data.session ? b.vwap : null }));
    const prices = rows.flatMap(r => [r.high, r.low]);
    const extra = [signal?.stop, signal?.entry, signal?.base.high, level].filter((v): v is number => v != null);
    const lo = Math.min(...prices, ...extra), hi = Math.max(...prices, ...extra), pad = (hi - lo) * 0.06;
    return { rows, domain: [lo - pad, hi + pad] as [number, number], volMax: Math.max(1, ...rows.map(r => r.volume)), sessionStart: rows.find(r => r.session === data.session)?.date };
  }, [data, signal, level]);
  const first = rows[0]?.date ?? "";
  const zoneStart = signal ? (signal.base.startDate < first ? first : signal.base.startDate) : "";
  const line = (y: number | null | undefined, label: string, color: string, dash?: string) => y == null ? null : (
    <ReferenceLine yAxisId="price" y={y} stroke={color} strokeDasharray={dash} strokeWidth={1.2} label={{ value: `${label} ${money(y)}`, position: "insideTopLeft", fontSize: 10, fill: color }} />
  );
  return (
    <div className="h-[380px] w-full xl:h-[520px]">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="date" stroke={MUTED} tickFormatter={v => String(v).slice(11)} minTickGap={40} tick={{ fontSize: 10 }} />
          <YAxis yAxisId="price" stroke={MUTED} domain={domain} orientation="right" width={62} tick={{ fontSize: 10 }} tickFormatter={v => Number(v).toFixed(v > 1000 ? 0 : 1)} allowDataOverflow />
          <YAxis yAxisId="v" hide domain={[0, volMax * 4]} />
          <Tooltip content={({ active, payload }) => {
            const r = active && (payload?.[0]?.payload as Row | undefined);
            if (!r) return null;
            return (
              <div className="chart-tip">
                <b>{r.date} IST</b>
                <span>O {money(r.open)} · H {money(r.high)}</span>
                <span>L {money(r.low)} · C {money(r.close)}</span>
                <span>VWAP {r.vwap != null ? money(r.vwap) : "–"} · EMA 9 {money(r.ema9)}</span>
                <span>Vol {r.volume.toLocaleString("en-IN")}</span>
              </div>
            );
          }} />
          <Bar yAxisId="v" dataKey="volume" fill="var(--chart-volume)" opacity={0.35} isAnimationActive={false} />
          {sessionStart && <ReferenceLine yAxisId="price" x={sessionStart} stroke={MUTED} strokeDasharray="2 4" />}
          {signal && <ReferenceArea yAxisId="price" x1={zoneStart} x2={signal.base.endDate} y1={signal.base.low} y2={signal.base.high} fill={ZONE} fillOpacity={0.14} stroke={ZONE} strokeOpacity={0.8} ifOverflow="hidden" label={{ value: "Base", position: "insideBottomLeft", fontSize: 10, fill: ZONE }} />}
          <Customized component={Candles} />
          <Line yAxisId="price" dataKey="ema21" stroke={EMA21} strokeWidth={1.2} dot={false} isAnimationActive={false} />
          <Line yAxisId="price" dataKey="ema9" stroke={EMA9} strokeWidth={1.2} dot={false} isAnimationActive={false} />
          <Line yAxisId="price" dataKey="vwapA" stroke={VWAP} strokeWidth={1.4} strokeDasharray="5 3" dot={false} connectNulls={false} isAnimationActive={false} />
          <Line yAxisId="price" dataKey="vwapB" stroke={VWAP} strokeWidth={1.6} dot={false} connectNulls={false} isAnimationActive={false} />
          {signal ? <>{line(signal.base.high, "Base high", "var(--foreground)", "6 3")}{line(signal.stop, "Stop", DOWN)}</> : line(level, "Trigger", "var(--foreground)", "6 3")}
          {signal && <ReferenceDot yAxisId="price" x={signal.date} y={signal.entry} r={6} fill={UP} stroke="var(--background)" strokeWidth={2} />}
          {signal?.events.map((e, i) => (
            <ReferenceDot key={i} yAxisId="price" x={e.date} y={e.price} r={4} fill={EXIT_COLOR[e.kind]} stroke="var(--background)" strokeWidth={1.5}
              label={{ value: EXIT_LABEL[e.kind], position: "top", fontSize: 9, fill: EXIT_COLOR[e.kind] }} />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function IntradayLegend() {
  const line = (color: string, label: string, dashed = false) => <span className="flex items-center gap-1"><i className="block w-3.5" style={{ borderTop: `2px ${dashed ? "dashed" : "solid"} ${color}` }} />{label}</span>;
  const dot = (color: string, label: string) => <span className="flex items-center gap-1"><i className="block size-2 rounded-full" style={{ background: color }} />{label}</span>;
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
      {line(VWAP, "VWAP")}{line(EMA9, "EMA 9")}{line(EMA21, "EMA 21")}
      <span className="flex items-center gap-1"><i className="block h-2.5 w-3.5 rounded-sm border border-watch bg-watch/15" />Base</span>
      {dot(UP, "Entry / profit exit")}{dot(DOWN, "Stop / failed")}{dot(MUTED, "Breakeven / 15:15")}
    </div>
  );
}
