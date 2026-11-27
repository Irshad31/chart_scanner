import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Activity, ArrowDownRight, CandlestickChart, ArrowUpRight, BarChart3, BookOpen, Boxes, Crosshair, Hourglass, LayoutList, LoaderCircle, RefreshCw, Search, ShieldCheck, Target, TriangleAlert, Wallet, X, Zap } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { FilterDots, OutcomeBadge } from "@/components/common";
import { Journal, RiskPanel, Stats, type JournalEntry } from "@/components/panels";
import { SetupDetail } from "@/components/SetupDetail";
import { Sectors } from "@/components/Sectors";
import { useLocalList, useLocalState } from "@/hooks/use-local-state";
import { marketPhase, money, signed } from "@/lib/display";
import { DEFAULT_RISK, positionSize } from "@/lib/intraday/risk";
import { loadChart, scanMarket } from "@/lib/intraday/scan.functions";
import { PATTERNS, TIMEFRAMES, patternLabels, patternShort, timeframeLabels, type ChartData, type ScanResult, type Setup, type Timeframe } from "@/lib/intraday/types";

export const Route = createFileRoute("/")({
  head: () => ({ meta: [{ title: "NSE Intraday Base Scanner" }, { name: "description", content: "Flat base and tight consolidation setups on 1-minute and 5-minute NSE charts, long and short." }] }),
  component: Index,
});

type View = "setups" | "sectors" | "stats" | "journal" | "risk";
// Auto-refresh while NSE is open: 1-min every 2 minutes (a full ~550-stock
// download takes a while, and Yahoo rate-limits), 5-min every 5 minutes.
const REFRESH_MS: Record<Timeframe, number> = { "1m": 2 * 60 * 1000, "5m": 5 * 60 * 1000 };

