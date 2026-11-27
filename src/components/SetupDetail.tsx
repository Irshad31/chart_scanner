import { BookPlus, LineChart, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChartLegend, IntradayChart } from "@/components/IntradayChart";
import { DirBadge, FilterIcon, GradeBadge, OutcomeBadge } from "@/components/common";
import { money, rupees0, signed } from "@/lib/display";
import { positionSize, type RiskSettings } from "@/lib/intraday/risk";
import { patternLabels, patternRules, timeframeLabels, type ChartData, type Setup, type StockSummary } from "@/lib/intraday/types";

type Props = {
  stock: StockSummary | undefined;
  setup: Setup | null;
  setups: Setup[];
  chart: ChartData | undefined;
  chartState: "idle" | "loading" | "error";
  risk: RiskSettings;
  onSelect: (s: Setup) => void;
  onJournal: (s: Setup) => void;
};

export function SetupDetail({ stock, setup, setups, chart, chartState, risk, onSelect, onJournal }: Props) {
  if (!stock || !setup) {
    return (
      <section className="info-panel">
        <div className="empty-state"><LineChart size={20} /><p>Pick a setup to see its chart and trade plan.</p></div>
      </section>
    );
  }
  const size = positionSize(risk, setup.entry, setup.stop);
  const forming = setup.kind === "FORMING", long = setup.direction === "LONG";
  const others = setups.filter(s => s.symbol === stock.symbol && s.id !== setup.id);
  return (
    <div className="detail">
      <div className="stock-heading">
        <div><div><h2>{stock.symbol}<small>NSE</small></h2><p>{stock.name} · {stock.sector}</p></div></div>
        <div className="quote">
          <strong>{money(stock.price)}</strong>
          <span className={stock.changePct >= 0 ? "up" : "down"}>{signed(stock.changePct)} today · {stock.aboveVwap ? "above" : "below"} VWAP</span>
        </div>
      </div>

      <section className="chart-panel">
        <div className="chart-toolbar text-xs text-muted-foreground">
          <span>{timeframeLabels[setup.timeframe]} · {chart ? (chart.bars[0]?.session === chart.session ? chart.session : `${chart.bars[0]?.session} and ${chart.session}`) : "loading"}</span>
          <span className="ml-auto">{patternLabels[setup.pattern]} {setup.zone.startTime}–{setup.zone.endTime}</span>
        </div>
        {chart ? (
          <IntradayChart data={chart} setups={setups.filter(s => s.symbol === stock.symbol)} selected={setup} onSelect={onSelect} />
        ) : (
          <div className="empty-state h-[380px]">
            {chartState === "error" ? <p>Could not load this chart from Yahoo Finance.</p> : <><LoaderCircle className="animate-spin" size={18} /><p>Loading chart…</p></>}
          </div>
        )}
        <ChartLegend />
      </section>

      <div className="analysis-grid">
        <section className="info-panel">
          <div className="panel-heading">
            <h3>{patternLabels[setup.pattern]}</h3>
            <span className="flex gap-1"><DirBadge dir={setup.direction} /><GradeBadge grade={setup.grade} /></span>
          </div>
          <div className="metric-grid">
            <div><span>{forming ? "Status" : "Breakout"}</span><b>{forming ? `Forming, ${signed(setup.distancePct)} to trigger` : `${setup.time} IST${setup.volumeConfirmed ? " · volume confirmed" : ""}`}</b></div>
            <div><span>{forming ? "Score" : "Result"}</span><b>{forming ? `${setup.score}/100` : <OutcomeBadge outcome={setup.outcome} r={setup.resultR} />}</b></div>
            <div><span>{forming ? `Trigger (close ${long ? "above" : "below"})` : "Entry"}</span><b>{money(setup.entry)}</b></div>
            <div><span>Stop-loss ({long ? "base low" : "base high"})</span><b className="down">{money(setup.stop)}</b></div>
            <div><span>Target (2R)</span><b className="up">{money(setup.target)}</b></div>
            <div><span>Risk / share</span><b>{money(setup.risk)} ({setup.riskPct}%)</b></div>
          </div>
          <ul className="reason-list">
            {setup.evidence.map(r => <li key={r}><i className="ok" />{r}</li>)}
            {!forming && <li><i />Best price since breakout: {setup.maxR}R{setup.reached1R ? " — reached 1R, trail the stop to entry" : ""}</li>}
          </ul>
        </section>

        <section className="info-panel">
          <div className="panel-heading"><h3>Position size</h3><span className="text-[10px] text-muted-foreground">{risk.riskPct}% of {rupees0(risk.capital)}</span></div>
          <div className="metric-grid">
            <div><span>Quantity</span><b>{size.qty.toLocaleString("en-IN")} shares</b></div>
            <div><span>Capital at risk</span><b>{rupees0(size.actualRisk)}</b></div>
            <div><span>Position value</span><b>{rupees0(size.exposure)}</b></div>
            <div><span>Reward at 2R</span><b className="up">{rupees0(size.reward)}</b></div>
          </div>
          <ul className="reason-list">
            {forming && <li><i className="ok" />{`Enter ${long ? "long" : "short"} on a ${timeframeLabels[setup.timeframe]} close ${long ? "above" : "below"} ${money(setup.trigger)}, stop at ${money(setup.stop)}.`}</li>}
            <li><i className={size.needsLeverage ? "" : "ok"} />{size.needsLeverage ? `Needs MIS margin (~${rupees0(size.marginNeeded)} at 5×). Risk still comes from the 1% rule.` : "Fits within your capital without leverage."}</li>
            {size.tooBigForMargin && <li><i />Even with 5× MIS margin this is more than your capital: skip or reduce size.</li>}
            {!long && <li><i />Shorts are MIS only: cover before the 3:15–3:20 square-off.</li>}
          </ul>
          <div className="p-3 pt-0"><Button size="sm" variant="outline" onClick={() => onJournal(setup)}><BookPlus size={14} /> Add to journal</Button></div>
        </section>

        <section className="info-panel">
          <div className="panel-heading"><h3>Filters</h3><span className="text-[10px] text-muted-foreground">{setup.filters.filter(f => f.state === "pass").length}/{setup.filters.length} pass</span></div>
          <ul className="space-y-2 p-3 text-xs">
            {setup.filters.map(f => (
              <li key={f.key} className="flex items-start gap-2">
                <FilterIcon state={f.state} />
                <span><b className="font-medium">{f.label}</b><span className="block text-[10px] text-muted-foreground">{f.note}</span></span>
              </li>
            ))}
          </ul>
          <div className="score-list border-t border-border">
            {setup.breakdown.map(b => (
              <div key={b.label}><span>{b.label}</span><div><i style={{ width: `${(b.value / b.max) * 100}%` }} /></div><b>{b.value}/{b.max}</b></div>
            ))}
          </div>
          <p className="border-t border-border p-3 text-[10px] text-muted-foreground">Rule: {patternRules[setup.pattern][setup.direction]}</p>
        </section>
      </div>

      {others.length > 0 && (
        <section className="info-panel">
          <div className="panel-heading"><h3>Other setups on {stock.symbol}</h3></div>
          <ul className="reason-list">
            {others.map(s => (
              <li key={s.id} className="cursor-pointer" onClick={() => onSelect(s)}>
                <i className={s.direction === "LONG" ? "ok" : ""} />
                {s.kind === "FORMING" ? "Forming" : `Breakout ${s.time}`} · {patternLabels[s.pattern]} · {s.direction.toLowerCase()} · {s.kind === "FORMING" ? `trigger ${money(s.trigger)}` : `entry ${money(s.entry)}`}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
