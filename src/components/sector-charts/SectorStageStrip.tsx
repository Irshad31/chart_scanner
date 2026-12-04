import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown, ChevronUp, LoaderCircle, TriangleAlert } from "lucide-react";
import { Segmented } from "@/components/controls";
import { StageChart } from "@/components/sector-charts/StageChart";
import { STAGE_PERIODS, StageList, StageTicks, StageTip, StageTrack, stageLine, useStageDates, useWidth, type StagePeriod, type Tip } from "@/components/sector-charts/StageTrack";
import { STAGE_COLOR, pct, since, stageTone } from "@/components/sector-charts/stage-display";
import { loadSectorStages } from "@/lib/sector-charts/sector.functions";
import { FAST, HOLD, SLOW } from "@/lib/sector-charts/stages";
import type { DataSource, Exchange } from "@/lib/sector-charts/types";
import { cn } from "@/lib/utils";

const NO_DATES: string[] = [];

/** Stage history of the sector open in Sector charts: a slim strip, or the large chart with every stage listed. */
export function SectorStageStrip({ sector, exchange, source, refreshes, period, onPeriod, open, onToggle }: {
  sector: string; exchange: Exchange; source: DataSource; refreshes: number; // refreshes: times Refresh was pressed
  period: StagePeriod; onPeriod: (p: StagePeriod) => void; open: boolean; onToggle: () => void;
}) {
  const run = useServerFn(loadSectorStages), [tip, setTip] = useState<Tip | null>(null), [box, width] = useWidth();
  const { data, error } = useQuery({
    queryKey: ["sector-stages", sector, exchange, source, refreshes], staleTime: 600_000, retry: 1,
    queryFn: () => run({ data: { sector, exchange, source, refresh: refreshes > 0 } }),
    // while refreshing, keep showing the same sector's stages
    placeholderData: (old, q) => (q && q.queryKey[1] === sector && q.queryKey[2] === exchange && q.queryKey[3] === source ? old : undefined),
  });
  const row = data?.row, now = row?.runs.at(-1), line = useMemo(() => (row ? stageLine(row) : []), [row]);
  const { dates, ticks, start } = useStageDates(data?.dates ?? NO_DATES, period, width);
  return (
    <section aria-label="Stage history" className="rounded-lg border border-border bg-card text-xs">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
        <h2 className="text-sm font-semibold" title={`The equal-weight average price of the sector's stocks against its own ${FAST}-day and ${SLOW}-day average. No index. A new stage counts once it has held ${HOLD} trading days.`}>Stage history</h2>
        {now && <span className="flex flex-wrap items-center gap-x-1.5"><i className="size-3 rounded-sm" style={{ background: STAGE_COLOR[now.stage] }} /><b className="font-semibold">{now.stage}</b> since {since(now)} <span className="text-muted-foreground">· {now.days}{now.cut ? "+" : ""}d</span> <b className={cn("font-mono", stageTone(now.chg))}>{pct(now.chg)}</b></span>}
        {row?.next && <span className="text-muted-foreground" title={`${row.next.stage} for the last ${row.next.days} of the ${HOLD} trading days it needs`}>maybe {row.next.stage}, day {row.next.days} of {HOLD}</span>}
        {!!row?.smeOut && <span className="text-muted-foreground" title="Every stock has the same weight, so one small SME stock could hide what the rest of the sector does. SME stocks count only when a sector has nothing else.">without {row.smeOut} SME {row.smeOut === 1 ? "stock" : "stocks"}</span>}
        {row && !now && <span className="text-muted-foreground">{line.length ? `No stage yet: needs ${SLOW} trading days of prices` : "No prices for this sector's stocks"}</span>}
        {!data && !error && <span className="flex items-center gap-1 text-muted-foreground"><LoaderCircle size={12} className="animate-spin" />Working out its stages…</span>}
        {!data && error && <span className="flex items-center gap-1 text-failed"><TriangleAlert size={12} />{error.message}</span>}
        <div className="ml-auto flex items-center gap-2">
          <Segmented value={period} options={STAGE_PERIODS} label="Stage history period" onChange={onPeriod} />
          <button type="button" onClick={onToggle} aria-expanded={open} className="flex h-7 items-center gap-1 rounded-md px-2 font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
            {open ? <>Hide chart <ChevronUp size={14} /></> : <>Show chart <ChevronDown size={14} /></>}
          </button>
        </div>
      </div>
      <div className={cn(open ? "border-t border-border p-3" : "px-4 pb-2")}>
        <div ref={box}>
          {!open ? (<>
            <div className="relative h-[62px] cursor-pointer" onClick={() => { setTip(null); onToggle(); }}>{row && <StageTrack row={row} line={line} dates={dates} ticks={ticks} start={start} width={width} onTip={setTip} />}</div>
            <div className="relative h-5 text-muted-foreground"><StageTicks dates={dates} ticks={ticks} /></div>
          </>) : row && line.length > 1 && (
            <div className="space-y-2">
              <StageChart name={sector} line={line} from={row.from} dates={dates} start={start} runs={row.runs} ticks={ticks} periodLabel={period} />
              <StageList row={row} />
            </div>
          )}
        </div>
      </div>
      <StageTip tip={tip} />
    </section>
  );
}
