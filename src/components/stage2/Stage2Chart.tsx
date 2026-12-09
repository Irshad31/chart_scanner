import { useMemo } from "react";
import { Bar, CartesianGrid, ComposedChart, Customized, Line, ReferenceArea, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Candles } from "@/components/base-scanner/BaseChart";
import { STAGE_NAMES, type Stage, type Stage2Chart as ChartData, type Stage2Row } from "@/lib/stage2/types";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const IST = 19800;
/** Axis and marker label: the time on intraday bars ("2026-12-04 10:31" -> "10:31"), the date on daily ones ("2026-12-04" -> "12-04"). */
const lbl = (d: string) => (d.length > 10 ? d.slice(11) : d.slice(5));
const istDate = (ts: number) => new Date((ts + IST) * 1000).toISOString().slice(0, 16).replace("T", " ");
const MUTED = "var(--muted-foreground)", UP_MA = "#16a34a", DOWN_MA = "#dc2626", BASE = "#ea580c", TURN = "#2563eb", BO = "#7c3aed", FAIL = "#dc2626";
/** Background band per stage: 1 basing (grey), 2 advancing (green), 3 topping (amber), 4 declining (red). */
export const STAGE_FILL: Record<Stage, string> = { 0: "transparent", 1: "#94a3b8", 2: "#22c55e", 3: "#f59e0b", 4: "#ef4444" };

/** Review chart for one Stage 2 event (spec Section 8): candles and volume, the MA coloured by slope, the stage as a
 *  background band, base high/low lines from the base start to the turn, markers on the turn, breakout and failure. */
