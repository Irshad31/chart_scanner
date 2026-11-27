import { useMemo, useState } from "react";
import { Download, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { money, rupees0 } from "@/lib/display";
import { dailyLimit, positionSize, type RiskSettings } from "@/lib/intraday/risk";
import { PATTERNS, patternLabels, patternRules, timeframeLabels, type Direction, type Pattern, type PatternStat, type Timeframe } from "@/lib/intraday/types";

// ─── Pattern statistics ─────────────────────────────────────────────────────
export function Stats({ stats, sessions, timeframe }: { stats: PatternStat[]; sessions: number; timeframe: Timeframe }) {
  return (
    <section className="workspace">
      <div className="workspace-head">
        <div>
          <h2>How each setup did recently ({timeframeLabels[timeframe]})</h2>
          <p>Every breakout in the last {sessions} finished sessions across all loaded stocks, traded mechanically: stop at the other side of the base, target 2R, otherwise squared off at 3:15.</p>
        </div>
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Setup</th><th>Side</th><th>Signals</th><th>Target hit</th><th>Stopped</th><th>Squared off</th><th>Win rate</th><th>Avg. R</th><th>Grade A: signals</th><th>Grade A: win rate</th><th>Grade A: avg. R</th></tr></thead>
          <tbody>
            {stats.map(s => (
              <tr key={`${s.pattern}${s.direction}`} className="cursor-default">
                <td><b>{patternLabels[s.pattern]}</b></td>
                <td className={s.direction === "LONG" ? "up" : "down"}>{s.direction === "LONG" ? "Long" : "Short"}</td>
                <td>{s.signals}</td><td>{s.targets}</td><td>{s.stops}</td><td>{s.closed}</td>
                <td>{s.signals ? `${s.winRate}%` : "—"}</td>
                <td className={s.avgR >= 0 ? "up" : "down"}>{s.signals ? `${s.avgR > 0 ? "+" : ""}${s.avgR}R` : "—"}</td>
                <td>{s.gradeA}</td>
                <td>{s.gradeA ? `${s.gradeAWinRate}%` : "—"}</td>
                <td className={s.gradeAAvgR >= 0 ? "up" : "down"}>{s.gradeA ? `${s.gradeAAvgR > 0 ? "+" : ""}${s.gradeAAvgR}R` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="method-note">
        <ShieldAlert size={18} />
        <div>
          <b>Read with care</b>
          <p>A few sessions is a small sample (1-min loads about 3 sessions, 5-min about 10), and costs, slippage and trailing stops are not included. A 2R target needs a win rate above 33% just to break even before costs. Use this to compare setups, not to predict results.</p>
        </div>
      </div>
    </section>
  );
}

// ─── Journal (routine step 5) ────────────────────────────────────────────────
export type JournalEntry = {
  id: string; date: string; time: string; symbol: string; strategy: Pattern | ""; direction: Direction;
  entry: number; stop: number; target: number; qty: number; exit: number | null; reason: string; notes: string;
};
export function Journal({ entries, setEntries }: { entries: JournalEntry[]; setEntries: (f: (e: JournalEntry[]) => JournalEntry[]) => void }) {
  const update = (id: string, patch: Partial<JournalEntry>) => setEntries(list => list.map(e => (e.id === id ? { ...e, ...patch } : e)));
  const pnl = (e: JournalEntry) => (e.exit == null ? null : (e.direction === "LONG" ? 1 : -1) * (e.exit - e.entry) * e.qty);
  const rOf = (e: JournalEntry) => (e.exit == null || e.entry === e.stop ? null : ((e.direction === "LONG" ? 1 : -1) * (e.exit - e.entry)) / Math.abs(e.entry - e.stop));
  const total = entries.reduce((a, e) => a + (pnl(e) ?? 0), 0);
  const exportCsv = () => {
    const head = ["date", "time", "symbol", "setup", "direction", "entry", "stop", "target", "qty", "exit", "pnl", "r", "reason", "notes"];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = entries.map(e => [e.date, e.time, e.symbol, e.strategy ? patternLabels[e.strategy] : "", e.direction, e.entry, e.stop, e.target, e.qty, e.exit ?? "", pnl(e)?.toFixed(2) ?? "", rOf(e)?.toFixed(2) ?? "", e.reason, e.notes].map(esc).join(","));
    const url = URL.createObjectURL(new Blob([[head.join(","), ...rows].join("\n")], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = "base-trade-journal.csv"; a.click(); URL.revokeObjectURL(url);
  };
  const blank = () => setEntries(list => [{ id: crypto.randomUUID(), date: new Date().toISOString().slice(0, 10), time: "", symbol: "", strategy: "", direction: "LONG", entry: 0, stop: 0, target: 0, qty: 0, exit: null, reason: "", notes: "" }, ...list]);
  const num = (v: string) => (v === "" ? 0 : Number(v));
  const cell = "h-7 w-full min-w-16 rounded border border-input bg-background px-1.5 font-mono text-xs";
  return (
    <section className="workspace">
      <div className="workspace-head">
        <div><h2>Trade journal</h2><p>Saved in this browser only. Record every trade: setup, entry, exit and why you took it.</p></div>
        <div className="flex items-center gap-2">
          <span className={`font-mono text-sm ${total >= 0 ? "up" : "down"}`}>Total {rupees0(total)}</span>
          <Button size="sm" onClick={blank}><Plus size={14} /> Add trade</Button>
          <Button size="sm" onClick={exportCsv} disabled={!entries.length}><Download size={14} /> CSV</Button>
        </div>
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Date / time</th><th>Stock</th><th>Setup</th><th>Side</th><th>Entry</th><th>Stop</th><th>Qty</th><th>Exit</th><th>P&amp;L</th><th>R</th><th>Reason / notes</th><th /></tr></thead>
          <tbody>
            {entries.length === 0 && <tr><td colSpan={12} className="text-center text-muted-foreground">No trades yet. Use "Add to journal" on a signal, or add one by hand.</td></tr>}
            {entries.map(e => {
              const p = pnl(e), r = rOf(e);
              return (
                <tr key={e.id} className="cursor-default align-top">
                  <td><input className={cell} value={e.date} onChange={x => update(e.id, { date: x.target.value })} /><input className={`${cell} mt-1`} value={e.time} placeholder="HH:mm" onChange={x => update(e.id, { time: x.target.value })} /></td>
                  <td><input className={cell} value={e.symbol} onChange={x => update(e.id, { symbol: x.target.value.toUpperCase() })} /></td>
                  <td>
                    <select className={cell} value={e.strategy} onChange={x => update(e.id, { strategy: x.target.value as Pattern | "" })}>
                      <option value="">Other</option>{PATTERNS.map(s => <option key={s} value={s}>{patternLabels[s]}</option>)}
                    </select>
                  </td>
                  <td><select className={cell} value={e.direction} onChange={x => update(e.id, { direction: x.target.value as Direction })}><option value="LONG">Long</option><option value="SHORT">Short</option></select></td>
                  <td><input className={cell} type="number" value={e.entry || ""} onChange={x => update(e.id, { entry: num(x.target.value) })} /></td>
                  <td><input className={cell} type="number" value={e.stop || ""} onChange={x => update(e.id, { stop: num(x.target.value) })} /></td>
                  <td><input className={cell} type="number" value={e.qty || ""} onChange={x => update(e.id, { qty: num(x.target.value) })} /></td>
                  <td><input className={cell} type="number" value={e.exit ?? ""} placeholder="—" onChange={x => update(e.id, { exit: x.target.value === "" ? null : Number(x.target.value) })} /></td>
                  <td className={p == null ? "" : p >= 0 ? "up" : "down"}>{p == null ? "—" : rupees0(p)}</td>
                  <td className={r == null ? "" : r >= 0 ? "up" : "down"}>{r == null ? "—" : `${r.toFixed(2)}R`}</td>
                  <td className="min-w-56"><input className={cell} value={e.reason} placeholder="Why I took it" onChange={x => update(e.id, { reason: x.target.value })} /><input className={`${cell} mt-1`} value={e.notes} placeholder="Notes / lessons" onChange={x => update(e.id, { notes: x.target.value })} /></td>
                  <td><Button size="icon" variant="ghost" aria-label="Delete trade" onClick={() => setEntries(list => list.filter(x => x.id !== e.id))}><Trash2 size={14} /></Button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ─── Risk settings, calculator and rules (sections 4, 5 and 7) ───────────────
export function RiskPanel({ risk, setRisk }: { risk: RiskSettings; setRisk: (r: RiskSettings) => void }) {
  const [calc, setCalc] = useState({ entry: 500, stop: 495 });
  const size = useMemo(() => positionSize(risk, calc.entry, calc.stop), [risk, calc]);
  const day = dailyLimit(risk);
  const field = (label: string, value: number, onChange: (v: number) => void, step = 1) => (
    <label className="block text-xs text-muted-foreground">
      {label}
      <input type="number" step={step} value={value} onChange={e => onChange(Number(e.target.value) || 0)} className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 font-mono text-sm text-foreground" />
    </label>
  );
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <section className="info-panel">
        <div className="panel-heading"><h3>Your risk settings</h3><span className="text-[10px] text-muted-foreground">Saved in this browser</span></div>
        <div className="space-y-3 p-4">
          {field("Capital (₹)", risk.capital, v => setRisk({ ...risk, capital: v }), 1000)}
          {field("Risk per trade (% of capital, 1% or less)", risk.riskPct, v => setRisk({ ...risk, riskPct: v }), 0.1)}
          {field("Daily loss limit (% of capital, e.g. 2–3%)", risk.dailyLossPct, v => setRisk({ ...risk, dailyLossPct: v }), 0.5)}
          {field("Loss so far today (₹)", risk.lossToday, v => setRisk({ ...risk, lossToday: v }), 100)}
          <div className={`rounded-md p-3 text-xs ${day.hit ? "bg-failed/10 text-failed" : "bg-positive/10 text-positive"}`}>
            {day.hit ? `Daily limit of ${rupees0(day.limit)} reached. Stop trading for today.` : `${rupees0(day.remaining)} left before the ${rupees0(day.limit)} daily limit.`}
          </div>
        </div>
      </section>
      <section className="info-panel">
        <div className="panel-heading"><h3>Position size calculator</h3></div>
        <div className="grid grid-cols-2 gap-3 p-4">
          {field("Entry (₹)", calc.entry, v => setCalc({ ...calc, entry: v }), 0.05)}
          {field("Stop-loss (₹)", calc.stop, v => setCalc({ ...calc, stop: v }), 0.05)}
        </div>
        <div className="metric-grid">
          <div><span>Risk per trade</span><b>{rupees0(size.riskAmount)}</b></div>
          <div><span>Risk per share</span><b>{money(size.riskPerShare)}</b></div>
          <div><span>Position size</span><b>{size.qty.toLocaleString("en-IN")} shares</b></div>
          <div><span>First target (2× risk)</span><b className="up">{money(size.target)}</b></div>
          <div><span>Position value</span><b>{rupees0(size.exposure)}</b></div>
          <div><span>MIS margin at 5×</span><b>{rupees0(size.marginNeeded)}</b></div>
        </div>
      </section>
      <section className="info-panel">
        <div className="panel-heading"><h3>Rules to remember</h3></div>
        <ul className="reason-list">
          <li><i className="ok" />Set the stop-loss before you enter, every time.</li>
          <li><i className="ok" />Aim for at least 2× your risk; trail the stop once you are up 1R.</li>
          <li><i className="ok" />Leverage changes margin, not risk: size from the 1% rule.</li>
          <li><i />Cash-segment shorts are intraday (MIS) only. Brokers auto square-off around 3:15–3:20; an uncovered short can go to an NSE auction with heavy penalties.</li>
          <li><i />Avoid shorting stocks near their upper circuit: they can freeze and you may not be able to exit.</li>
          <li><i />Wait for the candle to close beyond the trigger; intrabar pokes above a base often fail.</li>
          <li><i />Paper trade or use very small size for a few weeks first.</li>
          <li><i />A SEBI study found about 7 in 10 individual intraday traders in the equity cash segment lost money.</li>
        </ul>
      </section>
      <section className="info-panel lg:col-span-3">
        <div className="panel-heading"><h3>The setups this app detects</h3></div>
        <div className="grid gap-px bg-border md:grid-cols-2">
          {PATTERNS.map(s => (
            <div key={s} className="bg-card p-3 text-xs">
              <b className="block">{patternLabels[s]}</b>
              <p className="mt-2 text-muted-foreground"><span className="up">Long:</span> {patternRules[s].LONG}</p>
              <p className="mt-1 text-muted-foreground"><span className="down">Short:</span> {patternRules[s].SHORT}</p>
              <p className="mt-1 text-muted-foreground">Stop: the other side of the base. Target: 2× risk. Every base must form inside one session.</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
