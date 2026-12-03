import { money } from "@/lib/base-scanner/display";
import { EMA_COLORS } from "@/lib/sector-charts/types";
import type { Mode, OrbBar, OrbSetup, QuietBar, TargetR } from "@/lib/opening-range/types";

// One session of candles with the trade plan: 5-min with the opening range and
// VWAP, or 1-min with the quiet base and the 21 and 50 EMA.
const UP = "var(--signal-positive)", DOWN = "var(--signal-failed)", ZONE = "var(--signal-watch)", VWAP = "#2563eb", INK = "var(--foreground)", MUTED = "var(--muted-foreground)";
const W = 860, H = 360, RIGHT = 64, TOP = 10, BOTTOM = 22;
const minute = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) - 555; // since 9:15

export function OrbChart({ bars, setup, target }: { bars: Array<OrbBar | QuietBar>; setup: OrbSetup; target: TargetR }) {
  const long = setup.side === "LONG", goal = setup.entry + (long ? 1 : -1) * target * setup.risk;
  const base = setup.range === "BASE", barMin = base ? 1 : 5;
  const before = bars.filter(b => b.date.slice(0, 10) < setup.session).length; // yesterday's last candles (1-min chart)
  const order = new Map(bars.map((b, i) => [b.date, i])), today = (hhmm: string) => before + minute(hhmm) / barMin;
  const slot = (date: string) => (date.startsWith(setup.session) ? today(date.slice(11)) : order.get(date) ?? 0);
  const emas = bars.flatMap(b => ("ema21" in b ? [b] : []));
  const prices = [...bars.flatMap(b => ("ema21" in b ? [b.high, b.low, b.ema21, b.ema50] : [b.high, b.low])), setup.entry, setup.stop, goal, ...(base ? [setup.prevClose] : [])];
  const lo = Math.min(...prices), hi = Math.max(...prices), pad = (hi - lo) * 0.05 || 1;
  const step = (W - RIGHT) / (before + 375 / barMin), x = (i: number) => i * step, mid = (i: number) => x(i) + step / 2;
  const y = (p: number) => TOP + ((hi + pad - p) / (hi - lo + 2 * pad)) * (H - TOP - BOTTOM);
  const zoneX = x(today(setup.from)), zoneW = x(today(setup.to) + 1) - zoneX;
  const at = bars.find(b => b.date === `${setup.session} ${setup.time}`), waiting = setup.kind === "WAITING";
  const plan = [
    { name: waiting ? "Trigger" : "Entry", p: setup.entry, color: INK, up: long },
    { name: "Stop", p: setup.stop, color: DOWN, up: !long },
    { name: `Target ${target}R`, p: goal, color: UP, up: long },
  ];
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img"
      aria-label={`${setup.symbol} ${barMin}-minute candles on ${setup.session}, ${setup.range === "BASE" ? "quiet base" : `${setup.range}-minute opening range`} ${money(setup.low)} to ${money(setup.high)}`}>
      {ticks.map(p => (
        <g key={p}><line x1={0} x2={W - RIGHT} y1={y(p)} y2={y(p)} stroke="var(--chart-grid)" /><text x={W - RIGHT + 6} y={y(p) + 3} fontSize={10} fill={MUTED}>{p.toFixed(hi > 1000 ? 0 : 1)}</text></g>
      ))}
      {[45, 105, 165, 225, 285, 345].map((m, k) => <text key={m} x={x(before + m / barMin)} y={H - 6} fontSize={10} textAnchor="middle" fill={MUTED}>{10 + k}:00</text>)}
      {before > 0 && <><rect x={0} width={x(before)} y={TOP} height={H - TOP - BOTTOM} fill={MUTED} fillOpacity={0.07} /><line x1={x(before)} x2={x(before)} y1={TOP} y2={H - BOTTOM} stroke={MUTED} strokeDasharray="2 4" /><text x={4} y={H - 6} fontSize={10} fill={MUTED}>Yesterday</text></>}
      {base && <><line x1={0} x2={W - RIGHT} y1={y(setup.prevClose)} y2={y(setup.prevClose)} stroke={MUTED} strokeDasharray="4 4" /><text x={W - RIGHT - 130} y={y(setup.prevClose) - 4} fontSize={10.5} textAnchor="end" fill={MUTED}>Yesterday&apos;s close {money(setup.prevClose)}</text></>}
      <rect x={zoneX} width={W - RIGHT - zoneX} y={y(setup.high)} height={Math.max(1, y(setup.low) - y(setup.high))} fill={ZONE} fillOpacity={0.06} />
      <rect x={zoneX} width={zoneW} y={y(setup.high)} height={Math.max(1, y(setup.low) - y(setup.high))} fill={ZONE} fillOpacity={0.16} stroke={ZONE} strokeOpacity={0.8} />
      {bars.map(b => {
        const i = slot(b.date), color = b.close >= b.open ? UP : DOWN, w = step * 0.64;
        return (
          <g key={b.date}>
            <title>{`${b.date.slice(11)} · O ${b.open} H ${b.high} L ${b.low} C ${b.close} · ${"ema21" in b ? `21 EMA ${b.ema21} · 50 EMA ${b.ema50}` : `VWAP ${b.vwap}`}`}</title>
            <line x1={mid(i)} x2={mid(i)} y1={y(b.high)} y2={y(b.low)} stroke={color} />
            <rect x={mid(i) - w / 2} width={w} y={y(Math.max(b.open, b.close))} height={Math.max(1, Math.abs(y(b.open) - y(b.close)))} fill={color} />
          </g>
        );
      })}
      {(emas.length ? ([[EMA_COLORS.e21, emas.map(b => b.ema21)], [EMA_COLORS.e50, emas.map(b => b.ema50)]] as const) : ([[VWAP, bars.flatMap(b => ("vwap" in b ? [b.vwap] : []))]] as const)).map(([color, v]) => (
        <polyline key={color} points={v.map((p, i) => `${mid(slot(bars[i]!.date))},${y(p)}`).join(" ")} fill="none" stroke={color} strokeWidth={1.4} />
      ))}
      {plan.map(l => (
        <g key={l.name}>
          <line x1={0} x2={W - RIGHT} y1={y(l.p)} y2={y(l.p)} stroke={l.color} strokeWidth={1.2} strokeDasharray={waiting && l.name === "Trigger" ? "6 3" : undefined} />
          <text x={W - RIGHT - 4} y={y(l.p) + (l.up ? -4 : 12)} fontSize={10.5} textAnchor="end" fill={l.color}>{l.name} {money(Number(l.p.toFixed(2)))}</text>
        </g>
      ))}
      {!waiting && at && <circle cx={mid(slot(at.date))} cy={y(setup.entry)} r={5} fill={long ? UP : DOWN} stroke="var(--background)" strokeWidth={2} />}
    </svg>
  );
}

export function OrbLegend({ range }: { range: Mode }) {
  const line = (color: string, label: string) => <span className="flex items-center gap-1"><i className="block w-3.5" style={{ borderTop: `2px solid ${color}` }} />{label}</span>;
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
      <span className="flex items-center gap-1"><i className="block h-2.5 w-3.5 rounded-sm border border-watch bg-watch/15" />{range === "BASE" ? "Quiet base" : `First ${range} min`}</span>
      {range === "BASE" ? <>{line(EMA_COLORS.e21, "EMA 21")}{line(EMA_COLORS.e50, "EMA 50")}</> : line(VWAP, "VWAP")}
      <span className="flex items-center gap-1"><i className="block size-2 rounded-full bg-positive" />Long entry</span>
      <span className="flex items-center gap-1"><i className="block size-2 rounded-full bg-failed" />Short entry</span>
    </div>
  );
}
