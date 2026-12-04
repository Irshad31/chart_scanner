import { useEffect, useMemo, useRef, useState } from "react";
import { STAGE_COLOR, dayOf, pct, short, since, span, stageTone } from "@/components/sector-charts/stage-display";
import type { SectorStages } from "@/lib/sector-charts/sector.functions";
import type { Stage, StageRun } from "@/lib/sector-charts/stages";
import { cn } from "@/lib/utils";

// The pieces of a sector's stage history, shared by Sector overview (one row per sector)
// and Sector charts (the open sector).

export const STAGE_PERIODS = ["1M", "3M", "6M"] as const;
export type StagePeriod = (typeof STAGE_PERIODS)[number];
const SESSIONS: Record<StagePeriod, number> = { "1M": 21, "3M": 63, "6M": 126 };

const tint = (s: Stage) => ({ background: `color-mix(in srgb, ${STAGE_COLOR[s]} 20%, var(--card))`, boxShadow: `inset 3px 0 0 ${STAGE_COLOR[s]}` });
const days = (r: StageRun) => `${r.days}${r.cut ? "+" : ""} trading ${r.days === 1 ? "day" : "days"}`;

/** Width of an element in pixels, kept up to date. */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** The dates a period shows, the number of the first one in the whole history, and which to label in `width` pixels. */
export function useStageDates(all: string[], period: StagePeriod, width: number) {
  const dates = useMemo(() => all.slice(-SESSIONS[period]), [all, period]);
  // a date at each month's start, 10th and 20th (every week on 1M), where there is room
  const ticks = useMemo(() => {
    const out: number[] = [], part = (d: string) => (period === "1M" ? Math.floor((Date.parse(d) / 864e5 + 3) / 7) : `${d.slice(0, 7)}${Math.min(2, Math.floor(dayOf(d) / 10))}`);
    dates.forEach((d, i) => {
      const x = (i / dates.length) * width, prev = out.length ? (out.at(-1)! / dates.length) * width : -Infinity;
      if ((i === 0 || part(d) !== part(dates[i - 1]!)) && x - prev >= 50 && x <= width - 42) out.push(i);
    });
    return out;
  }, [dates, width, period]);
  return { dates, ticks, start: all.length - dates.length };
}

export const StageTicks = ({ dates, ticks }: { dates: string[]; ticks: number[] }) =>
  <>{ticks.map(i => <span key={i} className="absolute top-1.5 whitespace-nowrap text-[11px]" style={{ left: `${(i / dates.length) * 100}%` }}>{short(dates[i]!)}</span>)}</>;

export const stageLine = (row: SectorStages) => (row.line ? row.line.split(",").map(Number) : []);

export type Tip = { run: StageRun; last: boolean; x: number; y: number };

/** The price line over the coloured stages. Fills its parent, which must be `relative` and 62px high. */
export function StageTrack({ row, line, dates, ticks, start, width, onTip }: {
  row: SectorStages; line: number[]; dates: string[]; ticks: number[]; start: number; width: number; onTip: (t: Tip | null) => void;
}) {
  const now = row.runs.at(-1), n = dates.length, at = new Map(dates.map((d, i) => [d, i]));
  // the price line in this row's own scale, in a 1000 × 100 box stretched over the row
  const d = useMemo(() => {
    const v = dates.flatMap((_, i) => { const p = line[start + i - row.from]; return p == null ? [] : [[i, p] as const]; });
    const lo = Math.min(...v.map(p => p[1])), hi = Math.max(...v.map(p => p[1]));
    return v.map(([i, p], k) => `${k ? "L" : "M"}${(((i + 0.5) / dates.length) * 1000).toFixed(1)} ${(100 - ((p - lo) / (hi - lo || 1)) * 100).toFixed(1)}`).join("");
  }, [line, dates, start, row.from]);
  return (
    <>
      {ticks.map(i => <i key={i} className="absolute inset-y-0 w-px bg-border/70" style={{ left: `${(i / n) * 100}%` }} />)}
      {row.runs.filter(r => r.to >= dates[0]!).map(r => {
        const a = at.get(r.from) ?? 0, b = at.get(r.to)!, w = ((b - a + 1) / n) * width - 14, when = r === now && r.cut ? `since ${since(r)}` : span(r);
        const move = pct(r.chg), label = [`${r.stage} ${when}  ${move}`, `${when}  ${move}`, when, move].find(t => t.length * 6.1 <= w) ?? "";
        return (
          <div key={r.from} className="absolute inset-y-1 overflow-hidden whitespace-pre rounded pl-2 text-[11px] leading-[18px]" style={{ left: `calc(${(a / n) * 100}% + 1px)`, width: `calc(${((b - a + 1) / n) * 100}% - 2px)`, ...tint(r.stage) }}
            onPointerEnter={e => { const box = e.currentTarget.getBoundingClientRect(); onTip({ run: r, last: r === now, x: Math.max(box.left, e.clientX - 20), y: box.top }); }} onPointerLeave={() => onTip(null)}>{label}</div>
        );
      })}
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 top-[25px] h-[29px] w-full overflow-visible" aria-hidden><path d={d} fill="none" stroke="var(--foreground)" strokeWidth={1.6} strokeLinejoin="round" vectorEffect="non-scaling-stroke" /></svg>
    </>
  );
}

/** Every stage of a sector in words, newest first. */
export function StageList({ row }: { row: SectorStages }) {
  const now = row.runs.at(-1);
  return (
    <ol className="flex flex-wrap gap-1.5" aria-label={`Stages of ${row.sector}, newest first`}>
      {[...row.runs].reverse().map(r => (
        <li key={r.from} className="rounded py-1 pl-2.5 pr-2" style={tint(r.stage)}>
          <b className="font-semibold">{r.stage}</b> {r === now ? `since ${since(r)}` : span(r)}
          <span className="block text-[11px] text-muted-foreground">{days(r)} · <b className={cn("font-mono", stageTone(r.chg))}>{pct(r.chg)}</b></span>
        </li>
      ))}
    </ol>
  );
}

/** Details of the stage under the pointer. */
export function StageTip({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  return (
    <div className="pointer-events-none fixed z-50 w-56 space-y-0.5 rounded-md border border-border bg-popover px-2.5 py-2 text-[11px] text-popover-foreground shadow-md"
      style={{ left: Math.max(8, Math.min(tip.x, window.innerWidth - 232)), top: tip.y > 90 ? tip.y - 6 : tip.y + 64, transform: tip.y > 90 ? "translateY(-100%)" : undefined }}>
      <b className="flex items-center gap-1.5 font-semibold"><i className="size-2.5 rounded-sm" style={{ background: STAGE_COLOR[tip.run.stage] }} />{tip.run.stage}</b>
      <span className="block">{tip.last ? `Since ${since(tip.run)}` : span(tip.run)} · {days(tip.run)}</span>
      <span className="block">Sector moved <b className={cn("font-mono", stageTone(tip.run.chg))}>{pct(tip.run.chg)}</b></span>
    </div>
  );
}
