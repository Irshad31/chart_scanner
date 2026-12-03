import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import { StageChart } from "@/components/sector-charts/StageChart";
import { STAGE_COLOR, dayOf, pct, short, since, span, stageTone } from "@/components/sector-charts/stage-display";
import { Field, Segmented, selectClass } from "@/components/controls";
import { Button } from "@/components/ui/button";
import type { SectorStages, StrengthResult } from "@/lib/sector-charts/sector.functions";
import { FAST, HOLD, SLOW, STAGES, type Stage, type StageRun } from "@/lib/sector-charts/stages";
import { cn } from "@/lib/utils";

// "Stage history" of Sector overview: one row per sector, its price line over
// its stages, each with its dates and the sector's own % change. A click opens a large chart.
// A click on a sector lists all its stages.

export const STAGE_PERIODS = ["1M", "3M", "6M"] as const;
export type StagePeriod = (typeof STAGE_PERIODS)[number];
const SESSIONS: Record<StagePeriod, number> = { "1M": 21, "3M": 63, "6M": 126 };
export const STAGE_SORTS = ["new", "old", "az"] as const;
export type StageSort = (typeof STAGE_SORTS)[number];
const SORT_LABEL: Record<StageSort, string> = { new: "Newest change first", old: "Longest in its stage first", az: "Sector A–Z" };

const tint = (s: Stage) => ({ background: `color-mix(in srgb, ${STAGE_COLOR[s]} 20%, var(--card))`, boxShadow: `inset 3px 0 0 ${STAGE_COLOR[s]}` });

const NAME = "sticky left-0 z-[5] w-[150px] shrink-0 bg-card px-3 sm:w-[270px]", NOW = "hidden w-[150px] shrink-0 sm:block", MIN = "min-w-[680px] sm:min-w-[960px]";

type Tip = { run: StageRun; last: boolean; x: number; y: number };

