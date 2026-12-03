import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, History, LineChart, ListChecks, LoaderCircle, RefreshCw, Table2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppFooter, AppHeader, AppMain } from "@/components/AppShell";
import { Field, Note, Progress, SearchBox, Segmented, Stat, Toolbar, ToolbarRow, selectClass } from "@/components/controls";
import { Metrics, Panel, Pill, td, th, upDown, type Tone } from "@/components/base-scanner/common";
import { CheatChart, CheatLegend } from "@/components/cheat-entry/CheatChart";
import { money } from "@/lib/base-scanner/display";
import { getCheatScan, loadCheatChart, loadCheatSignals, loadCheatStocks, loadCheatSummaries, loadCheatToday, startCheatScan } from "@/lib/cheat-entry/cheat.functions";
import {
  CHEAT_TIMEFRAMES, SIGNAL_TYPES, STATUSES, STOPS, cheatLabels, stopLabels,
  type CheatTimeframe, type ScanJob, type SignalResult, type SignalType, type Status, type StockRow, type Stop, type Summary, type TodayRow,
} from "@/lib/cheat-entry/types";
import { cn } from "@/lib/utils";

// Cheat entries: an early breakout from a small handle below the pivot. The rules, backtest
// and downloads are the Python tool in cheat-entry/; this page runs it and shows the results.

export const Route = createFileRoute("/cheat-entry")({
  head: () => ({ meta: [{ title: "Cheat entry · NSE Sector Charts" }, { name: "description", content: "Early handle breakouts on NSE stocks: today's status, past signals and how they did." }] }),
  component: CheatEntry,
});

