import { useMemo, useState, type ReactNode } from "react";
import { Download, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Metrics, Panel, Points, td, th, upDown } from "@/components/base-scanner/common";
import { money, rupees0 } from "@/lib/base-scanner/display";
import { dailyLimit, positionSize, type RiskSettings } from "@/lib/base-scanner/risk";
import { PATTERNS, isSwing, patternLabels, patternRules, sessionNoun, timeframeLabels, type Direction, type Pattern, type PatternStat, type Timeframe } from "@/lib/base-scanner/types";
import { cn } from "@/lib/utils";

/** Card with a heading, a short description and optional actions on the right. */
function Workspace({ title, text, actions, children }: { title: string; text: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex flex-col justify-between gap-3 border-b border-border px-4 py-3 md:flex-row md:items-center">
        <div><h2 className="text-sm font-semibold">{title}</h2><p className="mt-1 max-w-4xl text-xs text-muted-foreground">{text}</p></div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
const pctR = (v: number) => `${v > 0 ? "+" : ""}${v}R`;

// ─── Pattern statistics ─────────────────────────────────────────────────────
export function Stats({ stats, sessions, timeframe }: { stats: PatternStat[]; sessions: number; timeframe: Timeframe }) {
  const swing = isSwing(timeframe);
  return (
    <Workspace title={`How each setup did recently (${timeframeLabels[timeframe]})`} text={swing
      ? `Every breakout over the last ${sessions} ${sessionNoun(timeframe, true)} across all loaded stocks, traded mechanically: stop at the other side of the base, target 2R, held overnight until one is hit (a gap through either fills at the open). Trades still open are left out.`
      : `Every breakout in the last ${sessions} finished sessions across all loaded stocks, traded mechanically: stop at the other side of the base, target 2R, otherwise squared off at 3:15.`}>
      <div className="thin-scrollbar overflow-auto">
        <table className="w-full text-xs">
          <thead className="bg-muted text-muted-foreground">
            <tr>{["Setup", "Side", "Signals", "Target hit", "Stopped", ...(swing ? [] : ["Squared off"]), "Win rate", "Avg. R", "Grade A: signals", "Grade A: win rate", "Grade A: avg. R"].map(h => <th key={h} className={th}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {stats.map(s => (
              <tr key={`${s.pattern}${s.direction}`} className="border-t border-border">
                <td className="px-3 py-2 font-medium">{patternLabels[s.pattern]}</td>
                <td className={cn(td, s.direction === "LONG" ? "text-positive" : "text-failed")}>{s.direction === "LONG" ? "Long" : "Short"}</td>
                <td className={td}>{s.signals}</td><td className={td}>{s.targets}</td><td className={td}>{s.stops}</td>{!swing && <td className={td}>{s.closed}</td>}
                <td className={td}>{s.signals ? `${s.winRate}%` : "—"}</td>
                <td className={cn(td, upDown(s.avgR))}>{s.signals ? pctR(s.avgR) : "—"}</td>
                <td className={td}>{s.gradeA}</td>
                <td className={td}>{s.gradeA ? `${s.gradeAWinRate}%` : "—"}</td>
                <td className={cn(td, upDown(s.gradeAAvgR))}>{s.gradeA ? pctR(s.gradeAAvgR) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="m-3 flex gap-3 rounded-md border border-watch/30 bg-watch/10 p-3">
        <ShieldAlert size={16} className="mt-0.5 shrink-0 text-watch" />
        <div>
          <b className="text-xs font-semibold">Read with care</b>
          <p className="mt-1 text-xs text-muted-foreground">A few sessions is a small sample (1-min loads about 3 sessions, 5-min about 10, 10-min about 20; swing timeframes load months to years but still few trades per stock), and costs, slippage and trailing stops are not included. A 2R target needs a win rate above 33% just to break even before costs. Use this to compare setups, not to predict results.</p>
        </div>
      </div>
    </Workspace>
  );
}

// ─── Journal ────────────────────────────────────────────────────────────────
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
  const cell = "h-7 w-full min-w-16 rounded border border-input bg-card px-1.5 font-mono text-xs outline-none focus:border-primary/60";
  return (
    <Workspace title="Trade journal" text="Saved in this browser only. Record every trade: setup, entry, exit and why you took it."
      actions={<>
        <span className={cn("font-mono text-sm", upDown(total))}>Total {rupees0(total)}</span>
        <Button size="sm" onClick={blank}><Plus size={14} /> Add trade</Button>
        <Button size="sm" onClick={exportCsv} disabled={!entries.length}><Download size={14} /> CSV</Button>
      </>}>
      <div className="thin-scrollbar max-h-[calc(100vh-16rem)] overflow-auto">
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
            <tr>{["Date / time", "Stock", "Setup", "Side", "Entry", "Stop", "Qty", "Exit", "P&L", "R", "Reason / notes", ""].map(h => <th key={h} className={th}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {entries.length === 0 && <tr><td colSpan={12} className="px-3 py-10 text-center text-muted-foreground">No trades yet. Use “Add to journal” on a setup, or add one by hand.</td></tr>}
            {entries.map(e => {
              const p = pnl(e), r = rOf(e);
              return (
                <tr key={e.id} className="border-t border-border align-top">
                  <td className={td}><input className={cell} value={e.date} onChange={x => update(e.id, { date: x.target.value })} /><input className={`${cell} mt-1`} value={e.time} placeholder="HH:mm" onChange={x => update(e.id, { time: x.target.value })} /></td>
                  <td className={td}><input className={cell} value={e.symbol} onChange={x => update(e.id, { symbol: x.target.value.toUpperCase() })} /></td>
                  <td className={td}>
                    <select className={cell} value={e.strategy} onChange={x => update(e.id, { strategy: x.target.value as Pattern | "" })}>
                      <option value="">Other</option>{PATTERNS.map(s => <option key={s} value={s}>{patternLabels[s]}</option>)}
                    </select>
                  </td>
                  <td className={td}><select className={cell} value={e.direction} onChange={x => update(e.id, { direction: x.target.value as Direction })}><option value="LONG">Long</option><option value="SHORT">Short</option></select></td>
                  <td className={td}><input className={cell} type="number" value={e.entry || ""} onChange={x => update(e.id, { entry: num(x.target.value) })} /></td>
                  <td className={td}><input className={cell} type="number" value={e.stop || ""} onChange={x => update(e.id, { stop: num(x.target.value) })} /></td>
                  <td className={td}><input className={cell} type="number" value={e.qty || ""} onChange={x => update(e.id, { qty: num(x.target.value) })} /></td>
                  <td className={td}><input className={cell} type="number" value={e.exit ?? ""} placeholder="—" onChange={x => update(e.id, { exit: x.target.value === "" ? null : Number(x.target.value) })} /></td>
                  <td className={cn(td, p != null && upDown(p))}>{p == null ? "—" : rupees0(p)}</td>
                  <td className={cn(td, r != null && upDown(r))}>{r == null ? "—" : `${r.toFixed(2)}R`}</td>
                  <td className={cn(td, "min-w-56")}><input className={cell} value={e.reason} placeholder="Why I took it" onChange={x => update(e.id, { reason: x.target.value })} /><input className={`${cell} mt-1`} value={e.notes} placeholder="Notes / lessons" onChange={x => update(e.id, { notes: x.target.value })} /></td>
                  <td className="px-1 py-2"><Button size="icon" variant="ghost" aria-label="Delete trade" onClick={() => setEntries(list => list.filter(x => x.id !== e.id))}><Trash2 size={14} /></Button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Workspace>
  );
}

// ─── Risk settings, calculator and rules ────────────────────────────────────
export function RiskPanel({ risk, setRisk }: { risk: RiskSettings; setRisk: (r: RiskSettings) => void }) {
  const [calc, setCalc] = useState({ entry: 500, stop: 495 });
  const size = useMemo(() => positionSize(risk, calc.entry, calc.stop), [risk, calc]);
  const day = dailyLimit(risk);
  const field = (label: string, value: number, onChange: (v: number) => void, step = 1) => (
    <label className="block text-[11px] font-medium text-muted-foreground">
      {label}
      <input type="number" step={step} value={value} onChange={e => onChange(Number(e.target.value) || 0)}
        className="mt-1 h-8 w-full rounded-md border border-input bg-card px-2 font-mono text-xs text-foreground outline-none focus:border-primary/60 focus:ring-2 focus:ring-ring/30" />
    </label>
  );
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <Panel title="Your risk settings" aside="Saved in this browser">
        <div className="space-y-3 p-3">
          {field("Capital (₹)", risk.capital, v => setRisk({ ...risk, capital: v }), 1000)}
          {field("Risk per trade (% of capital, 1% or less)", risk.riskPct, v => setRisk({ ...risk, riskPct: v }), 0.1)}
          {field("Daily loss limit (% of capital, e.g. 2–3%)", risk.dailyLossPct, v => setRisk({ ...risk, dailyLossPct: v }), 0.5)}
          {field("Loss so far today (₹)", risk.lossToday, v => setRisk({ ...risk, lossToday: v }), 100)}
          <div className={cn("rounded-md p-2.5 text-xs", day.hit ? "bg-failed/10 text-failed" : "bg-positive/10 text-positive")}>
            {day.hit ? `Daily limit of ${rupees0(day.limit)} reached. Stop trading for today.` : `${rupees0(day.remaining)} left before the ${rupees0(day.limit)} daily limit.`}
          </div>
        </div>
      </Panel>
      <Panel title="Position size calculator">
        <div className="grid grid-cols-2 gap-3 p-3">
          {field("Entry (₹)", calc.entry, v => setCalc({ ...calc, entry: v }), 0.05)}
          {field("Stop-loss (₹)", calc.stop, v => setCalc({ ...calc, stop: v }), 0.05)}
        </div>
        <div className="border-t border-border">
          <Metrics items={[
            ["Risk per trade", rupees0(size.riskAmount)],
            ["Risk per share", money(size.riskPerShare)],
            ["Position size", `${size.qty.toLocaleString("en-IN")} shares`],
            ["First target (2× risk)", money(size.target), "text-positive"],
            ["Position value", rupees0(size.exposure)],
            ["MIS margin at 5×", rupees0(size.marginNeeded)],
          ]} />
        </div>
      </Panel>
      <Panel title="Rules to remember">
        <Points items={[
          { ok: true, text: "Set the stop-loss before you enter, every time." },
          { ok: true, text: "Aim for at least 2× your risk; trail the stop once you are up 1R." },
          { ok: true, text: "Leverage changes margin, not risk: size from the 1% rule." },
          { text: "Cash-segment shorts are MIS (same-day) only. Brokers auto square-off around 3:15–3:20; an uncovered short can go to an NSE auction with heavy penalties." },
          { text: "Avoid shorting stocks near their upper circuit: they can freeze and you may not be able to exit." },
          { text: "Wait for the candle to close beyond the trigger; intrabar pokes above a base often fail." },
          { text: "Paper trade or use very small size for a few weeks first." },
          { text: "A SEBI study found about 7 in 10 individuals trading same-day (MIS) in the equity cash segment lost money." },
        ]} />
      </Panel>
      <Panel title="The setups this page detects" className="lg:col-span-3">
        <div className="grid gap-px bg-border md:grid-cols-2 xl:grid-cols-3">
          {PATTERNS.map(s => (
            <div key={s} className="bg-card p-3 text-xs">
              <b className="block font-semibold">{patternLabels[s]}</b>
              <p className="mt-2 text-muted-foreground"><span className="text-positive">Long:</span> {patternRules[s].LONG}</p>
              <p className="mt-1 text-muted-foreground"><span className="text-failed">Short:</span> {patternRules[s].SHORT}</p>
              <p className="mt-1 text-muted-foreground">{s === "QUIET_BASE" ? "Stop: the base low. Target: 2× risk. Same-day trade, squared off at 3:15. The base may start on earlier days." : s === "LEVEL" ? "Stop: the other side of the base. Target: 2× risk. Same-day trade, squared off at 3:15. The base may start on earlier days." : "Stop: the other side of the base. Target: 2× risk. On 1- to 10-min charts a base must form inside one session; on 30-min to weekly it may span sessions and the trade is held overnight."}</p>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
