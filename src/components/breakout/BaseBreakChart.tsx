import { useMemo } from "react";
import { Bar, CartesianGrid, ComposedChart, Customized, ReferenceArea, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Candles } from "@/components/base-scanner/BaseChart";
import type { BaseChart as ChartData, BaseRow } from "@/lib/breakout/types";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const IST = 19800;
const istDate = (iso: string) => new Date(Date.parse(iso) + IST * 1000).toISOString().slice(0, 16).replace("T", " ");
const BOX = "var(--signal-watch)", CEIL = "#ea580c", TRIG = "#7c3aed", UP = "var(--signal-positive)", DOWN = "var(--signal-failed)", MUTED = "var(--muted-foreground)";
const EVENT_COLOR: Record<string, string> = { CONFIRMED: UP, FAILED: DOWN, UNCONFIRMED: BOX, INVALID: MUTED };

/** Review chart for one base (spec Section 8): candles and volume, the base box, the ceiling line, the trigger marker and later state changes. */
export function BaseBreakChart({ data, row }: { data: ChartData; row: BaseRow | null }) {
  const { rows, domain, volMax, sessionStart } = useMemo(() => {
    const rows = data.bars.map(b => ({ ...b }));
    const prices = rows.flatMap(r => [r.high, r.low]), extra = row?.base.high != null && row.base.low != null ? [row.base.high, row.base.low] : [];
    const lo = Math.min(...prices, ...extra), hi = Math.max(...prices, ...extra), pad = (hi - lo) * 0.06;
    return { rows, domain: [lo - pad, hi + pad] as [number, number], volMax: Math.max(1, ...rows.map(r => r.volume)), sessionStart: rows.find(r => r.date.startsWith(data.session))?.date };
  }, [data, row]);
  const first = rows[0]?.date ?? "", shown = new Set(rows.map(r => r.date));
  const start = row ? istDate(row.base.startIso) : "", end = row ? istDate(row.base.endIso) : "";
  const boxStart = start < first ? first : start;
  const trigAt = row?.trigger ? istDate(row.trigger.iso) : null, trigBar = trigAt ? rows.find(r => r.date === trigAt) : undefined;
  const later = (row?.events ?? []).filter(e => EVENT_COLOR[e.state] && shown.has(istDate(e.iso)));
  return (
    <div className="h-[380px] w-full xl:h-[520px]">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="date" stroke={MUTED} tickFormatter={v => (data.preset === "swing_30m" ? String(v).slice(5, 16) : String(v).slice(11))} minTickGap={40} tick={{ fontSize: 10 }} />
          <YAxis yAxisId="price" stroke={MUTED} domain={domain} orientation="right" width={62} tick={{ fontSize: 10 }} tickFormatter={v => Number(v).toFixed(v > 1000 ? 0 : 2)} allowDataOverflow />
          <YAxis yAxisId="vol" hide domain={[0, volMax * 3]} />
          <Tooltip content={({ active, payload }) => {
            const r = active && (payload?.[0]?.payload as ChartData["bars"][number] | undefined);
            if (!r) return null;
            return <div className="chart-tip"><b>{r.date} IST</b><span>O {money(r.open)} · H {money(r.high)}</span><span>L {money(r.low)} · C {money(r.close)}</span><span>Vol {r.volume.toLocaleString("en-IN")}</span></div>;
          }} />
          <Bar yAxisId="vol" dataKey="volume" fill="var(--chart-volume)" opacity={0.35} isAnimationActive={false} />
          {sessionStart && <ReferenceLine yAxisId="price" x={sessionStart} stroke={MUTED} strokeDasharray="2 4" />}
          {row && row.base.low != null && row.base.high != null && shown.has(end) && (
            <ReferenceArea yAxisId="price" x1={boxStart} x2={end} y1={row.base.low} y2={row.base.high} fill={BOX} fillOpacity={0.14} stroke={BOX} strokeOpacity={0.8} ifOverflow="hidden" label={{ value: "Base", position: "insideBottomLeft", fontSize: 10, fill: BOX }} />
          )}
          <Customized component={Candles} />
          {row?.base.high != null && <ReferenceLine yAxisId="price" y={row.base.high} stroke={CEIL} strokeDasharray="5 4" strokeWidth={1.3} label={{ value: `ceiling ${row.base.high}`, position: "insideTopRight", fontSize: 10, fill: CEIL }} />}
          {trigBar && row?.trigger && <ReferenceDot yAxisId="price" x={trigBar.date} y={trigBar.low} r={5} fill={TRIG} stroke="var(--background)" strokeWidth={1.5}
            label={{ value: `${row.trigger.kind === "gap" ? "Gap" : row.trigger.kind === "uc_locked" ? "UC" : "Trigger"} ${trigBar.date.slice(11)} (RVOL ${row.trigger.rvol})`, position: "bottom", fontSize: 10, fill: TRIG }} />}
          {later.map((e, i) => { const bar = rows.find(r => r.date === istDate(e.iso)); return bar ? <ReferenceDot key={i} yAxisId="price" x={bar.date} y={bar.high} r={4} fill={EVENT_COLOR[e.state]} stroke="var(--background)" strokeWidth={1.5} label={{ value: e.state === "UNCONFIRMED" ? "Unconf." : e.state[0] + e.state.slice(1).toLowerCase(), position: "top", fontSize: 9, fill: EVENT_COLOR[e.state] }} /> : null; })}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BaseBreakLegend() {
  const line = (color: string, label: string, dashed = false) => <span className="flex items-center gap-1"><i className="block w-3.5" style={{ borderTop: `2px ${dashed ? "dashed" : "solid"} ${color}` }} />{label}</span>;
  const dot = (color: string, label: string) => <span className="flex items-center gap-1"><i className="block size-2 rounded-full" style={{ background: color }} />{label}</span>;
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
      <span className="flex items-center gap-1"><i className="block h-2.5 w-3.5 rounded-sm border border-watch bg-watch/15" />Base</span>
      {line(CEIL, "Ceiling (base high)", true)}{dot(TRIG, "Trigger bar")}{dot(UP, "Confirmed")}{dot(DOWN, "Failed")}{dot(MUTED, "Invalid")}
    </div>
  );
}