export function Stage2Chart({ data, row }: { data: ChartData; row: Stage2Row | null }) {
  const { rows, domain, volMax, bands, sessionStart } = useMemo(() => {
    // Two MA series so the line can change colour: each keeps the bar on either side of a slope change, so they join up.
    const rows = data.bars.map((b, i, a) => {
      const prev = a[i - 1], up = b.rising === true || prev?.rising === true, down = b.rising === false || prev?.rising === false;
      return { ...b, maUp: up ? b.ma : null, maDown: down ? b.ma : null };
    });
    const prices = rows.flatMap(r => [r.high, r.low]), extra = row ? [row.baseHigh, row.baseLow] : [];
    const lo = Math.min(...prices, ...extra), hi = Math.max(...prices, ...extra), pad = (hi - lo) * 0.06;
    const bands: Array<{ stage: Stage; from: string; to: string }> = [];
    for (const r of rows) { const last = bands.at(-1); if (last && last.stage === r.stage) last.to = r.date; else bands.push({ stage: r.stage, from: r.date, to: r.date }); }
    return { rows, domain: [lo - pad, hi + pad] as [number, number], volMax: Math.max(1, ...rows.map(r => r.volume)), bands, sessionStart: data.tf === 375 ? undefined : rows.find(r => r.date.startsWith(data.session))?.date };
  }, [data, row]);
  const at = (ts: number | null | undefined) => (ts == null ? undefined : rows.find(r => r.ts === ts));
  const first = rows[0];
  // The base may start before the first bar shown (it can reach back ~2 sessions): draw it from the chart's left edge then.
  const baseFrom = row && first ? (row.baseStartTs < first.ts ? first : at(row.baseStartTs)) : undefined, baseTo = row ? at(row.baseEndTs) : undefined;
  const turn = at(row?.turnTs), bo = at(row?.breakoutTs), fail = at(row?.failedTs), pb = row?.breakoutTs == null ? at(row?.priceBreakTs) : undefined;
  return (
    <div className="h-[380px] w-full xl:h-[520px]">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          {bands.map((b, k) => b.stage ? <ReferenceArea key={k} yAxisId="price" x1={b.from} x2={b.to} fill={STAGE_FILL[b.stage]} fillOpacity={0.09} stroke="none" ifOverflow="visible" /> : null)}
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="date" stroke={MUTED} tickFormatter={v => lbl(String(v))} minTickGap={40} tick={{ fontSize: 10 }} />
          <YAxis yAxisId="price" stroke={MUTED} domain={domain} orientation="right" width={62} tick={{ fontSize: 10 }} tickFormatter={v => Number(v).toFixed(v > 1000 ? 0 : 2)} allowDataOverflow />
          <YAxis yAxisId="vol" hide domain={[0, volMax * 3]} />
          <Tooltip content={({ active, payload }) => {
            const r = active && (payload?.[0]?.payload as ChartData["bars"][number] | undefined);
            if (!r) return null;
            return (
              <div className="chart-tip"><b>{r.date}{r.date.length > 10 ? " IST" : ""}</b><span>O {money(r.open)} · H {money(r.high)}</span><span>L {money(r.low)} · C {money(r.close)}</span>
                <span>Vol {r.volume.toLocaleString("en-IN")}</span>{r.ma != null && <span>MA {money(r.ma)} {r.rising ? "rising" : "falling"}</span>}<span>{STAGE_NAMES[r.stage]}</span></div>
            );
          }} />
          <Bar yAxisId="vol" dataKey="volume" fill="var(--chart-volume)" opacity={0.35} isAnimationActive={false} />
          {sessionStart && <ReferenceLine yAxisId="price" x={sessionStart} stroke={MUTED} strokeDasharray="2 4" />}
          <Customized component={Candles} />
          <Line yAxisId="price" dataKey="maUp" stroke={UP_MA} strokeWidth={1.6} dot={false} isAnimationActive={false} connectNulls={false} />
          <Line yAxisId="price" dataKey="maDown" stroke={DOWN_MA} strokeWidth={1.6} dot={false} isAnimationActive={false} connectNulls={false} />
          {row && baseFrom && baseTo && [
            <ReferenceLine key="bh" yAxisId="price" segment={[{ x: baseFrom.date, y: row.baseHigh }, { x: baseTo.date, y: row.baseHigh }]} stroke={BASE} strokeWidth={1.4} strokeDasharray="5 3" label={{ value: `base high ${row.baseHigh}`, position: "insideTopLeft", fontSize: 10, fill: BASE }} />,
            <ReferenceLine key="bl" yAxisId="price" segment={[{ x: baseFrom.date, y: row.baseLow }, { x: baseTo.date, y: row.baseLow }]} stroke={BASE} strokeWidth={1.4} strokeDasharray="5 3" label={{ value: `base low ${row.baseLow}`, position: "insideBottomLeft", fontSize: 10, fill: BASE }} />,
          ]}
          {turn && <ReferenceDot yAxisId="price" x={turn.date} y={turn.close} r={4.5} fill={TURN} stroke="var(--background)" strokeWidth={1.5} label={{ value: `turn ${lbl(turn.date)}`, position: "bottom", fontSize: 10, fill: TURN }} />}
          {pb && <ReferenceDot yAxisId="price" x={pb.date} y={pb.close} r={4} fill="var(--background)" stroke={BO} strokeWidth={1.5} label={{ value: `price break ${lbl(pb.date)} (no volume)`, position: "top", fontSize: 10, fill: BO }} />}
          {bo && row && <ReferenceDot yAxisId="price" x={bo.date} y={bo.low} r={5} fill={BO} stroke="var(--background)" strokeWidth={1.5} label={{ value: `BO ${lbl(bo.date)}${row.breakoutVolX != null ? ` (vol ${row.breakoutVolX}×)` : ""}`, position: "bottom", fontSize: 10, fill: BO }} />}
          {fail && <ReferenceDot yAxisId="price" x={fail.date} y={fail.high} r={5} fill={FAIL} stroke="var(--background)" strokeWidth={1.5} label={{ value: `failed ${lbl(fail.date)} (Stage 4)`, position: "top", fontSize: 10, fill: FAIL }} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Stage2Legend({ tf }: { tf: number }) {
  const line = (color: string, label: string, dashed = false) => <span className="flex items-center gap-1"><i className="block w-3.5" style={{ borderTop: `2px ${dashed ? "dashed" : "solid"} ${color}` }} />{label}</span>;
  const dot = (color: string, label: string) => <span className="flex items-center gap-1"><i className="block size-2 rounded-full" style={{ background: color }} />{label}</span>;
  const band = (s: Stage, label: string) => <span className="flex items-center gap-1"><i className="block h-2.5 w-3.5 rounded-sm" style={{ background: STAGE_FILL[s], opacity: 0.35 }} />{label}</span>;
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
      {line(UP_MA, tf === 375 ? "150-day MA rising" : "150-min MA rising")}{line(DOWN_MA, "falling")}{line(BASE, "Base high / low", true)}
      {dot(TURN, "Turn")}{dot(BO, "Breakout")}{dot(FAIL, "Failed")}
      <span className="mx-1 h-3 border-l border-border" />{band(1, "Stage 1")}{band(2, "Stage 2")}{band(3, "Stage 3")}{band(4, "Stage 4")}
    </div>
  );
}

export { istDate };
