import { useMemo } from "react";
import { Bar, CartesianGrid, ComposedChart, Customized, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Candles } from "@/components/base-scanner/BaseChart";
import type { VcpChart as ChartData, VcpRow } from "@/lib/vcp/types";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const IST = 19800;
const istDate = (ts: number) => new Date((ts + IST) * 1000).toISOString().slice(0, 16).replace("T", " ");
// Same colours as the review charts in the spec: blue contractions, orange pivot, purple breakout.
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const dm = (d: string) => `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}`;
/** Axis and marker labels: time of day up to 10-min bars, day + time for 30-min and 1-hr, the date for daily. */
const stamp = (tf: number, d: string) => (tf === 375 ? dm(d) : tf >= 30 ? `${dm(d)} ${d.slice(11)}` : d.slice(11));
const LINE = "#2563eb", PIVOT = "#ea580c", BO = "#7c3aed", MUTED = "var(--muted-foreground)";

/** Review chart for one VCP candidate (spec Section 8): candles and volume, contraction lines, pivot line, breakout marker.
 *  Short patterns: contractions are rallies (labelled at their highs), the pivot is the breakdown level and the marker sits above the breakdown bar. */
export function VcpChart({ data, row }: { data: ChartData; row: VcpRow | null }) {
  const { rows, domain, volMax, sessionStart } = useMemo(() => {
    const rows = data.bars.map(b => ({ ...b }));
    const prices = rows.flatMap(r => [r.high, r.low]), extra = row ? [row.pivot, row.lastLow, row.baseHigh] : [];
    const lo = Math.min(...prices, ...extra), hi = Math.max(...prices, ...extra), pad = (hi - lo) * 0.06;
    return { rows, domain: [lo - pad, hi + pad] as [number, number], volMax: Math.max(1, ...rows.map(r => r.volume)), sessionStart: rows.find(r => r.date.startsWith(data.session))?.date };
  }, [data, row]);
  const shown = new Set(rows.map(r => r.date));
  const bo = row?.breakoutTs != null ? rows.find(r => r.ts === row.breakoutTs) : undefined;
  const short = row?.side === "short";
  return (
    <div className="h-[380px] w-full xl:h-[520px]">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="date" stroke={MUTED} tickFormatter={v => stamp(data.tf, String(v))} minTickGap={data.tf >= 30 ? 56 : 40} tick={{ fontSize: 10 }} />
          <YAxis yAxisId="price" stroke={MUTED} domain={domain} orientation="right" width={62} tick={{ fontSize: 10 }} tickFormatter={v => Number(v).toFixed(v > 1000 ? 0 : 2)} allowDataOverflow />
          <YAxis yAxisId="vol" hide domain={[0, volMax * 3]} />
          <Tooltip content={({ active, payload }) => {
            const r = active && (payload?.[0]?.payload as ChartData["bars"][number] | undefined);
            if (!r) return null;
            return <div className="chart-tip"><b>{data.tf === 375 ? r.date.slice(0, 10) : `${r.date} IST`}</b><span>O {money(r.open)} · H {money(r.high)}</span><span>L {money(r.low)} · C {money(r.close)}</span><span>Vol {r.volume.toLocaleString("en-IN")}</span></div>;
          }} />
          <Bar yAxisId="vol" dataKey="volume" fill="var(--chart-volume)" opacity={0.35} isAnimationActive={false} />
          {sessionStart && data.tf !== 375 && <ReferenceLine yAxisId="price" x={sessionStart} stroke={MUTED} strokeDasharray="2 4" />}
          <Customized component={Candles} />
          {row && <ReferenceLine yAxisId="price" y={row.pivot} stroke={PIVOT} strokeDasharray="5 4" strokeWidth={1.3} label={{ value: `${short ? "breakdown" : "pivot"} ${row.pivot}`, position: short ? "insideBottomRight" : "insideTopRight", fontSize: 10, fill: PIVOT }} />}
          {row?.contractions.map((c, k) => {
            const a = istDate(c.highTs), b = istDate(c.lowTs);
            if (!shown.has(a) || !shown.has(b)) return null;
            return [
              <ReferenceLine key={`l${k}`} yAxisId="price" segment={[{ x: a, y: c.high }, { x: b, y: c.low }]} stroke={LINE} strokeWidth={1.6} strokeDasharray={c.tentative ? "4 3" : undefined} ifOverflow="extendDomain" />,
              <ReferenceDot key={`h${k}`} yAxisId="price" x={a} y={c.high} r={2.5} fill={LINE} stroke="none" {...(short ? { label: { value: `C${k + 1} ${c.depthPct}%`, position: "top" as const, fontSize: 10, fill: LINE } } : {})} />,
              <ReferenceDot key={`d${k}`} yAxisId="price" x={b} y={c.low} r={2.5} fill={LINE} stroke="none" {...(short ? {} : { label: { value: `C${k + 1} ${c.depthPct}%`, position: "bottom" as const, fontSize: 10, fill: LINE } })} />,
            ];
          })}
          {bo && row && <ReferenceDot yAxisId="price" x={bo.date} y={short ? bo.high : bo.low} r={5} fill={BO} stroke="var(--background)" strokeWidth={1.5}
            label={{ value: `${short ? "BD" : "BO"} ${stamp(data.tf, bo.date)}${row.breakoutVolX != null ? ` (vol ${row.breakoutVolX}×)` : ""}`, position: short ? "top" : "bottom", fontSize: 10, fill: BO }} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function VcpLegend() {
  const line = (color: string, label: string, dashed = false) => <span className="flex items-center gap-1"><i className="block w-3.5" style={{ borderTop: `2px ${dashed ? "dashed" : "solid"} ${color}` }} />{label}</span>;
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
      {line(LINE, "Contraction (long: pullback, short: rally)")}{line(LINE, "Still forming", true)}{line(PIVOT, "Pivot / breakdown level", true)}
      <span className="flex items-center gap-1"><i className="block size-2 rounded-full" style={{ background: BO }} />Breakout / breakdown bar</span>
    </div>
  );
}