const VIEWS = ["today", "signals", "stocks", "rates"] as const;
type View = (typeof VIEWS)[number];
const viewLabels: Record<View, [typeof Table2, string]> = { today: [ListChecks, "Today"], signals: [History, "Past signals"], stocks: [Table2, "Per stock"], rates: [BarChart3, "Win rates"] };
const statusTone: Record<Status, Tone> = { "Triggered today": "positive", "Triggered in last 5 days": "positive", "Setting up": "watch", Extended: "neutral", "No setup": "neutral" };
const resultTone: Record<SignalResult, Tone> = { WORKED: "positive", FAILED: "failed", NEITHER: "neutral", OPEN: "watch" };
const resultLabel: Record<SignalResult, string> = { WORKED: "Worked", FAILED: "Failed", NEITHER: "Neither", OPEN: "Open" };
const statusLabel = (s: Status, tf: CheatTimeframe) => (tf === "1wk" ? s.replace("5 days", "5 weeks").replace("today", "this week") : s);
const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v.toFixed(d)}%`);
const inR = (v: number | null | undefined) => (v == null ? "—" : Math.abs(v) < 0.005 ? "0.00R" : `${v > 0 ? "+" : ""}${v.toFixed(2)}R`);
const price = (v: number | null) => (v == null ? "—" : money(v));
const MAX_ROWS = 300;

function Table({ heads, empty, children }: { heads: ReactNode[]; empty: string | null; children: ReactNode }) {
  return (
    <div className="thin-scrollbar max-h-[480px] overflow-auto xl:max-h-[760px]">
      <table className="w-full text-xs">
        <thead className="sticky top-0 z-10 bg-muted text-muted-foreground"><tr>{heads.map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
        <tbody>{empty ? <tr><td colSpan={heads.length} className="px-3 py-10 text-center text-muted-foreground">{empty}</td></tr> : children}</tbody>
      </table>
    </div>
  );
}
const rowClass = (on: boolean) => cn("cursor-pointer border-t border-border hover:bg-accent", on && "bg-primary/5");
const Symbol = ({ symbol, sub }: { symbol: string; sub?: string | undefined }) => (
  <td className="px-3 py-2"><button type="button" className="font-mono font-semibold">{symbol}</button>{sub && <span className="mt-0.5 block max-w-40 truncate text-[11px] text-muted-foreground" title={sub}>{sub}</span>}</td>
);

function CheatEntry() {
  const client = useQueryClient();
  const [tf, setTf] = useState<CheatTimeframe>("1d");
  const [view, setView] = useState<View>("today");
  const [status, setStatus] = useState<Status | "ALL">("ALL");
  const [query, setQuery] = useState("");
  const [type, setType] = useState<SignalType>("CHEAT");
  const [period, setPeriod] = useState({ from: "", to: "" });
  const [stop, setStop] = useState<Stop>("tl");
  const [picked, setPicked] = useState<{ symbol: string; at: string | null } | null>(null);

  const summaries = useQuery({ queryKey: ["cheat", "summaries"], queryFn: () => loadCheatSummaries() });
  const summary = summaries.data?.find(s => s.timeframe === tf);
  const today = useQuery({ queryKey: ["cheat", "today", tf], queryFn: () => loadCheatToday({ data: { timeframe: tf } }), enabled: !!summary });
  const stocks = useQuery({ queryKey: ["cheat", "stocks", tf], queryFn: () => loadCheatStocks({ data: { timeframe: tf } }), enabled: !!summary && view === "stocks" });
  const signals = useQuery({
    queryKey: ["cheat", "signals", tf, type, period, query, stop], placeholderData: keepPreviousData, enabled: !!summary && view === "signals",
    queryFn: () => loadCheatSignals({ data: { timeframe: tf, type, ...period, query, stop } }),
  });

  // The scan runs on the server: poll while it is going, then read the new results.
  const job = useQuery({ queryKey: ["cheat-scan"], queryFn: () => getCheatScan(), refetchInterval: q => (q.state.data?.state === "running" ? 1500 : false) });
  const state = job.data?.state, running = state === "running";
  useEffect(() => { if (state === "done") void client.invalidateQueries({ queryKey: ["cheat"] }); }, [state, client]);
  const runScan = async () => client.setQueryData<ScanJob>(["cheat-scan"], await startCheatScan({ data: { timeframe: tf } }));

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (today.data ?? []).filter(r => (status === "ALL" ? r.status !== "No setup" || !!q : r.status === status) && `${r.symbol} ${r.name} ${r.sector}`.toLowerCase().includes(q));
  }, [today.data, status, query]);
  const bySymbol = useMemo(() => new Map((today.data ?? []).map(r => [r.symbol, r])), [today.data]);
  const first = view === "signals" ? signals.data?.rows[0] : undefined;
  const sel = picked && bySymbol.has(picked.symbol) ? picked : first ? { symbol: first.symbol, at: first.at } : { symbol: rows[0]?.symbol ?? today.data?.[0]?.symbol ?? "", at: null };
  const selected = bySymbol.get(sel.symbol) ?? null;
  const error = summaries.error ?? today.error ?? signals.error ?? stocks.error;

  return (
    <div className="min-h-screen">
      <AppHeader page="/cheat-entry" />
      <AppMain title="Cheat entry">
        <Toolbar label="Cheat entry controls">
          <ToolbarRow>
            <Field label="Timeframe"><Segmented value={tf} options={CHEAT_TIMEFRAMES} label="Timeframe" onChange={t => { setTf(t); setPicked(null); }} render={t => cheatLabels[t]} /></Field>
            <Field label="Show"><Segmented value={view} options={VIEWS} label="Cheat entry section" onChange={v => { setView(v); setPicked(null); }} render={v => { const [Icon, label] = viewLabels[v]; return <><Icon size={13} />{label}</>; }} /></Field>
            <Button size="sm" variant="outline" className="h-8" onClick={() => void runScan()} disabled={running} title="Download new candles and check every stock on this timeframe">
              <RefreshCw size={13} className={running ? "animate-spin" : ""} />Scan {cheatLabels[tf]}
            </Button>
            <Note className={cn("whitespace-normal sm:ml-auto", (state === "error" || error) && "text-failed")}>
              {running && job.data ? <><LoaderCircle size={12} className="animate-spin" />{job.data.step}{job.data.total > 1 && ` ${job.data.done}/${job.data.total}`}</>
                : state === "error" ? `Scan failed: ${job.data?.error}` : error ? `Could not read the results: ${error.message}`
                : summary && `${summary.loaded}/${summary.requested} stocks · last finished candle ${summary.lastBar} · scanned ${summary.generatedAt}`}
            </Note>
          </ToolbarRow>
          {running && job.data && <Progress done={job.data.done} total={job.data.total} className="rounded-none" />}
        </Toolbar>

        {view === "rates" && summaries.data?.length ? <Rates summaries={summaries.data} tf={tf} stop={stop} setStop={setStop} /> : !summary ? (
          <div className="empty-state min-h-[50vh] rounded-lg border border-border bg-card">
            {summaries.isPending ? <LoaderCircle className="animate-spin" size={24} /> : error ? <><TriangleAlert size={24} /><p>{error.message}</p></> : running ? <><LoaderCircle className="animate-spin" size={24} /><p>The scan is running. The first one on a timeframe downloads its whole history.</p></>
              : <><LineChart size={24} /><p>No {cheatLabels[tf]} scan yet.</p><Button variant="primary" onClick={() => void runScan()}>Scan {cheatLabels[tf]}</Button></>}
          </div>
        ) : (
          <>
            <section aria-label="Groups today" className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg border border-border bg-card px-4 py-3 sm:grid-cols-3 lg:flex lg:gap-x-10">
              {STATUSES.map(s => <Stat key={s} label={statusLabel(s, tf)} value={summary.groups[s]} />)}
            </section>
            <div className="grid gap-3 xl:grid-cols-[minmax(520px,0.95fr)_minmax(620px,1.05fr)]">
              <section aria-label={viewLabels[view][1]} className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card">
                <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
                  <SearchBox value={query} onChange={q => { setQuery(q); setPicked(null); }} placeholder={view === "today" ? "Stock or sector" : "Symbol"} label="Search" className="min-w-40 flex-1" />
                  {view === "today" && (
                    <select aria-label="Group" className={selectClass} value={status} onChange={e => { setStatus(e.target.value as Status | "ALL"); setPicked(null); }}>
                      <option value="ALL">All with a setup</option>{STATUSES.map(s => <option key={s} value={s}>{statusLabel(s, tf)}</option>)}
                    </select>
                  )}
                  {view === "signals" && <>
                    <select aria-label="Signal type" className={selectClass} value={type} onChange={e => { setType(e.target.value as SignalType); setPicked(null); }}>{SIGNAL_TYPES.map(t => <option key={t} value={t}>{t === "CHEAT (repeat)" ? "Cheat, later in a run" : t === "NEAR-MISS" ? "Near-miss" : t === "CHEAT" ? "Cheat" : "Breakout"}</option>)}</select>
                    {(["from", "to"] as const).map(k => (
                      <label key={k} className="flex items-center gap-1.5 text-xs text-muted-foreground">{k === "from" ? "From" : "To"}
                        <input type="date" className={selectClass} value={period[k]} min={summary.from} max={summary.to} onChange={e => { setPeriod({ ...period, [k]: e.target.value }); setPicked(null); }} />
                      </label>
                    ))}
                    <select aria-label="Stop" className={selectClass} value={stop} onChange={e => setStop(e.target.value as Stop)}>{STOPS.map(s => <option key={s} value={s}>Stop: {stopLabels[s].toLowerCase()}</option>)}</select>
                  </>}
                </div>

                {view === "today" && (
                  <Table heads={["Stock", "Status", "Close", "Trigger", "Pivot", "Volume", "Risk"]} empty={today.isPending ? "Loading…" : rows.length ? null : "No stock matches."}>
                    {rows.slice(0, MAX_ROWS).map(r => (
                      <tr key={r.symbol} onClick={() => setPicked({ symbol: r.symbol, at: r.signal_at })} aria-selected={r.symbol === sel.symbol} className={rowClass(r.symbol === sel.symbol)}>
                        <Symbol symbol={r.symbol} sub={r.sector} />
                        <td className="px-3 py-2"><Pill tone={statusTone[r.status]}>{statusLabel(r.status, tf)}</Pill>{r.signal && <span className="mt-0.5 block whitespace-nowrap text-[11px] text-muted-foreground">{r.signal === "CHEAT" ? "Cheat" : "Breakout"} {r.signal_at}</span>}</td>
                        <td className={td}>{money(r.close)}</td>
                        <td className={td}>{money(r.trigger)}<span className="block text-[11px] text-muted-foreground">{r.to_trigger_pct > 0 ? `${r.to_trigger_pct.toFixed(1)}% away` : "passed"}</span></td>
                        <td className={td}>{money(r.pivot)}</td>
                        <td className={td}>{r.volume_x == null ? "—" : `${r.volume_x.toFixed(2)}x`}</td>
                        <td className={td} title="To the trigger candle's low, or the handle low before a trigger">{pct(r.risk_trigger_low_pct ?? r.risk_handle_low_pct)}</td>
                      </tr>
                    ))}
                  </Table>
                )}
                {view === "signals" && <>
                  {signals.data && (
                    <div className="flex flex-wrap gap-x-6 gap-y-2 border-b border-border px-3 py-2.5">
                      <Stat label="Signals" value={signals.data.total} sub={`${signals.data.finished} finished`} />
                      <Stat label={`Worked (+${summary.workedGainPct}%)`} value={pct(signals.data.finished ? (signals.data.worked / signals.data.finished) * 100 : null, 0)} />
                      {signals.data.rates.map(r => <Stat key={r.target} label={`${r.target}R win rate`} value={pct(r.win)} sub={`avg ${inR(r.avg)}`} />)}
                    </div>
                  )}
                  <Table heads={["Date", "Stock", "Close", "Result", "Best gain", "Lowest after", ...summary.targets.map(t => `${t}R`)]}
                    empty={signals.isPending ? "Loading…" : signals.data?.rows.length ? null : "No signals in this period."}>
                    {signals.data?.rows.map(s => (
                      <tr key={`${s.symbol}${s.at}`} onClick={() => setPicked({ symbol: s.symbol, at: s.at })} className={rowClass(s.symbol === sel.symbol && s.at === sel.at)} title={s.failed_rules || undefined}>
                        <td className={cn(td, "whitespace-nowrap")}>{s.at}</td>
                        <Symbol symbol={s.symbol} sub={s.failed_rules || (s.at_circuit ? "Closed at the circuit" : undefined)} />
                        <td className={td}>{money(s.close)}</td>
                        <td className="px-3 py-2"><Pill tone={resultTone[s.result]}>{resultLabel[s.result]}</Pill></td>
                        <td className={td} title={s.max_high_at ? `High ${price(s.max_high)} on ${s.max_high_at}` : undefined}>{pct(s.max_gain_pct)}</td>
                        <td className={td} title={s.min_low_at ?? undefined}>{price(s.min_low)}</td>
                        {summary.targets.map(t => { const r = s[`${t}r_${stop}`]; return <td key={t} className={cn(td, r != null && upDown(r))}>{inR(r)}</td>; })}
                      </tr>
                    ))}
                  </Table>
                  {signals.data && signals.data.total > signals.data.rows.length && <p className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">The newest {signals.data.rows.length} of {signals.data.total.toLocaleString("en-IN")} are listed. The figures above cover all of them, and the Excel file lists them all.</p>}
                </>}
                {view === "stocks" && <Stocks rows={stocks.data} query={query} targets={summary.targets} selected={sel.symbol} onPick={symbol => setPicked({ symbol, at: null })} />}
              </section>
              <Detail row={selected} tf={tf} summary={summary} at={sel.at} />
            </div>
          </>
        )}
      </AppMain>
      <AppFooter>Candles: Yahoo Finance, can be delayed. Only finished candles count. Rules and numbers: cheat-entry/config.yaml. Excel and HTML reports: cheat-entry/output. Mechanical rules for education and paper trading, not financial advice.</AppFooter>
    </div>
  );
}

const SORTS = { signals: "Most signals", worked_pct: "Highest worked %", avg_max_gain_pct: "Highest average gain" } as const;
function Stocks({ rows, query, targets, selected, onPick }: { rows: StockRow[] | undefined; query: string; targets: number[]; selected: string; onPick: (symbol: string) => void }) {
  const [type, setType] = useState<StockRow["type"]>("CHEAT"), [sort, setSort] = useState<keyof typeof SORTS>("signals"), q = query.trim().toUpperCase();
  const list = (rows ?? []).filter(r => r.type === type && r.symbol.includes(q)).sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1) || b.finished - a.finished);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <Segmented value={type} options={["CHEAT", "BREAKOUT"] as const} label="Signal type" onChange={setType} render={t => (t === "CHEAT" ? "Cheat" : "Breakout")} />
        <select aria-label="Sort by" className={selectClass} value={sort} onChange={e => setSort(e.target.value as keyof typeof SORTS)}>{Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <Note className="whitespace-normal">{list.length} stocks{list.length > MAX_ROWS && `, first ${MAX_ROWS} listed`}. Most have few signals, so one stock&apos;s win rate says little.</Note>
      </div>
      <Table heads={["Stock", "Signals", "Worked", "Failed", "Avg. best gain", ...targets.map(t => `${t}R win rate`)]} empty={!rows ? "Loading…" : list.length ? null : "No stock matches."}>
        {list.slice(0, MAX_ROWS).map(r => (
          <tr key={r.symbol} onClick={() => onPick(r.symbol)} className={rowClass(r.symbol === selected)}>
            <Symbol symbol={r.symbol} />
            <td className={td}>{r.signals}</td><td className={td}>{pct(r.worked_pct, 0)}</td><td className={td}>{pct(r.failed_pct, 0)}</td><td className={td}>{pct(r.avg_max_gain_pct)}</td>
            {targets.map(t => <td key={t} className={td}>{pct(r[`win_${t}r`], 0)}</td>)}
          </tr>
        ))}
      </Table>
    </>
  );
}

function Detail({ row, tf, summary, at }: { row: TodayRow | null; tf: CheatTimeframe; summary: Summary; at: string | null }) {
  const symbol = row?.symbol ?? "";
  const chart = useQuery({ queryKey: ["cheat", "chart", tf, symbol, at], queryFn: () => loadCheatChart({ data: { timeframe: tf, symbol, at } }), retry: false, enabled: !!symbol });
  if (!row) return <section className="rounded-lg border border-border bg-card"><div className="empty-state"><LineChart size={20} /><p>Pick a stock to see its chart and levels.</p></div></section>;
  return (
    <div className="min-w-0 space-y-3">
      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-2.5">
          <b className="font-mono text-lg font-semibold">{row.symbol}</b>
          <span className="min-w-0 truncate text-xs text-muted-foreground">{row.name} · {row.sector}</span>
          <span className="ml-auto text-xs text-muted-foreground">{row.bar_at} · close <b className="font-mono text-sm text-foreground">{money(row.close)}</b></span>
        </div>
        {chart.data ? <div className="p-2"><CheatChart key={`${tf}${symbol}`} bars={chart.data} row={row} handleBars={summary.handleBars} focus={at} /></div>
          : <div className="empty-state h-[380px]">{chart.isPending ? <LoaderCircle className="animate-spin" size={18} /> : <p>{chart.error ? `Could not load this chart: ${chart.error.message}` : "No chart for this stock."}</p>}</div>}
        {at && <p className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">The vertical line marks the signal of {at}, with the handle and pivot it was judged by.</p>}
        <CheatLegend />
      </section>
      <Panel title={`Levels after the last candle (${row.bar_at})`} aside={<Pill tone={statusTone[row.status]}>{statusLabel(row.status, tf)}</Pill>}>
        <Metrics items={[
          ["Trigger price (close above)", `${money(row.trigger)}${row.to_trigger_pct > 0 ? `, ${row.to_trigger_pct.toFixed(1)}% away` : ""}`], ["Pivot", `${money(row.pivot)} on ${row.pivot_at}`],
          ["Handle", `${money(row.handle_low)} to ${money(row.handle_top)}`], ["Volume, last candle", row.volume_x == null ? "Not available" : `${row.volume_x.toFixed(2)}x average`],
          ["Stop at the trigger candle's low", row.trigger_low == null ? "Set when it triggers" : `${money(row.trigger_low)} (${pct(row.risk_trigger_low_pct)} risk)`], ["Stop at the handle low", `${money(row.handle_low)} (${pct(row.risk_handle_low_pct)} risk)`],
          ["EMA 21", money(row.ema21)], ["EMA 50", money(row.ema50)],
        ]} />
        {row.note && <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">{row.note.charAt(0).toUpperCase() + row.note.slice(1)}</p>}
      </Panel>
    </div>
  );
}

const COMPARISON = "Any strong close";
function Rates({ summaries, tf, stop, setStop }: { summaries: Summary[]; tf: CheatTimeframe; stop: Stop; setStop: (s: Stop) => void }) {
  const targets = summaries[0]!.targets, stopName = stop === "tl" ? "trigger low" : "handle low", one = summaries.find(s => s.timeframe === tf);
  const heads = (lead: string) => [lead, "Signals", "Worked", "Avg. risk", ...targets.flatMap(t => [`${t}R win rate`, "Avg."])];
  const line = (key: string, label: ReactNode, r: Summary["winRates"][number], faint = false) => (
    <tr key={key} className={cn("border-t border-border", faint && "text-muted-foreground")}>
      <td className="whitespace-nowrap px-3 py-2 font-medium">{label}</td><td className={td}>{r.signals.toLocaleString("en-IN")}</td><td className={td}>{pct(r.worked_pct)}</td><td className={td}>{pct(r.avg_risk_pct)}</td>
      {targets.flatMap(t => { const avg = r[`avg_${t}r`]; return [<td key={`${t}w`} className={cn(td, "border-l border-border")}>{pct(r[`win_${t}r`])}</td>, <td key={`${t}a`} className={cn(td, avg != null && !faint && upDown(avg))}>{inR(avg)}</td>]; })}
    </tr>
  );
  const pick = (s: Summary, group: string) => s.winRates.find(r => r.group === group && r.stop === stopName)!;
  return (
    <div className="space-y-3">
      <Panel title="Cheat signals on every timeframe" aside={<Segmented value={stop} options={STOPS} label="Stop" onChange={setStop} render={s => `Stop: ${stopLabels[s].toLowerCase()}`} />}>
        <Table heads={heads("Timeframe")} empty={null}>
          {summaries.flatMap(s => [
            line(s.timeframe, <>{cheatLabels[s.timeframe]}<span className="block text-[11px] font-normal text-muted-foreground">{s.from} to {s.to}, held {s.hold}</span></>, pick(s, "CHEAT")),
            line(`${s.timeframe}c`, <span className="pl-3 font-normal">Any strong close</span>, pick(s, COMPARISON), true),
          ])}
        </Table>
      </Panel>
      {one && (
        <Panel title={`Every signal type, ${cheatLabels[tf]}`} aside={`${one.from} to ${one.to}`}>
          <Table heads={heads("Signal")} empty={null}>{[...new Set(one.winRates.map(r => r.group))].map(g => line(g, g, pick(one, g), g === COMPARISON))}</Table>
        </Panel>
      )}
      <div className="flex gap-3 rounded-md border border-watch/30 bg-watch/10 p-3">
        <TriangleAlert size={16} className="mt-0.5 shrink-0 text-watch" />
        <div className="max-w-4xl space-y-1 text-xs text-muted-foreground">
          <b className="block font-semibold text-foreground">How to read this</b>
          <p>Entry is the signal candle&apos;s close. A win is a trade that reached the target before the stop; one that reached neither in time is not a win. The average is after costs and includes those trades at their closing price.</p>
          <p>&ldquo;Any strong close&rdquo; is random candles of the same stocks that merely closed in the top 40% of their range. The stock list is today&apos;s list of strong stocks, which flatters every past result, so judge the cheat rules by how far they beat that line.</p>
        </div>
      </div>
    </div>
  );
}
