import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDownRight, ArrowUpRight, BarChart3, BookOpen, Boxes, Hourglass, LoaderCircle, RefreshCw, TriangleAlert, Wallet, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppFooter, AppHeader, AppMain } from "@/components/AppShell";
import { Field, Note, SearchBox, Segmented as Seg, Stat, Toolbar, ToolbarRow, selectClass } from "@/components/controls";
import { FilterDots, OutcomeBadge, td, th, upDown } from "@/components/base-scanner/common";
import { Journal, RiskPanel, Stats, type JournalEntry } from "@/components/base-scanner/panels";
import { SetupDetail } from "@/components/base-scanner/SetupDetail";
import { useLocalList, useLocalState } from "@/hooks/use-local-state";
import { money, signed, tradingWindow } from "@/lib/base-scanner/display";
import { DEFAULT_RISK, positionSize } from "@/lib/base-scanner/risk";
import { loadChart, scanMarket } from "@/lib/base-scanner/scan.functions";
import { PATTERNS, TIMEFRAMES, barLabel, patternLabels, patternShort, sessionNoun, timeframeLabels, trendLineLabel, type ChartData, type ScanResult, type Setup, type Timeframe } from "@/lib/base-scanner/types";
import { cn } from "@/lib/utils";

// Base scanner: flat bases, tight consolidations and flags, long and short, on 1-min to weekly
// charts. Scans the shared stock list (src/data/nse-stocks.csv), so a Screener sync
// updates it too. Rules live in src/lib/base-scanner/engine.ts.

export const Route = createFileRoute("/base-scanner")({
  head: () => ({ meta: [{ title: "Base scanner · NSE Sector Charts" }, { name: "description", content: "Flat base, tight consolidation and flag setups on NSE charts from 1-minute to weekly, long and short." }] }),
  component: BaseScanner,
});

const VIEWS = ["setups", "stats", "journal", "risk"] as const;
type View = (typeof VIEWS)[number];
const VIEW_LABEL: Record<View, string> = { setups: "Setups", stats: "Stats", journal: "Journal", risk: "Risk & rules" };
const VIEW_ICON = { setups: Boxes, stats: BarChart3, journal: BookOpen, risk: Wallet } as const;
const LISTS = ["FORMING", "BREAKOUT"] as const;
type List = (typeof LISTS)[number];
const WINDOW_DOT = { positive: "bg-positive", failed: "bg-failed", watch: "bg-watch", neutral: "bg-muted-foreground" } as const;
// Auto-refresh while NSE is open: 1-min every 2 minutes (a full download of the list
// takes a while, and Yahoo rate-limits), slower charts less often.
const MIN = 60 * 1000;
const REFRESH_MS: Record<Timeframe, number> = { "1m": 2 * MIN, "5m": 5 * MIN, "10m": 5 * MIN, "30m": 10 * MIN, "1h": 15 * MIN, "2h": 30 * MIN, "4h": 30 * MIN, "1d": 30 * MIN, "1wk": 60 * MIN };