export function StageTimeline({ data, sectors, hideSmall, query, period, onPeriod, sort, onSort, onOpen }: {
  data: StrengthResult; sectors: Array<{ sector: string; stocks: unknown[] }>; hideSmall: boolean; query: string;
  period: StagePeriod; onPeriod: (p: StagePeriod) => void; sort: StageSort; onSort: (s: StageSort) => void; onOpen: (sector: string) => void;
}) {
  const [only, setOnly] = useState<Stage | null>(null), [open, setOpen] = useState<string | null>(null), [tip, setTip] = useState<Tip | null>(null);
  const toggle = useCallback((sector: string) => setOpen(o => (o === sector ? null : sector)), []);

  // every sector of the stock list, also those without enough prices for a stage
  const rows = useMemo(() => {
    const by = new Map(data.stages.map(s => [s.sector, s])), q = query.trim().toLowerCase();
    return sectors.filter(s => (!hideSmall || s.stocks.length >= 3) && s.sector.toLowerCase().includes(q))
      .map(s => ({ ...(by.get(s.sector) ?? { sector: s.sector, runs: [], next: null, line: "", from: 0 }), stocks: s.stocks.length }));
  }, [data, sectors, hideSmall, query]);
  const groups = useMemo(() => {
    const now = (r: SectorStages) => r.runs.at(-1), az = (a: SectorStages, b: SectorStages) => a.sector.localeCompare(b.sector);
    const order = (a: SectorStages, b: SectorStages) => (sort === "az" ? 0 : (now(a)!.days - now(b)!.days) * (sort === "new" ? 1 : -1)) || az(a, b);
    return { stage: STAGES.map(stage => ({ stage, rows: rows.filter(r => now(r)?.stage === stage).sort(order) })), none: rows.filter(r => !r.runs.length).sort(az) };
  }, [rows, sort]);

  const dates = useMemo(() => data.dates.slice(-SESSIONS[period]), [data.dates, period]);
  // width of the bars' column, to know which labels fit
  const axis = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0);
  useEffect(() => {
    const el = axis.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // a date at each month's start, 10th and 20th (every week on 1M), where there is room
  const ticks = useMemo(() => {
    const out: number[] = [], part = (d: string) => (period === "1M" ? Math.floor((Date.parse(d) / 864e5 + 3) / 7) : `${d.slice(0, 7)}${Math.min(2, Math.floor(dayOf(d) / 10))}`);
    dates.forEach((d, i) => {
      const x = (i / dates.length) * width, prev = out.length ? (out.at(-1)! / dates.length) * width : -Infinity;
      if ((i === 0 || part(d) !== part(dates[i - 1]!)) && x - prev >= 50 && x <= width - 42) out.push(i);
    });
    return out;
  }, [dates, width, period]);

  const list = (rs: SectorStages[]) => rs.map(r => <Row key={r.sector} row={r} dates={dates} ticks={ticks} width={width} start={data.dates.length - dates.length} period={period} open={open === r.sector} onToggle={toggle} onTip={setTip} onOpen={onOpen} />);
  const shown = groups.stage.filter(g => (!only || g.stage === only) && g.rows.length);
  return (
    <section aria-label="Stage history" className="overflow-hidden rounded-lg border border-border bg-card text-xs">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3 border-b border-border p-3">
        <div className="grid w-full min-w-0 grid-cols-2 gap-1.5 xl:flex xl:w-auto xl:flex-1 xl:flex-wrap" role="group" aria-label="Show one stage only">
          {groups.stage.map(({ stage, rows: g }) => (
            <button key={stage} type="button" aria-pressed={only === stage} onClick={() => setOnly(only === stage ? null : stage)} title={only === stage ? "Show every stage" : `Show only ${stage.toLowerCase()} sectors`}
              className={cn("flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left hover:bg-accent", only === stage ? "border-primary bg-accent" : "border-border", only && only !== stage && "opacity-60")}>
              <i className="size-3 shrink-0 rounded-sm" style={{ background: STAGE_COLOR[stage] }} />
              <span><b className="font-semibold">{stage}</b> <b className="font-mono">{g.length}</b><span className="block text-[11px] text-muted-foreground">{MEANING[stage]}</span></span>
            </button>
          ))}
        </div>
        <Field label="History"><Segmented value={period} options={STAGE_PERIODS} label="History" onChange={onPeriod} /></Field>
        <Field label="Sort"><select className={selectClass} value={sort} aria-label="Sort" onChange={e => onSort(e.target.value as StageSort)}>{STAGE_SORTS.map(s => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}</select></Field>
      </div>

      <div className="thin-scrollbar max-h-[calc(100vh-9rem)] overflow-auto" onScroll={() => tip && setTip(null)}>
        <div className={cn("sticky top-0 z-20 flex h-7 items-center bg-muted text-muted-foreground", MIN)}>
          <span className={cn(NAME, "bg-muted")}>Sector, stocks</span><span className={NOW}>In this stage since</span>
          <div ref={axis} className="relative mr-3 h-full flex-1">{ticks.map(i => <span key={i} className="absolute top-1.5 whitespace-nowrap text-[11px]" style={{ left: `${(i / dates.length) * 100}%` }}>{short(dates[i]!)}</span>)}</div>
        </div>
        {shown.map(g => (
          <div key={g.stage} role="group" aria-label={`${g.stage} now`}>
            <GroupHead color={STAGE_COLOR[g.stage]} title={`${g.stage} now`} note={`${g.rows.length} ${g.rows.length === 1 ? "sector" : "sectors"}`} />
            {list(g.rows)}
          </div>
        ))}
        {!only && groups.none.length > 0 && (
          <div role="group" aria-label="No stage yet">
            <GroupHead color="var(--muted-foreground)" title="No stage yet" note={`${groups.none.length} ${groups.none.length === 1 ? "sector" : "sectors"} · needs ${SLOW} trading days of prices`} />
            {list(groups.none)}
          </div>
        )}
        {!shown.length && (only || !groups.none.length) && <p className="px-3 py-10 text-center text-muted-foreground">{query.trim() ? `No sector matches “${query}”${only ? ` in ${only}` : ""}.` : "No sector in this stage now."}</p>}
      </div>
      <p className="border-t border-border px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
        Each sector is the equal-weight average price of its own stocks{data.asOf ? `, to ${short(data.asOf)}` : ""}, judged against its own {FAST}-day and {SLOW}-day average (EMA). No index is involved. The % is the sector's change from the first to the last day of a stage. A new stage counts once it has held {HOLD} trading days and is then dated from its first day, so the last {HOLD - 1} days can still change. With 1–2 stocks, one stock decides the stage.
      </p>
      {tip && (
        <div className="pointer-events-none fixed z-50 w-56 space-y-0.5 rounded-md border border-border bg-popover px-2.5 py-2 text-[11px] text-popover-foreground shadow-md"
          style={{ left: Math.max(8, Math.min(tip.x, window.innerWidth - 232)), top: tip.y > 90 ? tip.y - 6 : tip.y + 34, transform: tip.y > 90 ? "translateY(-100%)" : undefined }}>
          <b className="flex items-center gap-1.5 font-semibold"><i className="size-2.5 rounded-sm" style={{ background: STAGE_COLOR[tip.run.stage] }} />{tip.run.stage}</b>
          <span className="block">{tip.last ? `Since ${since(tip.run)}` : span(tip.run)} · {days(tip.run)}</span>
          <span className="block">Sector moved <b className={cn("font-mono", stageTone(tip.run.chg))}>{pct(tip.run.chg)}</b></span>
        </div>
      )}
    </section>
  );
}

const MEANING: Record<Stage, string> = {
  Improving: `recovering: above ${FAST}-day, below ${SLOW}-day average`, Strong: `rising: above ${FAST} and ${SLOW}-day average`,
  Weakening: `slipping: below ${FAST}-day, above ${SLOW}-day average`, Weak: `falling: below ${FAST} and ${SLOW}-day average`,
};
const days = (r: StageRun) => `${r.days}${r.cut ? "+" : ""} trading ${r.days === 1 ? "day" : "days"}`;

function GroupHead({ color, title, note }: { color: string; title: string; note: string }) {
  return (
    <div className={cn("sticky top-7 z-10 border-t border-border bg-muted", MIN)} style={{ boxShadow: `inset 3px 0 0 ${color}` }}>
      <span className="sticky left-0 inline-block px-3 py-1.5 font-semibold">{title} <span className="ml-1 font-normal text-muted-foreground">{note}</span></span>
    </div>
  );
}

const Row = memo(function Row({ row, dates, ticks, width, start, period, open, onToggle, onTip, onOpen }: {
  row: SectorStages; dates: string[]; ticks: number[]; width: number; start: number; period: StagePeriod; open: boolean;
  onToggle: (sector: string) => void; onTip: (t: Tip | null) => void; onOpen: (sector: string) => void;
}) {
  const now = row.runs.at(-1), n = dates.length, at = new Map(dates.map((d, i) => [d, i]));
  const line = useMemo(() => (row.line ? row.line.split(",").map(Number) : []), [row.line]);
  // the price line in this row's own scale, in a 1000 × 100 box stretched over the row
  const d = useMemo(() => {
    const v = dates.flatMap((_, i) => { const p = line[start + i - row.from]; return p == null ? [] : [[i, p] as const]; });
    const lo = Math.min(...v.map(p => p[1])), hi = Math.max(...v.map(p => p[1]));
    return v.map(([i, p], k) => `${k ? "L" : "M"}${(((i + 0.5) / dates.length) * 1000).toFixed(1)} ${(100 - ((p - lo) / (hi - lo || 1)) * 100).toFixed(1)}`).join("");
  }, [line, dates, start, row.from]);
  return (
    <div className={cn("border-t border-border", MIN)}>
      <div className="group flex h-[62px] cursor-pointer items-center hover:bg-accent" onClick={() => onToggle(row.sector)}>
        <button type="button" aria-expanded={open} className={cn(NAME, "flex h-full items-center gap-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover:bg-accent")} title={row.sector}>
          {open ? <ChevronDown size={13} className="shrink-0 text-muted-foreground" /> : <ChevronRight size={13} className="shrink-0 text-muted-foreground" />}
          <span className="min-w-0"><b className="block truncate font-medium">{row.sector}</b>{now && <span className="block truncate text-[10px] text-muted-foreground sm:hidden">{since(now)} <span className={stageTone(now.chg)}>{pct(now.chg)}</span></span>}</span>
          <span className="ml-1 shrink-0 font-mono text-[11px] text-muted-foreground">{row.stocks}</span>
        </button>
        <div className={NOW}>
          {now && <span className="block">{since(now)} <span className="text-muted-foreground">· {now.days}{now.cut ? "+" : ""}d</span> <span className={cn("font-mono", stageTone(now.chg))}>{pct(now.chg)}</span></span>}
          {row.next && <span className="block whitespace-nowrap text-[10px] text-muted-foreground" title={`${row.next.stage} for the last ${row.next.days} of the ${HOLD} trading days it needs`}>maybe {row.next.stage}, day {row.next.days} of {HOLD}</span>}
        </div>
        <div className="relative mr-3 h-full flex-1">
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
        </div>
      </div>
      {open && (
        <div className="sticky left-0 max-w-[calc(100vw-1.5rem)] space-y-2 border-t border-border bg-muted/40 p-3">
          {line.length > 1 && <StageChart name={row.sector} line={line} from={row.from} dates={dates} start={start} runs={row.runs} ticks={ticks} periodLabel={period} />}
          {row.runs.length ? (
            <ol className="flex flex-wrap gap-1.5" aria-label={`Stages of ${row.sector}, newest first`}>
              {[...row.runs].reverse().map(r => (
                <li key={r.from} className="rounded py-1 pl-2.5 pr-2" style={tint(r.stage)}>
                  <b className="font-semibold">{r.stage}</b> {r === now ? `since ${since(r)}` : span(r)}
                  <span className="block text-[11px] text-muted-foreground">{days(r)} · <b className={cn("font-mono", stageTone(r.chg))}>{pct(r.chg)}</b></span>
                </li>
              ))}
            </ol>
          ) : <p className="text-muted-foreground">Its stocks have under {SLOW} trading days of prices, or none could be loaded.</p>}
          <Button size="sm" variant="outline" onClick={() => onOpen(row.sector)}><ExternalLink size={13} />Open its charts</Button>
        </div>
      )}
    </div>
  );
});