function Index() {
  const runScan = useServerFn(scanMarket), runChart = useServerFn(loadChart);
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("Loading bars from Yahoo Finance…");
  const [offset, setOffset] = useState(0);
  const [view, setView] = useState<View>("setups");
  const [list, setList] = useState<"FORMING" | "BREAKOUT">("FORMING");
  const [phase, setPhase] = useState(() => marketPhase());
  const [auto, setAuto] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [charts, setCharts] = useState<Record<string, ChartData>>({});
  const [chartState, setChartState] = useState<"idle" | "loading" | "error">("idle");
  const [filters, setFilters] = useState({ q: "", pattern: "ALL", direction: "ALL", grade: "AB", sector: "" });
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
      setMessage(`${r.loaded}/${r.requested} stocks · ${timeframeLabels[tf]} bars to ${r.asOf.slice(11)} IST on ${r.session}`);
    } catch (e) {
      if (id !== request.current) return;
      setState("error"); setMessage(e instanceof Error ? e.message : "Yahoo Finance is unavailable");
    }
  }
  useEffect(() => { void refresh("5m", 0); /* first load */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const refreshRef = useRef(refresh); refreshRef.current = refresh;
  useEffect(() => {
    const clock = setInterval(() => setPhase(marketPhase()), 30 * 1000);
    const poll = setInterval(() => { if (auto && offset === 0 && marketPhase().open) void refreshRef.current(timeframe, 0, true); }, REFRESH_MS[timeframe]);
    return () => { clearInterval(clock); clearInterval(poll); };
  }, [auto, offset, timeframe]);

  const rows = useMemo(() => {
    const source = list === "FORMING" ? result?.forming ?? [] : result?.breakouts ?? [];
    return source.filter(s =>
      (filters.pattern === "ALL" || s.pattern === filters.pattern) &&
      (filters.direction === "ALL" || s.direction === filters.direction) &&
      (filters.grade === "ALL" || (filters.grade === "A" ? s.grade === "A" : s.grade !== "C")) &&
      (!filters.sector || (s.sector || "Other") === filters.sector) &&
      `${s.symbol} ${s.name} ${s.sector}`.toLowerCase().includes(filters.q.toLowerCase()));
  }, [result, list, filters]);
  const all = useMemo(() => [...(result?.forming ?? []), ...(result?.breakouts ?? [])], [result]);
  const selected = all.find(s => s.id === selectedId) ?? rows[0] ?? null;
  const symbol = selected?.symbol ?? null, stock = result?.stocks.find(s => s.symbol === symbol);

  useEffect(() => {
    if (!symbol || !result || charts[symbol]) return;
    let live = true;
    setChartState("loading");
    runChart({ data: { symbol, timeframe: result.timeframe, session: result.session } })
      .then(c => { if (live) { setCharts(m => ({ ...m, [symbol]: c })); setChartState("idle"); } })
      .catch(() => live && setChartState("error"));
    return () => { live = false; };
  }, [symbol, result, charts, runChart]);

  // From the Sectors tab: show every setup in that sector, whatever its grade.
  const pickSector = (sector: string) => {
    setFilters(f => ({ ...f, sector, grade: "ALL" }));
    setSelectedId(null);
    const inForming = result?.forming.some(x => (x.sector || "Other") === sector), inBreakouts = result?.breakouts.some(x => (x.sector || "Other") === sector);
    if (!inForming && inBreakouts) setList("BREAKOUT"); else if (inForming && !inBreakouts) setList("FORMING");
    setView("setups");
  };
  const switchTimeframe = (tf: Timeframe) => { if (tf === timeframe) return; setTimeframe(tf); setOffset(0); setSelectedId(null); void refresh(tf, 0); };
  const addToJournal = (s: Setup) => {
    const size = positionSize(risk, s.entry, s.stop);
    setJournal(j => [{ id: crypto.randomUUID(), date: s.session, time: s.kind === "BREAKOUT" ? s.time : "", symbol: s.symbol, strategy: s.pattern, direction: s.direction, entry: s.entry, stop: s.stop, target: s.target, qty: size.qty, exit: null, reason: `${timeframeLabels[s.timeframe]} ${patternLabels[s.pattern]}: ${s.evidence[0] ?? ""}`, notes: "" }, ...j]);
    setView("journal");
  };

  const b = result?.breakouts ?? [];
  const kpis: Array<[string, string | number, typeof Activity, string?]> = [
    ["Forming now", result?.forming.length ?? 0, Hourglass],
    ["Grade A forming", result?.forming.filter(s => s.grade === "A").length ?? 0, ShieldCheck],
    ["Breakouts this session", b.length, Zap],
    ["Volume-confirmed", b.filter(s => s.volumeConfirmed).length, Activity],
    ["Target hit", b.filter(s => s.outcome === "TARGET").length, Target, "up"],
    ["Stopped out", b.filter(s => s.outcome === "STOP").length, TriangleAlert, "down"],
  ];
  const nav: Array<[View, string, typeof Activity]> = [["setups", "Setups", Boxes], ["sectors", "Sectors", LayoutList], ["stats", "Stats", BarChart3], ["journal", "Journal", BookOpen], ["risk", "Risk & rules", Wallet]];

  return (
    <div className="min-h-screen">
      <header className="app-header">
        <div className="brand-mark"><Boxes size={17} /></div>
        <div><b>NSE Intraday Base Scanner</b><span>Flat base · tight consolidation</span></div>
        <nav>{nav.map(([v, label, Icon]) => <Button key={v} size="sm" variant={view === v ? "active" : "ghost"} onClick={() => setView(v)}><Icon size={14} />{label}</Button>)}<Button asChild size="sm" variant="ghost"><Link to="/sector-charts"><CandlestickChart size={14} />Sector charts</Link></Button></nav>
        <div className="market-pill">
          {result?.market.map(m => (
            <span key={m.symbol} className="hidden items-center gap-1 lg:flex">{m.name} <b className={m.changePct >= 0 ? "up" : "down"}>{signed(m.changePct)}</b><small>{m.aboveVwap ? "above" : "below"} VWAP</small></span>
          ))}
          <i className={phase.tone === "positive" ? "!bg-positive" : phase.tone === "failed" ? "!bg-failed" : ""} />{phase.label}
        </div>
        <ThemeToggle />
      </header>

      <main className="app-main">
        <div className="page-heading">
          <div>
            <p className="eyebrow">FLAT BASE · TIGHT CONSOLIDATION · LONG &amp; SHORT</p>
            <h1>Intraday base scanner</h1>
            <p>{result?.market[0] ? <>Nifty is {result.market[0].changePct >= 0 ? "up" : "down"} {Math.abs(result.market[0].changePct)}% and {result.market[0].aboveVwap ? "above" : "below"} VWAP: <b className={result.market[0].bias === "LONG" ? "up" : result.market[0].bias === "SHORT" ? "down" : ""}>{result.market[0].bias === "LONG" ? "breakouts favoured" : result.market[0].bias === "SHORT" ? "breakdowns favoured" : "mixed market"}</b></> : "Bases that form inside the session, on 1-minute and 5-minute charts."}</p>
          </div>
          <div className="source-box">
            <div><Activity size={16} /><b>Yahoo Finance</b></div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1" role="group" aria-label="Timeframe">
                {TIMEFRAMES.map(tf => <Button key={tf} size="sm" variant={timeframe === tf ? "active" : "ghost"} aria-pressed={timeframe === tf} onClick={() => switchTimeframe(tf)}>{timeframeLabels[tf]}</Button>)}
              </div>
              <select aria-label="Session" className="h-8 rounded-md border border-input bg-card px-2 text-xs" value={offset}
                onChange={e => { const o = Number(e.target.value); setOffset(o); setSelectedId(null); void refresh(timeframe, o); }}>
                {[...(result?.sessions ?? [])].reverse().slice(0, 8).map((d, i) => <option key={d} value={i}>{i === 0 ? `${d} (latest)` : d}</option>)}
              </select>
              <Button size="sm" variant="primary" onClick={() => refresh(timeframe, offset, true)} disabled={state === "loading"}><RefreshCw size={14} className={state === "loading" ? "animate-spin" : ""} /> Refresh</Button>
              <label className="flex items-center gap-1 text-[11px] text-muted-foreground"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> Auto</label>
            </div>
            <small>{message}</small>
          </div>
        </div>

        {state === "loading" && (!result || result.timeframe !== timeframe) ? (
          <div className="empty-state min-h-[50vh]"><LoaderCircle className="animate-spin" size={24} /><p>{message}</p><p>About 550 stocks are fetched in batches; the first load can take a minute or two.</p></div>
        ) : state === "error" && !result ? (
          <div className="empty-state min-h-[50vh]"><TriangleAlert size={24} /><p>{message}</p><Button variant="primary" onClick={() => refresh(timeframe, offset, true)}>Try again</Button></div>
        ) : result && (
          <>
            {view === "setups" && (
              <>
                <section className="kpi-grid">
                  {kpis.map(([label, value, Icon, tone]) => <div className="kpi" key={label}><span><Icon size={13} />{label}</span><strong className={tone ?? ""}>{value}</strong></div>)}
                </section>
                <div className="terminal-grid">
                  <section className="watchlist">
                    <div className="section-title">
                      <div className="flex gap-1">
                        <Button size="sm" variant={list === "FORMING" ? "active" : "ghost"} onClick={() => { setList("FORMING"); setSelectedId(null); }}><Hourglass size={14} /> Forming ({result.forming.length})</Button>
                        <Button size="sm" variant={list === "BREAKOUT" ? "active" : "ghost"} onClick={() => { setList("BREAKOUT"); setSelectedId(null); }}><Zap size={14} /> Breakouts ({result.breakouts.length})</Button>
                      </div>
                      <span>{rows.length} shown · {timeframeLabels[result.timeframe]}</span>
                    </div>
                    <div className="filters flex-wrap">
                      <label className="min-w-40"><Search size={14} /><input value={filters.q} onChange={e => setFilters({ ...filters, q: e.target.value })} placeholder="Search stock or sector…" /></label>
                      <label><select aria-label="Pattern" value={filters.pattern} onChange={e => setFilters({ ...filters, pattern: e.target.value })}>
                        <option value="ALL">Both patterns</option>{PATTERNS.map(p => <option key={p} value={p}>{patternLabels[p]}</option>)}
                      </select></label>
                      <label><select aria-label="Side" value={filters.direction} onChange={e => setFilters({ ...filters, direction: e.target.value })}>
                        <option value="ALL">Long + short</option><option value="LONG">Long only</option><option value="SHORT">Short only</option>
                      </select></label>
                      <label><select aria-label="Grade" value={filters.grade} onChange={e => setFilters({ ...filters, grade: e.target.value })}>
                        <option value="A">Grade A</option><option value="AB">Grade A + B</option><option value="ALL">All grades</option>
                      </select></label>
                      {filters.sector && (
                        <Button size="sm" variant="active" onClick={() => setFilters(f => ({ ...f, sector: "" }))} title="Clear sector filter">
                          <span className="max-w-48 truncate">{filters.sector}</span><X size={13} />
                        </Button>
                      )}
                    </div>
                    <div className="table-scroll">
                      <table>
                        <thead>
                          {list === "FORMING"
                            ? <tr><th>Stock / setup</th><th>Trigger</th><th>Stop / target</th><th>To trigger</th><th>Qty</th><th>Grade</th><th>Score</th></tr>
                            : <tr><th>Time</th><th>Stock / setup</th><th>Entry</th><th>Stop / target</th><th>Qty</th><th>Grade</th><th>Status</th></tr>}
                        </thead>
                        <tbody>
                          {rows.length === 0 && (
                            <tr className="cursor-default"><td colSpan={7} className="text-center text-muted-foreground">
                              {filters.sector && !(list === "FORMING" ? result.forming : result.breakouts).some(x => (x.sector || "Other") === filters.sector)
                                ? `No ${list === "FORMING" ? "forming bases" : "breakouts"} in ${filters.sector} right now.`
                                : (list === "FORMING" ? result.forming : result.breakouts).length ? "Nothing matches these filters. Try “All grades”." : list === "FORMING" ? (result.sessionComplete ? "No bases at the close. Forming bases show up during market hours." : "No bases forming right now.") : "No breakouts in this session yet."}
                            </td></tr>
                          )}
                          {rows.map(s => {
                            const qty = positionSize(risk, s.entry, s.stop).qty;
                            const name = (
                              <td>
                                <b className="flex items-center gap-1">{s.direction === "LONG" ? <ArrowUpRight size={14} className="text-positive" /> : <ArrowDownRight size={14} className="text-failed" />}{s.symbol}</b>
                                <span className="mt-0.5 block font-sans text-[10px] text-muted-foreground">{patternShort[s.pattern]} · {s.zone.bars} bars · {s.direction === "LONG" ? "long" : "short"}</span>
                              </td>
                            );
                            const stopTarget = <td><span className="block down">{money(s.stop)}</span><span className="block up">{money(s.target)}</span></td>;
                            const grade = <td><span className="flex flex-col gap-1"><b>{s.grade}</b><FilterDots filters={s.filters} /></span></td>;
                            return (
                              <tr key={s.id} onClick={() => setSelectedId(s.id)} className={s.id === selected?.id ? "selected" : ""}>
                                {list === "FORMING" ? (
                                  <>{name}<td>{money(s.trigger)}</td>{stopTarget}<td>{signed(s.distancePct)}</td><td>{qty.toLocaleString("en-IN")}</td>{grade}<td>{s.score}</td></>
                                ) : (
                                  <><td>{s.time}</td>{name}<td>{money(s.entry)}</td>{stopTarget}<td>{qty.toLocaleString("en-IN")}</td>{grade}<td><OutcomeBadge outcome={s.outcome} r={s.resultR} /></td></>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="border-t border-border p-2 text-[10px] text-muted-foreground">
                      Grade A: no filter failed (one caution allowed). B: one failed. C: two or more. Dots: market, sector, RS, volume, timing, room, liquidity, circuit.
                    </p>
                  </section>
                  <SetupDetail stock={stock} setup={selected} setups={all} chart={symbol ? charts[symbol] : undefined} chartState={chartState} risk={risk} onSelect={s => { setSelectedId(s.id); setList(s.kind); }} onJournal={addToJournal} />
                </div>
              </>
            )}
            {view === "sectors" && <Sectors stocks={result.stocks} setups={all} market={result.market} onPick={pickSector} />}
            {view === "stats" && <Stats stats={result.stats} sessions={result.statsSessions} timeframe={result.timeframe} />}
            {view === "journal" && <Journal entries={journal} setEntries={setJournal} />}
            {view === "risk" && <RiskPanel risk={risk} setRisk={setRisk} />}
          </>
        )}
      </main>
      <footer><Crosshair size={14} /> Free Yahoo Finance data can be delayed. Setups are mechanical rules for education and paper trading, not financial advice.</footer>
    </div>
  );
}