function BaseScanner() {
  const runScan = useServerFn(scanMarket), runChart = useServerFn(loadChart);
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("Loading bars from Yahoo Finance…");
  const [offset, setOffset] = useState(0);
  const [view, setView] = useState<View>("setups");
  const [list, setList] = useState<List>("FORMING");
  const [phase, setPhase] = useState(() => tradingWindow());
  const [auto, setAuto] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [charts, setCharts] = useState<Record<string, ChartData>>({});
  const [chartState, setChartState] = useState<"idle" | "loading" | "error">("idle");
  const [topHeight, setTopHeight] = useState(0); // stock line + chart, so the list matches it on wide screens
  const [filters, setFilters] = useState({ q: "", pattern: "ALL", direction: "ALL", grade: "ALL" });
  const [risk, setRisk] = useLocalState("base-risk", DEFAULT_RISK);
  const [journal, setJournal] = useLocalList<JournalEntry>("base-journal");
  const request = useRef(0);

  async function refresh(tf = timeframe, sessionOffset = offset, force = false) {
    const id = ++request.current;
    setState(s => (s === "ready" && result?.timeframe === tf ? "ready" : "loading"));
    setMessage(`${force ? "Downloading fresh" : "Loading"} ${timeframeLabels[tf]} bars from Yahoo Finance…`);
    try {
      const r = await runScan({ data: { timeframe: tf, sessionOffset, refresh: force } });
      if (id !== request.current) return;
      setResult(r); setState("ready"); setCharts({});
      setMessage(`${r.loaded}/${r.requested} stocks · ${timeframeLabels[tf]} bars to ${tf === "1d" || tf === "1wk" ? r.asOf.slice(0, 10) : `${r.asOf.slice(11)} IST on ${r.session}`}`);
    } catch (e) {
      if (id !== request.current) return;
      setState("error"); setMessage(e instanceof Error ? e.message : "Yahoo Finance is unavailable");
    }
  }
  useEffect(() => { void refresh("5m", 0); /* first load */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const refreshRef = useRef(refresh); refreshRef.current = refresh;
  useEffect(() => {
    const clock = setInterval(() => setPhase(tradingWindow()), 30 * 1000);
    const poll = setInterval(() => { if (auto && offset === 0 && tradingWindow().open) void refreshRef.current(timeframe, 0, true); }, REFRESH_MS[timeframe]);
    return () => { clearInterval(clock); clearInterval(poll); };
  }, [auto, offset, timeframe]);

  const rows = useMemo(() => {
    const source = list === "FORMING" ? result?.forming ?? [] : result?.breakouts ?? [];
    return source.filter(s =>
      (filters.pattern === "ALL" || s.pattern === filters.pattern) &&
      (filters.direction === "ALL" || s.direction === filters.direction) &&
      (filters.grade === "ALL" || (filters.grade === "A" ? s.grade === "A" : s.grade !== "C")) &&
      `${s.symbol} ${s.name} ${s.sector}`.toLowerCase().includes(filters.q.toLowerCase()));
  }, [result, list, filters]);
  const all = useMemo(() => [...(result?.forming ?? []), ...(result?.breakouts ?? [])], [result]);
  const selected = all.find(s => s.id === selectedId) ?? rows[0] ?? null;
  const symbol = selected?.symbol ?? null, stock = result?.stocks.find(s => s.symbol === symbol);

  // ↑ / ↓ move through the list (and so the chart), unless you are typing in a field.
  const listRef = useRef<HTMLDivElement>(null);
  const stepRef = useRef<(by: number) => void>(() => {});
  stepRef.current = (by: number) => {
    if (!rows.length) return;
    const at = rows.findIndex(s => s.id === selected?.id);
    const next = rows[at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + by))]!;
    setSelectedId(next.id);
    // Keep the row visible by scrolling the list box only: scrollIntoView would also scroll the page.
    requestAnimationFrame(() => {
      const box = listRef.current, row = box?.querySelector<HTMLElement>(`[data-setup="${CSS.escape(next.id)}"]`);
      if (!box || !row) return;
      const b = box.getBoundingClientRect(), r = row.getBoundingClientRect(), head = box.querySelector("thead")?.getBoundingClientRect().height ?? 0;
      if (r.top < b.top + head) box.scrollTop -= b.top + head - r.top;
      else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
    });
  };
  useEffect(() => {
    if (view !== "setups") return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName))) return;
      e.preventDefault();
      stepRef.current(e.key === "ArrowDown" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view]);

  useEffect(() => {
    if (!symbol || !result || charts[symbol]) return;
    let live = true;
    setChartState("loading");
    runChart({ data: { symbol, timeframe: result.timeframe, session: result.session } })
      .then(c => { if (live) { setCharts(m => ({ ...m, [symbol]: c })); setChartState("idle"); } })
      .catch(() => live && setChartState("error"));
    return () => { live = false; };
  }, [symbol, result, charts, runChart]);

  const switchTimeframe = (tf: Timeframe) => { if (tf === timeframe) return; setTimeframe(tf); setOffset(0); setSelectedId(null); void refresh(tf, 0); };
  const addToJournal = (s: Setup) => {
    const size = positionSize(risk, s.entry, s.stop);
    setJournal(j => [{ id: crypto.randomUUID(), date: s.session, time: s.kind === "BREAKOUT" ? s.time : "", symbol: s.symbol, strategy: s.pattern, direction: s.direction, entry: s.entry, stop: s.stop, target: s.target, qty: size.qty, exit: null, reason: `${timeframeLabels[s.timeframe]} ${patternLabels[s.pattern]}: ${s.evidence[0] ?? ""}`, notes: "" }, ...j]);
    setView("journal");
  };

  const b = result?.breakouts ?? [];
  // Where breakouts are listed from: this session (same-day) or the last few sessions / weeks (swing).
  const breakoutSpan = !result || result.breakoutSessions <= 1 ? "this session" : `last ${result.breakoutSessions} ${sessionNoun(result.timeframe, true)}`;
  const nifty = result?.market[0];
  const busy = state === "loading";
  const indices = result?.market.map(m => (
    <span key={m.symbol} className="flex items-center gap-1">{m.name} <b className={cn("font-mono", upDown(m.changePct))}>{signed(m.changePct)}</b>{m.aboveVwap ? "above" : "below"} {trendLineLabel(result.timeframe)}</span>
  ));

  return (
    <div className="min-h-screen">
      <AppHeader page="/base-scanner" extra={indices} />

      <AppMain title="Base scanner">
        <Toolbar label="Scanner controls">
          <ToolbarRow>
            <Field label="Timeframe"><Seg value={timeframe} options={TIMEFRAMES} label="Timeframe" render={v => timeframeLabels[v]} onChange={switchTimeframe} /></Field>
            <Field label={timeframe === "1wk" ? "Week" : "Session"}>
              <select aria-label={timeframe === "1wk" ? "Week" : "Session"} className={selectClass} value={offset}
                onChange={e => { const o = Number(e.target.value); setOffset(o); setSelectedId(null); void refresh(timeframe, o); }}>
                {[...(result?.sessions ?? [])].reverse().slice(0, 8).map((d, i) => { const name = result?.timeframe === "1wk" ? `Week of ${d}` : d; return <option key={d} value={i}>{i === 0 ? `${name} (latest)` : name}</option>; })}
              </select>
            </Field>
            <div className="flex h-8 items-center gap-3">
              <Button size="sm" variant="outline" onClick={() => refresh(timeframe, offset, true)} disabled={busy}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Re-scan during market hours"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />Auto</label>
            </div>
            <div className="flex w-full flex-col gap-1 sm:ml-auto sm:w-auto sm:items-end">
              <Note>{busy && <LoaderCircle size={12} className="animate-spin" />}{message}</Note>
              <Note><i className={cn("size-2 rounded-full", WINDOW_DOT[phase.tone as keyof typeof WINDOW_DOT] ?? "bg-muted-foreground")} />{phase.label}</Note>
            </div>
          </ToolbarRow>
          <ToolbarRow>
            <Field label="Show">
              <Seg value={view} options={VIEWS} label="Base scanner section" onChange={setView}
                render={v => { const Icon = VIEW_ICON[v]; return <><Icon size={13} />{VIEW_LABEL[v]}</>; }} />
            </Field>
          </ToolbarRow>
        </Toolbar>

        {state === "loading" && (!result || result.timeframe !== timeframe) ? (
          <div className="empty-state min-h-[50vh] rounded-lg border border-border bg-card"><LoaderCircle className="animate-spin" size={24} /><p>{message}</p><p>The whole stock list is fetched in batches; the first load can take a minute or two.</p></div>
        ) : state === "error" && !result ? (
          <div className="empty-state min-h-[50vh] rounded-lg border border-border bg-card"><TriangleAlert size={24} /><p>{message}</p><Button variant="primary" onClick={() => refresh(timeframe, offset, true)}>Try again</Button></div>
        ) : result && (
          <>
            {view === "setups" && (
              <>
                {/* Summary, laid out like the Sector overview's market breadth card */}
                <section aria-label="Scan summary" className="flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3 xl:flex-row xl:items-center">
                  <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6 xl:flex xl:gap-x-8">
                    <Stat label="Forming now" value={result.forming.length} />
                    <Stat label="Grade A forming" value={result.forming.filter(s => s.grade === "A").length} />
                    <Stat label={`Breakouts · ${breakoutSpan}`} value={b.length} />
                    <Stat label="Volume-confirmed" value={b.filter(s => s.volumeConfirmed).length} />
                    <Stat label="Target hit" value={b.filter(s => s.outcome === "TARGET").length} className="text-positive" />
                    <Stat label="Stopped out" value={b.filter(s => s.outcome === "STOP").length} className="text-failed" />
                  </div>
                  {nifty && (
                    <p className="text-xs text-muted-foreground xl:ml-auto xl:max-w-[360px] xl:text-right">
                      Nifty is {nifty.changePct >= 0 ? "up" : "down"} {Math.abs(nifty.changePct)}%{result.timeframe === "1wk" ? " this week" : ""} and {nifty.aboveVwap ? "above" : "below"} {result.swing ? `its ${timeframeLabels[result.timeframe]} 21 EMA` : "VWAP"}:{" "}
                      <b className={cn("font-medium", nifty.bias === "LONG" ? "text-positive" : nifty.bias === "SHORT" ? "text-failed" : "text-foreground")}>{nifty.bias === "LONG" ? "breakouts favoured" : nifty.bias === "SHORT" ? "breakdowns favoured" : "mixed market"}</b>
                    </p>
                  )}
                </section>

                <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
                  <section aria-label="Setups" style={topHeight ? ({ "--list-h": `${topHeight}px` } as React.CSSProperties) : undefined} className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card xl:h-[var(--list-h)] xl:self-start">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
                      <Seg value={list} options={LISTS} label="Setup list" onChange={v => { setList(v); setSelectedId(null); }}
                        render={v => v === "FORMING" ? <><Hourglass size={13} />Forming ({result.forming.length})</> : <><Zap size={13} />Breakouts ({result.breakouts.length})</>} />
                      <Note>{rows.length} shown · {timeframeLabels[result.timeframe]}</Note>
                    </div>
                    <div className="flex flex-wrap gap-2 border-b border-border p-3">
                      <SearchBox value={filters.q} onChange={q => setFilters({ ...filters, q })} placeholder="Stock or sector" label="Search setups" className="min-w-40 flex-1" />
                      <select aria-label="Pattern" className={selectClass} value={filters.pattern} onChange={e => setFilters({ ...filters, pattern: e.target.value })}>
                        <option value="ALL">All patterns</option>{PATTERNS.map(p => <option key={p} value={p}>{patternLabels[p]}</option>)}
                      </select>
                      <select aria-label="Side" className={selectClass} value={filters.direction} onChange={e => setFilters({ ...filters, direction: e.target.value })}>
                        <option value="ALL">Long + short</option><option value="LONG">Long only</option><option value="SHORT">Short only</option>
                      </select>
                      <select aria-label="Grade" className={selectClass} value={filters.grade} onChange={e => setFilters({ ...filters, grade: e.target.value })}>
                        <option value="A">Grade A</option><option value="AB">Grade A + B</option><option value="ALL">All grades</option>
                      </select>
                    </div>
                    <div ref={listRef} className="thin-scrollbar max-h-[480px] overflow-auto xl:max-h-none xl:min-h-0 xl:flex-1">
                      <table className="w-full text-xs">
                        <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
                          {list === "FORMING"
                            ? <tr>{["Stock / setup", "Grade", "Score"].map(h => <th key={h} className={th}>{h}</th>)}</tr>
                            : <tr>{[result.swing ? "Bar" : "Time", "Stock / setup", "Entry", "Stop / target", "Qty", "Grade", "Status"].map(h => <th key={h} className={th}>{h}</th>)}</tr>}
                        </thead>
                        <tbody>
                          {rows.length === 0 && (
                            <tr><td colSpan={list === "FORMING" ? 3 : 7} className="px-3 py-10 text-center text-muted-foreground">
                              {(list === "FORMING" ? result.forming : result.breakouts).length ? `Nothing matches these filters.${filters.grade === "ALL" ? "" : " Try “All grades”."}` : list === "FORMING" ? (result.sessionComplete ? "No bases at the close. Forming bases show up during market hours." : "No bases forming right now.") : `No breakouts in the ${breakoutSpan === "this session" ? "session" : breakoutSpan} yet.`}
                            </td></tr>
                          )}
                          {rows.map(s => {
                            const qty = positionSize(risk, s.entry, s.stop).qty, on = s.id === selected?.id;
                            const name = (
                              <td className="px-3 py-2">
                                <b className="flex items-center gap-1 font-mono font-semibold">{s.direction === "LONG" ? <ArrowUpRight size={14} className="text-positive" /> : <ArrowDownRight size={14} className="text-failed" />}{s.symbol}</b>
                                <span className="mt-0.5 block text-[11px] text-muted-foreground">{patternShort[s.pattern]} · {s.zone.bars} bars · {s.direction === "LONG" ? "long" : "short"}</span>
                              </td>
                            );
                            const stopTarget = <td className={td}><span className="block text-failed">{money(s.stop)}</span><span className="block text-positive">{money(s.target)}</span></td>;
                            const grade = <td className={td}><span className="flex flex-col gap-1"><b className="font-medium">{s.grade}</b><FilterDots filters={s.filters} /></span></td>;
                            return (
                              <tr key={s.id} data-setup={s.id} onClick={() => setSelectedId(s.id)} aria-selected={on} className={cn("cursor-pointer border-t border-border hover:bg-accent", on && "bg-primary/5")}>
                                {list === "FORMING" ? (
                                  <>{name}{grade}<td className={td}>{s.score}</td></>
                                ) : (
                                  <><td className={cn(td, "whitespace-nowrap")}>{barLabel(s.timeframe, `${s.session} ${s.time}`)}</td>{name}<td className={td}>{money(s.entry)}</td>{stopTarget}<td className={td}>{qty.toLocaleString("en-IN")}</td>{grade}<td className={td}><OutcomeBadge outcome={s.outcome} r={s.resultR} /></td></>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-auto border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
                      Grade A: no filter failed (one caution allowed). B: one failed. C: two or more. Dots: market, sector, RS, volume, breakout force, not extended, stop room, timing, room, liquidity, circuit. ↑ ↓ move through the list.
                    </p>
                  </section>
                  <SetupDetail stock={stock} setup={selected} setups={all} chart={symbol ? charts[symbol] : undefined} chartState={chartState} risk={risk} onSelect={s => { setSelectedId(s.id); setList(s.kind); }} onJournal={addToJournal} onTopHeight={setTopHeight}
                    nav={{ at: rows.findIndex(s => s.id === selected?.id), total: rows.length, onStep: by => stepRef.current(by) }} />
                </div>
              </>
            )}
            {view === "stats" && <Stats stats={result.stats} sessions={result.statsSessions} timeframe={result.timeframe} />}
            {view === "journal" && <Journal entries={journal} setEntries={setJournal} />}
            {view === "risk" && <RiskPanel risk={risk} setRisk={setRisk} />}
          </>
        )}
      </AppMain>
      <AppFooter>Bars: Yahoo Finance (.NS tickers), can be delayed. Stocks: the shared stock list (updated by Sync from Screener). Setups are mechanical rules for education and paper trading, not financial advice.</AppFooter>
    </div>
  );
}
