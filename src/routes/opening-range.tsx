import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDownRight, ArrowUpRight, BarChart3, Hourglass, LoaderCircle, RefreshCw, Timer, TriangleAlert, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppFooter, AppHeader, AppMain } from "@/components/AppShell";
import { Field, Note, SearchBox, Segmented, Stat, Toolbar, ToolbarRow, selectClass } from "@/components/controls";
import { OutcomeBadge, td, th, upDown } from "@/components/base-scanner/common";
import { OrbDetail } from "@/components/opening-range/OrbDetail";
import { OrbStats, QuietStats } from "@/components/opening-range/OrbStats";
import { useLocalState } from "@/hooks/use-local-state";
import { money, signed, tradingWindow } from "@/lib/base-scanner/display";
import { DEFAULT_RISK, positionSize } from "@/lib/base-scanner/risk";
import { loadOrbChart, loadQuietChart, scanOpeningRange, scanQuietBase } from "@/lib/opening-range/orb.functions";
import { MODES, TARGETS, type Mode, type OrbBar, type OrbScan, type QuietBar, type QuietScan, type TargetR } from "@/lib/opening-range/types";
import { cn } from "@/lib/utils";

// Opening range breakouts (first 5, 15 or 30 minutes) and quiet 1-min bases in stocks that
// opened near yesterday's close, long and short. Separate from the Base scanner: rules live
// in src/lib/opening-range/engine.ts and quiet-base.ts.

export const Route = createFileRoute("/opening-range")({
  head: () => ({ meta: [{ title: "Opening range · NSE Sector Charts" }, { name: "description", content: "Opening range breakouts on NSE stocks: first 5, 15 and 30 minutes, long and short." }] }),
  component: OpeningRange,
});

const VIEWS = ["setups", "stats"] as const;
const LISTS = ["BREAKOUT", "WAITING"] as const;
const refreshMs = (mode: Mode) => (mode === "BASE" ? 2 : 5) * 60 * 1000;
// Check filter: how many checks may fail.
const CHECK_FILTERS = [[9, "Any checks"], [1, "At most 1 fails"], [0, "All pass"]] as const;

