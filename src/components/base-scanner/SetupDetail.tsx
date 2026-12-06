import { useCallback, useRef } from "react";
import { BookPlus, ChevronLeft, ChevronRight, LineChart, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChartLegend, BaseChart } from "@/components/base-scanner/BaseChart";
import { DirBadge, FilterIcon, GradeBadge, Metrics, OutcomeBadge, Panel, Points, upDown } from "@/components/base-scanner/common";
import { money, rupees0, signed } from "@/lib/base-scanner/display";
import { positionSize, type RiskSettings } from "@/lib/base-scanner/risk";
import { barLabel, isSwing, patternLabels, patternRules, timeframeLabels, trendLineLabel, type ChartData, type Setup, type StockSummary } from "@/lib/base-scanner/types";
import { cn } from "@/lib/utils";

// Base start–end. Same-day charts label bars by time only, so a base that began on an
// earlier day (level breakouts) shows the start date too.
function zoneSpan(tf: Setup["timeframe"], start: string, end: string) {
  const from = !isSwing(tf) && start.slice(0, 10) !== end.slice(0, 10) ? barLabel("30m", start) : barLabel(tf, start);
  return `${from}–${barLabel(tf, end)}`;
}

type Props = {
  stock: StockSummary | undefined;
  setup: Setup | null;
  setups: Setup[];
  chart: ChartData | undefined;
  chartState: "idle" | "loading" | "error";
  risk: RiskSettings;
  onSelect: (s: Setup) => void;
  onJournal: (s: Setup) => void;
  /** Place of this setup in the list as filtered (-1 if not in it), and a step to the previous / next one. */
  nav?: { at: number; total: number; onStep: (by: number) => void };
  /** Height of the stock line + chart, so the page can make the setup list the same height. */
  onTopHeight?: (px: number) => void;
};

