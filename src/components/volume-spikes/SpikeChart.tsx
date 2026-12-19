import { useMemo } from "react";
import { Bar, CartesianGrid, Cell, ComposedChart, Customized, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Candles } from "@/components/base-scanner/BaseChart";
import type { SpikeChart as SpikeChartData } from "@/lib/volume-spikes/spikes.functions";
import { spikeTime } from "@/lib/volume-spikes/detect";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const vol = (n: number) => new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const SPIKE = "var(--signal-watch)", AVG = "#2563eb";

type Row = SpikeChartData["bars"][number];

/** Candles on top; volume bars below with the 20-candle average line, the spike bar highlighted. */
export function SpikeChart({ data }: { data: SpikeChartData }) {
  const daily = data.timeframe === "1d";
  const { domain, volMax } = useMemo(() => {
    const prices = data.bars.flatMap(b => [b.high, b.low]);
    const lo = Math.min(...prices), hi = Math.max(...prices), pad = (hi - lo) * 0.06;
    // Price takes the top ~70%: its axis starts below the lowest low by 0.45 of the range.
    return { domain: [lo - (hi - lo) * 0.45 - pad, hi + pad] as [number, number], volMax: Math.max(1, ...data.bars.map(b => b.volume)) };
  }, [data]);
  if (!data.bars.length) return <p className="p-4 text-xs text-muted-foreground">No candles for {data.symbol}.</p>;

  return (
    <div className="h-[360px] w-full xl:h-[460px]">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data.bars} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="date" stroke="var(--muted-foreground)" tickFormatter={v => spikeTime(String(v), daily)} minTickGap={50} tick={{ fontSize: 10 }} />
          <YAxis yAxisId="price" stroke="var(--muted-foreground)" domain={domain} orientation="right" width={62} tick={{ fontSize: 10 }} tickFormatter={v => Number(v).toFixed(v > 1000 ? 0 : 1)} allowDataOverflow />
          <YAxis yAxisId="vol" hide domain={[0, volMax * 3.3]} />
          <Tooltip
            content={({ active, payload }) => {
              const r = active && (payload?.[0]?.payload as Row | undefined);
              if (!r) return null;
              return (
                <div className="chart-tip">
                  <b>{spikeTime(r.date, daily)}{daily ? "" : " IST"}</b>
                  <span>O {money(r.open)} · H {money(r.high)}</span>
                  <span>L {money(r.low)} · C {money(r.close)}</span>
                  <span>Vol {vol(r.volume)}{r.avg ? ` · ${(r.volume / r.avg).toFixed(1)}× avg ${vol(r.avg)}` : ""}</span>
                </div>
              );
            }}
          />
          <Bar yAxisId="vol" dataKey="volume" isAnimationActive={false}>
            {data.bars.map(b => <Cell key={b.date} fill={b.date === data.spikeDate ? SPIKE : "var(--chart-volume)"} fillOpacity={b.date === data.spikeDate ? 0.95 : 0.35} />)}
          </Bar>
          <Line yAxisId="vol" dataKey="avg" stroke={AVG} strokeWidth={1.2} strokeDasharray="4 3" dot={false} connectNulls={false} isAnimationActive={false} />
          <Customized component={Candles} />
        </ComposedChart>
      </ResponsiveContainer>
      <div className="flex gap-4 px-1 pt-1 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1"><i className="inline-block h-2 w-3 rounded-sm" style={{ background: SPIKE }} />Spike candle</span>
        <span className="flex items-center gap-1"><i className="inline-block h-0 w-4 border-t border-dashed" style={{ borderColor: AVG }} />20-candle average volume</span>
      </div>
    </div>
  );
}