function OpeningRange() {
  const runScan = useServerFn(scanOpeningRange), runQuiet = useServerFn(scanQuietBase), runChart = useServerFn(loadOrbChart), runQuietChart = useServerFn(loadQuietChart);
  const [scan, setScan] = useState<OrbScan | null>(null);
  const [quiet, setQuiet] = useState<QuietScan | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [offset, setOffset] = useState(0);
  const [auto, setAuto] = useState(true);
  const [view, setView] = useState<(typeof VIEWS)[number]>("setups");
  const [list, setList] = useState<(typeof LISTS)[number]>("BREAKOUT");
  const [mode, setMode] = useState<Mode>(15);
  const [target, setTarget] = useState<TargetR>(1);
  const [filters, setFilters] = useState({ q: "", side: "ALL", fails: 9 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [charts, setCharts] = useState<Record<string, Array<OrbBar | QuietBar> | "failed">>({});
  const [risk] = useLocalState("base-risk", DEFAULT_RISK); // the Base scanner's settings
  const request = useRef(0);

  // The opening range scan also gives the session list, so it always loads first.
  async function refresh(sessionOffset = offset, force = false, m = mode) {
    const id = ++request.current;
    setBusy(true);
    try {
      const r = await runScan({ data: { sessionOffset, refresh: force && m !== "BASE", forBase: m === "BASE" } });
      if (id !== request.current) return;
      setScan(r); setCharts({}); setError("");
      if (m === "BASE") {
        const q = await runQuiet({ data: { sessionOffset, refresh: force } });
        if (id !== request.current) return;
        setQuiet(q); setCharts({});
      }
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : "Yahoo Finance is unavailable");
    }
    if (id === request.current) setBusy(false);
  }
  const refreshRef = useRef(refresh); refreshRef.current = refresh;
  useEffect(() => { void refreshRef.current(0); }, []);
  useEffect(() => {
    if (!auto || offset !== 0) return;
    const poll = setInterval(() => { if (tradingWindow().open) void refreshRef.current(0, true); }, refreshMs(mode));
    return () => clearInterval(poll);
  }, [auto, offset, mode]);
  const switchMode = (m: Mode) => { setMode(m); if (m === "BASE" || mode === "BASE") void refresh(offset, false, m); };

  const base = mode === "BASE", source = !base ? scan : quiet && quiet.session === scan?.session ? quiet : null;
  const breakouts = useMemo(() => source?.breakouts.filter(s => s.range === mode) ?? [], [source, mode]);
  const waiting = useMemo(() => source?.waiting.filter(s => s.range === mode) ?? [], [source, mode]);
  const rows = useMemo(() => (list === "BREAKOUT" ? breakouts : waiting).filter(s =>
    (filters.side === "ALL" || s.side === filters.side) && s.checks.length - s.passed <= filters.fails &&
    `${s.symbol} ${s.name} ${s.sector}`.toLowerCase().includes(filters.q.trim().toLowerCase())), [list, breakouts, waiting, filters]);
  const selected = rows.find(s => s.id === selectedId) ?? rows[0] ?? null;
  const key = selected ? `${selected.symbol}|${selected.session}|${base}` : null, chart = key ? charts[key] : undefined;

  const symbol = selected?.symbol, session = selected?.session;
  useEffect(() => {
    if (!symbol || !session || chart) return;
    let live = true;
    const put = (v: Array<OrbBar | QuietBar> | "failed") => { if (live) setCharts(m => ({ ...m, [`${symbol}|${session}|${base}`]: v })); };
    (base ? runQuietChart : runChart)({ data: { symbol, session } }).then(put, () => put("failed"));
    return () => { live = false; };
  }, [symbol, session, base, chart, runChart, runQuietChart]);

  const t = TARGETS.indexOf(target), results = breakouts.map(s => s.results[t]!), over = results.filter(r => r.outcome !== "OPEN"), wins = over.filter(r => r.r > 0).length;
  const avg = over.length ? over.reduce((a, r) => a + r.r, 0) / over.length : 0;
  const total = mode === "BASE" ? waiting.length : scan?.waitingTotal[mode] ?? 0;

  return (
    <div className="min-h-screen">
      <AppHeader page="/opening-range" extra={scan?.nifty && <>Nifty 50 <b className={cn("font-mono", upDown(scan.nifty.changePct))}>{signed(scan.nifty.changePct)}</b></>} />
      <AppMain title="Opening range">
        <Toolbar label="Opening range controls">
          <ToolbarRow>
            <Field label="Breakout of"><Segmented value={mode} options={MODES} label="Breakout of" onChange={switchMode} render={m => (m === "BASE" ? "Quiet base (1-min)" : `First ${m} min`)}
              title={m => (m === "BASE" ? "Opens near yesterday's close, then a base next to it that starts by 10:00 and lasts 30+ minutes" : undefined)} /></Field>
            <Field label="Target"><Segmented value={target} options={TARGETS} label="Target" render={r => `${r}R`} title={r => `${r}× the distance from entry to stop`} onChange={setTarget} /></Field>
            <Field label="Session">
              <select aria-label="Session" className={selectClass} value={offset} onChange={e => { const o = Number(e.target.value); setOffset(o); void refresh(o); }}>
                {/* The first sessions loaded only set each stock's normal range and turnover */}
                {[...(scan?.sessions ?? [])].reverse().slice(0, Math.max(1, Math.min(10, (scan?.sessions.length ?? 0) - 5))).map((d, i) => <option key={d} value={i}>{i === 0 ? `${d} (latest)` : d}</option>)}
              </select>
            </Field>
            <Field label="Show"><Segmented value={view} options={VIEWS} label="Opening range section" onChange={setView} render={v => v === "setups" ? <><Timer size={13} />Setups</> : <><BarChart3 size={13} />Stats</>} /></Field>
            <div className="flex h-8 items-center gap-3">
              <Button size="sm" variant="outline" onClick={() => refresh(offset, true)} disabled={busy}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title={`Re-scan every ${refreshMs(mode) / 60000} minutes during market hours`}><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />Auto</label>
            </div>
            <Note className={cn("sm:ml-auto", error && scan && "text-failed")}>
              {busy && <LoaderCircle size={12} className="animate-spin" />}
              {busy ? `Loading ${base ? "1" : "5"}-min bars from Yahoo Finance…` : error ? `Refresh failed: ${error}`
                : base ? quiet && `${quiet.loaded}/${quiet.watched} stocks that opened near yesterday's close${quiet.asOf && ` · last finished candle ${quiet.asOf.slice(11)}`}`
                : scan && `${scan.loaded}/${scan.requested} stocks · last finished candle ${scan.asOf.slice(11)}`}
            </Note>
          </ToolbarRow>
        </Toolbar>

        {!scan || (!source && view === "setups") ? (
          <div className="empty-state min-h-[50vh] rounded-lg border border-border bg-card">
            {busy ? <><LoaderCircle className="animate-spin" size={24} /><p>{scan ? "Loading 1-min bars for stocks that opened near yesterday's close." : "Loading 5-min bars for the whole stock list. The first load can take a minute or two."}</p></>
              : <><TriangleAlert size={24} /><p>{error}</p><Button variant="primary" onClick={() => refresh(offset, true)}>Try again</Button></>}
          </div>
        ) : view === "stats" ? base ? <QuietStats /> : <OrbStats stats={scan.stats} sessions={scan.statsSessions} target={target} /> : (
          <>
            <section aria-label="Session summary" className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg border border-border bg-card px-4 py-3 sm:grid-cols-3 lg:flex lg:gap-x-10">
              <Stat label="Broke up" value={breakouts.filter(s => s.side === "LONG").length} className="text-positive" />
              <Stat label="Broke down" value={breakouts.filter(s => s.side === "SHORT").length} className="text-failed" />
              <Stat label={base ? "In a quiet base now" : "Still inside range"} value={total} />
              <Stat label={`Finished trades (${target}R)`} value={over.length} />
              <Stat label="Win rate after costs" value={over.length ? `${((wins / over.length) * 100).toFixed(0)}%` : "—"} />
              <Stat label="Average after costs" value={over.length ? signed(avg, "R") : "—"} className={over.length ? upDown(avg) : ""} />
            </section>
            <div className="grid gap-3 xl:grid-cols-[minmax(520px,0.85fr)_minmax(650px,1.15fr)]">
              <section aria-label="Setups" className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
                  <Segmented value={list} options={LISTS} label="Setup list" onChange={setList}
                    render={v => v === "BREAKOUT" ? <><Zap size={13} />Breakouts ({breakouts.length})</> : <><Hourglass size={13} />Waiting ({total})</>} />
                  <Note>{rows.length} shown{list === "WAITING" && total > waiting.length ? ` · closest ${waiting.length} listed` : ""}</Note>
                </div>
                <div className="flex flex-wrap gap-2 border-b border-border p-3">
                  <SearchBox value={filters.q} onChange={q => setFilters({ ...filters, q })} placeholder="Stock or sector" label="Search setups" className="min-w-40 flex-1" />
                  <select aria-label="Side" className={selectClass} value={filters.side} onChange={e => setFilters({ ...filters, side: e.target.value })}>
                    <option value="ALL">Long + short</option><option value="LONG">Long only</option><option value="SHORT">Short only</option>
                  </select>
                  <select aria-label="Checks" className={selectClass} value={filters.fails} onChange={e => setFilters({ ...filters, fails: Number(e.target.value) })}>
                    {CHECK_FILTERS.map(([n, label]) => <option key={n} value={n}>{label}</option>)}
                  </select>
                </div>
                <div className="thin-scrollbar max-h-[480px] overflow-auto xl:max-h-[720px]">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
                      <tr>{["Time", "Stock", list === "BREAKOUT" ? "Entry" : "Trigger", "Stop / target", "Checks", list === "BREAKOUT" ? "Result" : "To trigger"].map(h => <th key={h} className={th}>{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {rows.length === 0 && (
                        <tr><td colSpan={6} className="px-3 py-10 text-center text-muted-foreground">
                          {(list === "BREAKOUT" ? breakouts : waiting).length ? "Nothing matches these filters." : base && !quiet?.loaded ? "No 1-min bars for this session. Yahoo has them for about the last 4 sessions here."
                            : list === "BREAKOUT" ? `No ${base ? "quiet-base" : `${mode}-min`} breakouts in this session yet.`
                            : base ? "No quiet bases right now. They are listed from 9:45 until 12:00." : "Nothing is waiting. Stocks are listed here once the range is set, until 2:00."}
                        </td></tr>
                      )}
                      {rows.map(s => {
                        const size = positionSize(risk, s.entry, s.stop, target), on = s.id === selected?.id, r = s.results[t];
                        return (
                          <tr key={s.id} onClick={() => setSelectedId(s.id)} aria-selected={on} className={cn("cursor-pointer border-t border-border hover:bg-accent", on && "bg-primary/5")}>
                            <td className={td}>{s.time}</td>
                            <td className="px-3 py-2">
                              <button type="button" className="flex items-center gap-1 font-mono font-semibold">{s.side === "LONG" ? <ArrowUpRight size={14} className="text-positive" /> : <ArrowDownRight size={14} className="text-failed" />}{s.symbol}</button>
                              <span className="mt-0.5 block max-w-40 truncate text-[11px] text-muted-foreground" title={s.sector}>{s.side === "LONG" ? "Long" : "Short"} · {s.sector}</span>
                            </td>
                            <td className={td}>{money(s.entry)}</td>
                            <td className={td}><span className="block text-failed">{money(s.stop)}</span><span className="block text-positive">{money(size.target)}</span></td>
                            <td className={td} title={s.checks.map(c => `${c.ok ? "✓" : "✗"} ${c.note}`).join("\n")}>{s.passed}/{s.checks.length}</td>
                            <td className={td}>{r ? <OutcomeBadge outcome={r.outcome} r={Number(r.r.toFixed(2))} /> : `${s.distancePct}%`}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
              <OrbDetail setup={selected} bars={Array.isArray(chart) ? chart : undefined} failed={chart === "failed" || (Array.isArray(chart) && !chart.length)} target={target} risk={risk} />
            </div>
          </>
        )}
      </AppMain>
      <AppFooter>Bars: Yahoo Finance (.NS tickers), can be delayed. Only finished candles count. Mechanical rules for education and paper trading, not financial advice.</AppFooter>
    </div>
  );
}