export function SetupDetail({ stock, setup, setups, chart, chartState, risk, onSelect, onJournal, nav, onTopHeight }: Props) {
  const observer = useRef<ResizeObserver | null>(null);
  const topRef = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!el || !onTopHeight) return;
    observer.current = new ResizeObserver(() => onTopHeight(el.offsetHeight));
    observer.current.observe(el);
  }, [onTopHeight]);
  if (!stock || !setup) {
    return (
      <section className="rounded-lg border border-border bg-card">
        <div className="empty-state"><LineChart size={20} /><p>Pick a setup to see its chart and trade plan.</p></div>
      </section>
    );
  }
  const size = positionSize(risk, setup.entry, setup.stop);
  const forming = setup.kind === "FORMING", long = setup.direction === "LONG";
  const tf = setup.timeframe, swing = isSwing(tf), at = (s: Setup) => barLabel(s.timeframe, `${s.session} ${s.time}`);
  const first = chart?.bars[0], last = chart?.bars.at(-1);
  const span = !chart || !first || !last ? "loading" : swing ? `${barLabel(tf, first.date)} – ${barLabel(tf, last.date)}` : first.session === chart.session ? chart.session : `${first.session} to ${chart.session}`;
  const others = setups.filter(s => s.symbol === stock.symbol && s.id !== setup.id);

  const sizing = forming ? [{ ok: true, text: `Enter ${long ? "long" : "short"} on a ${timeframeLabels[setup.timeframe]} close ${long ? "above" : "below"} ${money(setup.trigger)}, stop at ${money(setup.stop)}.` }] : [];
  const notes = swing
    ? [
        { ok: !size.needsLeverage, text: size.needsLeverage ? "More than your capital: delivery (CNC) trades have no MIS leverage, so reduce size." : "Fits within your capital as a delivery (CNC) trade." },
        { text: "Held overnight: a gap can open beyond the stop and lose more than 1R." },
        ...(!long ? [{ text: "Cash-segment shorts must be covered the same day; hold a short overnight only through futures, options or SLB." }] : []),
      ]
    : [
        { ok: !size.needsLeverage, text: size.needsLeverage ? `Needs MIS margin (~${rupees0(size.marginNeeded)} at 5×). Risk still comes from the 1% rule.` : "Fits within your capital without leverage." },
        ...(size.tooBigForMargin ? [{ text: "Even with 5× MIS margin this is more than your capital: skip or reduce size." }] : []),
        ...(!long ? [{ text: "Shorts are MIS only: cover before the 3:15–3:20 square-off." }] : []),
      ];

  return (
    <div className="min-w-0 space-y-3">
      <div ref={topRef} className="space-y-3">
      {/* Stock line, like the Focus view's header in Sector charts */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2"><b className="font-mono text-lg font-semibold">{stock.symbol}</b><span className="text-[10px] text-muted-foreground">NSE</span></div>
          <p className="truncate text-xs text-muted-foreground">{stock.name} · {stock.sector}</p>
        </div>
        <div className="ml-auto text-right">
          <b className="block font-mono text-lg font-semibold tabular-nums">{money(stock.price)}</b>
          <span className={cn("text-xs", upDown(stock.changePct))}>{signed(stock.changePct)} {tf === "1wk" ? "this week" : "today"}</span>
          <span className="text-xs text-muted-foreground"> · {stock.aboveVwap ? "above" : "below"} {trendLineLabel(tf)}</span>
        </div>
        {nav && nav.total > 0 && (
          <div className="flex items-center gap-1.5 border-l border-border pl-3">
            <Button size="sm" variant="outline" disabled={nav.at === 0} onClick={() => nav.onStep(-1)} title="Previous setup (↑)"><ChevronLeft size={14} /> Prev</Button>
            <span className="min-w-[64px] text-center font-mono text-[11px] text-muted-foreground">{nav.at < 0 ? "–" : nav.at + 1} of {nav.total}</span>
            <Button size="sm" variant="outline" disabled={nav.at === nav.total - 1} onClick={() => nav.onStep(1)} title="Next setup (↓)">Next <ChevronRight size={14} /></Button>
          </div>
        )}
      </div>

      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground">
          <span>{timeframeLabels[tf]} · {span}</span>
          <span className="ml-auto">{patternLabels[setup.pattern]} {zoneSpan(tf, setup.zone.startDate, setup.zone.endDate)}</span>
        </div>
        {chart ? (
          <BaseChart data={chart} setups={setups.filter(s => s.symbol === stock.symbol)} selected={setup} onSelect={onSelect} />
        ) : (
          <div className="empty-state h-[380px] xl:h-[520px]">
            {chartState === "error" ? <p>Could not load this chart from Yahoo Finance.</p> : <><LoaderCircle className="animate-spin" size={18} /><p>Loading chart…</p></>}
          </div>
        )}
        <ChartLegend timeframe={tf} />
      </section>
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <Panel title={patternLabels[setup.pattern]} aside={<><DirBadge dir={setup.direction} /><GradeBadge grade={setup.grade} /></>}>
          <Metrics items={[
            [forming ? "Status" : "Breakout", forming ? `Forming, ${signed(setup.distancePct)} to trigger` : `${at(setup)}${swing ? "" : " IST"}${setup.volumeConfirmed ? " · volume confirmed" : ""}`],
            [forming ? "Score" : "Result", forming ? `${setup.score}/100` : <OutcomeBadge outcome={setup.outcome} r={setup.resultR} />],
            [forming ? `Trigger (close ${long ? "above" : "below"})` : "Entry", money(setup.entry)],
            [`Stop-loss (${long ? "base low" : "base high"})`, money(setup.stop), "text-failed"],
            ["Target (2R)", money(setup.target), "text-positive"],
            ["Risk / share", `${money(setup.risk)} (${setup.riskPct}%)`],
          ]} />
          <Points items={[
            ...setup.evidence.map(r => ({ ok: true, text: r, key: r })),
            ...(!forming ? [{ text: `Best price since breakout: ${setup.maxR}R${setup.reached1R ? " — reached 1R, trail the stop to entry" : ""}` }] : []),
          ]} />
        </Panel>

        <Panel title="Position size" aside={`${risk.riskPct}% of ${rupees0(risk.capital)}`}>
          <Metrics items={[
            ["Quantity", `${size.qty.toLocaleString("en-IN")} shares`],
            ["Capital at risk", rupees0(size.actualRisk)],
            ["Position value", rupees0(size.exposure)],
            ["Reward at 2R", rupees0(size.reward), "text-positive"],
          ]} />
          <Points items={[...sizing, ...notes]} />
          <div className="px-3 pb-3"><Button size="sm" variant="outline" onClick={() => onJournal(setup)}><BookPlus size={14} /> Add to journal</Button></div>
        </Panel>

        <Panel title="Filters" aside={`${setup.filters.filter(f => f.state === "pass").length}/${setup.filters.length} pass`}>
          <ul className="space-y-2 px-3 py-2.5 text-xs">
            {setup.filters.map(f => (
              <li key={f.key} className="flex items-start gap-2">
                <FilterIcon state={f.state} />
                <span><b className="font-medium">{f.label}</b><span className="block text-[11px] text-muted-foreground">{f.note}</span></span>
              </li>
            ))}
          </ul>
          <div className="space-y-2 border-t border-border px-3 py-2.5">
            {setup.breakdown.map(b => (
              <div key={b.label} className="grid grid-cols-[1fr_80px_38px] items-center gap-2 text-[11px] capitalize text-muted-foreground">
                <span>{b.label}</span>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted"><i className="block h-full rounded-full bg-primary" style={{ width: `${(b.value / b.max) * 100}%` }} /></div>
                <b className="text-right font-mono font-medium text-foreground">{b.value}/{b.max}</b>
              </div>
            ))}
          </div>
          <p className="border-t border-border px-3 py-2.5 text-[11px] text-muted-foreground">Rule: {patternRules[setup.pattern][setup.direction]}</p>
        </Panel>
      </div>

      {others.length > 0 && (
        <Panel title={`Other setups on ${stock.symbol}`}>
          <Points items={others.map(s => ({
            key: s.id, ok: s.direction === "LONG", onClick: () => onSelect(s),
            text: `${s.kind === "FORMING" ? "Forming" : `Breakout ${at(s)}`} · ${patternLabels[s.pattern]} · ${s.direction.toLowerCase()} · ${s.kind === "FORMING" ? `trigger ${money(s.trigger)}` : `entry ${money(s.entry)}`}`,
          }))} />
        </Panel>
      )}
    </div>
  );
}
