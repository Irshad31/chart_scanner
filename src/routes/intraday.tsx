import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { BarChart3, ChevronLeft, ChevronRight, ListChecks, LoaderCircle, RefreshCw, TriangleAlert, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppFooter, AppHeader, AppMain } from "@/components/AppShell";
import { Field, Note, SearchBox, Segmented as Seg, Stat, Toolbar, ToolbarRow, selectClass } from "@/components/controls";
import { FilterIcon, Metrics, Panel, Pill, Points, td, th, upDown } from "@/components/base-scanner/common";
import { IntradayChart, IntradayLegend } from "@/components/intraday/IntradayChart";
import { useLocalState } from "@/hooks/use-local-state";
import { money, signed } from "@/lib/base-scanner/display";
import { DEFAULT_RISK, positionSize } from "@/lib/base-scanner/risk";
import { loadIntradayChart, runIntraday } from "@/lib/intraday/intraday.functions";
import { WATCH_CHECKS, setupTypeLabels, watchCheckLabels, type IntradayChart as ChartData, type IntradayResult, type Signal, type WatchItem } from "@/lib/intraday/types";
import { cn } from "@/lib/utils";

// Intraday: the base-breakout playbook (NSE, 5-min). Evening watchlist from daily bars,
// live trigger on 5-min bars, layered exits. Rules: src/lib/intraday/engine.ts. Bars come
// from the same Yahoo downloads as the Base scanner.

export const Route = createFileRoute("/intraday")({
  head: () => ({ meta: [{ title: "Intraday · NSE Sector Charts" }, { name: "description", content: "Intraday base-breakout playbook: evening watchlist, 5-min trigger on volume, layered exits." }] }),
  component: Intraday,
});

const LISTS = ["SIGNALS", "WATCH", "NEXT"] as const;
type List = (typeof LISTS)[number];
const SCOPES = ["watchlist", "all"] as const;
const VIEWS = ["trades", "stats"] as const;
type Row = { id: string; symbol: string; signal?: Signal; watch?: WatchItem };
const r2 = (n: number) => `${n > 0 ? "+" : ""}${n}R`;

function Intraday() {
  const run = useServerFn(runIntraday), runChart = useServerFn(loadIntradayChart);
  const [result, setResult] = useState<IntradayResult | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("Loading 5-min and daily bars from Yahoo Finance…");
  const [offset, setOffset] = useState(0);
  const [scope, setScope] = useState<(typeof SCOPES)[number]>("watchlist");
  const [view, setView] = useState<(typeof VIEWS)[number]>("trades");
  const [list, setList] = useState<List>("SIGNALS");
  const [q, setQ] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [charts, setCharts] = useState<Record<string, ChartData>>({});
  const [chartState, setChartState] = useState<"idle" | "loading" | "error">("idle");
  const [risk] = useLocalState("base-risk", DEFAULT_RISK);
  const [topHeight, setTopHeight] = useState(0);
  const request = useRef(0);

  async function refresh(o = offset, sc = scope, force = false) {
    const id = ++request.current;
    setState(s => (s === "ready" ? "ready" : "loading"));
    setMessage(`${force ? "Downloading fresh" : "Loading"} 5-min and daily bars from Yahoo Finance…`);
    try {
      const r = await run({ data: { sessionOffset: o, scope: sc, refresh: force } });
      if (id !== request.current) return;
      setResult(r); setState("ready"); setCharts({});
      setMessage(`${r.loaded}/${r.requested} stocks · 5-min bars to ${r.asOf.slice(11)} IST on ${r.session}`);
    } catch (e) {
      if (id !== request.current) return;
      setState("error"); setMessage(e instanceof Error ? e.message : "Yahoo Finance is unavailable");
    }
  }
  useEffect(() => { void refresh(0, "watchlist"); /* first load */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows: Row[] = useMemo(() => {
    if (!result) return [];
    const match = (s: { symbol: string; name: string; sector: string }) => `${s.symbol} ${s.name} ${s.sector}`.toLowerCase().includes(q.toLowerCase());
    if (list === "SIGNALS") return result.signals.filter(match).map(s => ({ id: s.id, symbol: s.symbol, signal: s }));
    const w = list === "WATCH" ? result.watchlist : result.nextWatchlist ?? [];
    return w.filter(match).map(x => ({ id: `${list}|${x.symbol}`, symbol: x.symbol, watch: x }));
  }, [result, list, q]);
  const selected = rows.find(r => r.id === selectedId) ?? rows[0] ?? null;
  const symbol = selected?.symbol ?? null, chartKey = symbol && result ? `${symbol}|${result.session}` : null;
  const stock = result?.stocks.find(s => s.symbol === symbol);

  useEffect(() => {
    if (!symbol || !result || !chartKey || charts[chartKey]) return;
    let live = true;
    setChartState("loading");
    runChart({ data: { symbol, session: result.session } })
      .then(c => { if (live) { setCharts(m => ({ ...m, [chartKey]: c })); setChartState("idle"); } })
      .catch(() => live && setChartState("error"));
    return () => { live = false; };
  }, [symbol, chartKey, result, charts, runChart]);

  // ↑ / ↓ and Prev / Next move through the list; only the list box scrolls.
  const listRef = useRef<HTMLDivElement>(null);
  const stepRef = useRef<(by: number) => void>(() => {});
  stepRef.current = (by: number) => {
    if (!rows.length) return;
    const at = rows.findIndex(r => r.id === selected?.id);
    const next = rows[at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + by))]!;
    setSelectedId(next.id);
    requestAnimationFrame(() => {
      const box = listRef.current, row = box?.querySelector<HTMLElement>(`[data-row="${CSS.escape(next.id)}"]`);
      if (!box || !row) return;
      const b = box.getBoundingClientRect(), r = row.getBoundingClientRect(), head = box.querySelector("thead")?.getBoundingClientRect().height ?? 0;
      if (r.top < b.top + head) box.scrollTop -= b.top + head - r.top; else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
    });
  };
  useEffect(() => {
    if (view !== "trades") return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName))) return;
      e.preventDefault(); stepRef.current(e.key === "ArrowDown" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view]);

  const busy = state === "loading";
  const all = result?.stats[0];
  const at = rows.findIndex(r => r.id === selected?.id);

  return (
    <div className="min-h-screen">
      <AppHeader page="/intraday" />
      <AppMain title="Intraday">
        <Toolbar label="Intraday controls">
          <ToolbarRow>
            <Field label="Session">
              <select aria-label="Session" className={selectClass} value={offset} onChange={e => { const o = Number(e.target.value); setOffset(o); setSelectedId(null); void refresh(o, scope); }}>
                {[...(result?.sessions ?? [])].reverse().slice(0, 8).map((d, i) => <option key={d} value={i}>{i === 0 ? `${d} (latest)` : d}</option>)}
              </select>
            </Field>
            <Field label="Trigger on">
              <Seg value={scope} options={SCOPES} label="Trigger on" render={v => (v === "watchlist" ? "Watchlist only" : "All stocks")} onChange={v => { setScope(v); setSelectedId(null); void refresh(offset, v); }} />
            </Field>
            <Button size="sm" variant="outline" onClick={() => refresh(offset, scope, true)} disabled={busy}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
            <div className="flex w-full flex-col gap-1 sm:ml-auto sm:w-auto sm:items-end"><Note>{busy && <LoaderCircle size={12} className="animate-spin" />}{message}</Note></div>
          </ToolbarRow>
          <ToolbarRow>
            <Field label="Show"><Seg value={view} options={VIEWS} label="Intraday section" onChange={setView} render={v => (v === "trades" ? <><Zap size={13} />Signals &amp; watchlist</> : <><BarChart3 size={13} />Stats</>)} /></Field>
          </ToolbarRow>
        </Toolbar>

        {busy && !result ? (
          <div className="empty-state min-h-[50vh] rounded-lg border border-border bg-card"><LoaderCircle className="animate-spin" size={24} /><p>{message}</p><p>The whole stock list is fetched in batches (5-min and daily); the first load can take a minute or two.</p></div>
        ) : state === "error" && !result ? (
          <div className="empty-state min-h-[50vh] rounded-lg border border-border bg-card"><TriangleAlert size={24} /><p>{message}</p><Button variant="primary" onClick={() => refresh(offset, scope, true)}>Try again</Button></div>
        ) : result && (
          <>
            <section aria-label="Summary" className="flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3 xl:flex-row xl:items-center">
              <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6 xl:flex xl:gap-x-8">
                <Stat label="Watchlist (4+/6)" value={result.watchlist.length} />
                <Stat label="Signals this session" value={result.signals.length} />
                <Stat label="No warnings" value={result.signals.filter(s => !s.warnings.length).length} />
                {all && <Stat label={`Layered exits · ${all.trades} trades`} value={r2(all.layeredR)} className={upDown(all.layeredR)} />}
                {all && <Stat label="Hold to close" value={r2(all.holdR)} className={upDown(all.holdR)} />}
                {all && <Stat label="Fixed 2R" value={r2(all.fixed2R)} className={upDown(all.fixed2R)} />}
              </div>
              <p className="text-xs text-muted-foreground xl:ml-auto xl:max-w-[340px] xl:text-right">
                {result.nifty ? <>Nifty {signed(result.nifty.changePct)}, {result.nifty.aboveVwap ? "above" : "below"} VWAP. </> : null}
                Results average every traded signal over {result.statsSessions} finished sessions ({result.scope === "watchlist" ? "watchlist only" : "all stocks"}).
              </p>
            </section>

            {view === "stats" ? <StatsPanel result={result} /> : (
              <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
                <section aria-label="Signals and watchlist" style={topHeight ? ({ "--list-h": `${topHeight}px` } as React.CSSProperties) : undefined} className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card xl:h-[var(--list-h)] xl:self-start">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
                    <Seg value={list} options={result.nextWatchlist ? LISTS : (["SIGNALS", "WATCH"] as const)} label="List" onChange={v => { setList(v); setSelectedId(null); }}
                      render={v => v === "SIGNALS" ? <><Zap size={13} />Signals ({result.signals.length})</> : v === "WATCH" ? <><ListChecks size={13} />Watchlist ({result.watchlist.length})</> : <>Next session ({result.nextWatchlist?.length ?? 0})</>} />
                    <Note>{rows.length} shown</Note>
                  </div>
                  <div className="border-b border-border p-3"><SearchBox value={q} onChange={setQ} placeholder="Stock or sector" label="Search" className="w-full" /></div>
                  <div ref={listRef} className="thin-scrollbar max-h-[480px] overflow-auto xl:max-h-none xl:min-h-0 xl:flex-1">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
                        <tr>{(list === "SIGNALS" ? ["Time", "Stock", "Result"] : ["Stock", "Score", "Trigger"]).map(h => <th key={h} className={th}>{h}</th>)}</tr>
                      </thead>
                      <tbody>
                        {!rows.length && <tr><td colSpan={3} className="px-3 py-10 text-center text-muted-foreground">{list === "SIGNALS" ? (result.scope === "watchlist" ? "No watchlist stock triggered this session. Try “All stocks”." : "No triggers this session.") : "No stock scored 4 or more."}</td></tr>}
                        {rows.map(r => {
                          const on = r.id === selected?.id, s = r.signal, w = r.watch;
                          return (
                            <tr key={r.id} data-row={r.id} onClick={() => setSelectedId(r.id)} aria-selected={on} className={cn("cursor-pointer border-t border-border hover:bg-accent", on && "bg-primary/5")}>
                              {s ? <>
                                <td className={cn(td, "whitespace-nowrap")}>{s.time}</td>
                                <td className="px-3 py-2"><b className="font-mono font-semibold">{s.symbol}</b><span className="mt-0.5 block text-[11px] text-muted-foreground">{setupTypeLabels[s.type]}{s.warnings.length ? <span className="text-watch"> · {s.warnings.length} warning{s.warnings.length > 1 ? "s" : ""}</span> : null}</span></td>
                                <td className={td}>{s.traded ? <Pill tone={s.resultR > 0 ? "positive" : s.resultR < 0 ? "failed" : "neutral"}>{r2(s.resultR)}</Pill> : <Pill tone="neutral">No entry</Pill>}</td>
                              </> : w && <>
                                <td className="px-3 py-2"><b className="font-mono font-semibold">{w.symbol}</b><span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{w.sector}</span></td>
                                <td className={td}><span className="flex flex-col gap-1"><b className="font-medium">{w.score}/6</b><span className="flex gap-0.5">{WATCH_CHECKS.map(k => <i key={k} className={cn("block size-1.5 rounded-full", w.checks[k] ? "bg-positive" : "bg-muted-foreground/30")} />)}</span></span></td>
                                <td className={td}>{money(w.high)}<span className="block text-[11px] text-muted-foreground">round {w.round}</span></td>
                              </>}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-auto border-t border-border px-3 py-2 text-[11px] text-muted-foreground">Signals: base break on 5× volume (Pass 2). Watchlist: the evening checks on the day before (Pass 1). ↑ ↓ move through the list.</p>
                </section>

                <Detail row={selected} stock={stock} chart={chartKey ? charts[chartKey] : undefined} chartState={chartState} risk={risk} onTopHeight={setTopHeight}
                  nav={{ at, total: rows.length, onStep: by => stepRef.current(by) }} />
              </div>
            )}
          </>
        )}
      </AppMain>
      <AppFooter>
        Bars: Yahoo Finance (.NS tickers), can be delayed; the same downloads as the Base scanner. Entries are style A (the trigger candle's close); first-flag entries, the upper-circuit rule and overnight (BTST) carries are not simulated, and surveillance lists (ASM/GSM, T2T) are not checked. Results ignore costs and slippage. The 16 charts the playbook came from were picked after they moved. For education and paper trading, not financial advice.
      </AppFooter>
    </div>
  );
}

function Detail({ row, stock, chart, chartState, risk, nav, onTopHeight }: {
  row: Row | null; stock: IntradayResult["stocks"][number] | undefined; chart: ChartData | undefined; chartState: "idle" | "loading" | "error";
  risk: typeof DEFAULT_RISK; nav: { at: number; total: number; onStep: (by: number) => void }; onTopHeight: (px: number) => void;
}) {
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = topRef.current; if (!el) return;
    const ro = new ResizeObserver(() => onTopHeight(el.offsetHeight)); ro.observe(el);
    return () => ro.disconnect();
  }, [onTopHeight, row?.id]);
  if (!row) return <section className="rounded-lg border border-border bg-card"><div className="empty-state"><Zap size={20} /><p>Pick a signal or a watchlist stock.</p></div></section>;
  const s = row.signal, w = row.watch;
  const name = s?.name ?? w?.name ?? "", sector = s?.sector ?? w?.sector ?? "";
  return (
    <div className="min-w-0 space-y-3">
      <div ref={topRef} className="space-y-3">
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2"><b className="font-mono text-lg font-semibold">{row.symbol}</b><span className="text-[10px] text-muted-foreground">NSE</span></div>
            <p className="truncate text-xs text-muted-foreground">{name} · {sector}</p>
          </div>
          {stock && <div className="ml-auto text-right"><b className="block font-mono text-lg font-semibold tabular-nums">{money(stock.price)}</b><span className={cn("text-xs", upDown(stock.changePct))}>{signed(stock.changePct)} on the session</span></div>}
          {nav.total > 0 && (
            <div className={cn("flex items-center gap-1.5 border-l border-border pl-3", !stock && "ml-auto")}>
              <Button size="sm" variant="outline" disabled={nav.at <= 0} onClick={() => nav.onStep(-1)} title="Previous (↑)"><ChevronLeft size={14} /> Prev</Button>
              <span className="min-w-[64px] text-center font-mono text-[11px] text-muted-foreground">{nav.at < 0 ? "–" : nav.at + 1} of {nav.total}</span>
              <Button size="sm" variant="outline" disabled={nav.at === nav.total - 1} onClick={() => nav.onStep(1)} title="Next (↓)">Next <ChevronRight size={14} /></Button>
            </div>
          )}
        </div>
        <section className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground">
            <span>5-min · {chart ? `${chart.bars[0]?.session ?? ""} to ${chart.session}` : "loading"}</span>
            <span className="ml-auto">{s ? `${setupTypeLabels[s.type]} · base ${s.base.startDate.slice(5, 16)} – ${s.base.endDate.slice(11, 16)}` : w ? `Watchlist ${w.score}/6 · checks on ${w.day}` : ""}</span>
          </div>
          {chart ? <IntradayChart data={chart} signal={s ?? null} level={w ? w.high : null} /> : (
            <div className="empty-state h-[380px] xl:h-[520px]">{chartState === "error" ? <p>Could not load this chart from Yahoo Finance.</p> : <><LoaderCircle className="animate-spin" size={18} /><p>Loading chart…</p></>}</div>
          )}
          <IntradayLegend />
        </section>
      </div>
      {s ? <SignalPanels s={s} risk={risk} /> : w ? <WatchPanel w={w} /> : null}
    </div>
  );
}

function SignalPanels({ s, risk }: { s: Signal; risk: typeof DEFAULT_RISK }) {
  const size = positionSize(risk, s.entry, s.stop);
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <Panel title="Trade (style A)" aside={s.traded ? <Pill tone={s.resultR > 0 ? "positive" : s.resultR < 0 ? "failed" : "neutral"}>{r2(s.resultR)} · {signed(s.resultPct)}</Pill> : <Pill tone="neutral">No entry after 3:00</Pill>}>
        <Metrics items={[
          ["Trigger", `${s.time} IST, close above ${money(s.base.high)}`],
          ["Entry (candle close)", money(s.entry)],
          [`Stop (${s.stopKind})`, money(s.stop), "text-failed"],
          ["Risk / share", `${money(s.risk)} (${s.riskPct}%)`],
          [`Quantity at ${risk.riskPct}% risk`, `${size.qty.toLocaleString("en-IN")} shares`],
          ["2R (first slice)", money(s.entry + 2 * s.risk), "text-positive"],
          ["Hold to close instead", r2(s.holdR), upDown(s.holdR)],
          ["Fixed 2R instead", r2(s.fixed2R), upDown(s.fixed2R)],
        ]} />
        <Points items={[
          { text: `Best price after entry: ${s.maxR}R` },
          ...(s.exhaustion ? [{ text: `First exhaustion signal: ${s.exhaustion}` }] : []),
          ...(s.btst ? [{ ok: true, text: "Closed in the top 10% of the day on rising volume with no exhaustion: a BTST candidate for the runner (not simulated)" }] : []),
        ]} />
      </Panel>
      <Panel title="Exit log" aside="25% at 2R · 50% on exhaustion · 25% trailed">
        {s.events.length ? (
          <ul className="space-y-2 px-3 py-2.5 text-xs">
            {s.events.map((e, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="w-11 shrink-0 font-mono text-muted-foreground">{e.time}</span>
                <span>{e.share > 0 ? <b className="font-medium">Sold {Math.round(e.share * 100)}% at {money(e.price)}</b> : <b className="font-medium">Stop to {money(e.price)}</b>}<span className="block text-[11px] text-muted-foreground">{e.note}</span></span>
              </li>
            ))}
          </ul>
        ) : <p className="px-3 py-2.5 text-xs text-muted-foreground">No trade: the trigger came after 3:00.</p>}
      </Panel>
      <Panel title="Trigger checks" aside={s.onWatchlist ? <Pill tone="positive">On the watchlist</Pill> : <Pill tone="neutral">Not on the watchlist</Pill>}>
        <ul className="space-y-2 px-3 py-2.5 text-xs">
          {[
            ["pass", "Base", `${s.base.bars} bars, ${s.base.widthPct}% wide${s.base.fromPrevSession ? ", from the previous session" : ""}`],
            ["pass", "Volume", `${s.volMult}× the last 20 bars`],
            ["pass", "Above VWAP, green, upper half", `Close ${signed(s.vwapPct)} vs VWAP`],
            ...s.tags.map(t => ["pass", "Bonus", t]),
            ...s.warnings.map(t => ["warn", "Warning", t]),
            ["na", "Day so far", `${signed(s.dayChangePct)} on the day${s.dayRvol != null ? `, volume ${s.dayRvol}× normal` : ""}`],
          ].map(([state, label, note], i) => (
            <li key={i} className="flex items-start gap-2"><FilterIcon state={state as "pass" | "warn" | "na"} /><span><b className="font-medium">{label}</b><span className="block text-[11px] text-muted-foreground">{note}</span></span></li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

function WatchPanel({ w }: { w: WatchItem }) {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Panel title="Evening checks" aside={`${w.score}/6 on ${w.day}`}>
        <ul className="space-y-2 px-3 py-2.5 text-xs">
          {WATCH_CHECKS.map(k => <li key={k} className="flex items-start gap-2"><FilterIcon state={w.checks[k] ? "pass" : "fail"} /><b className="font-medium">{watchCheckLabels[k]}</b></li>)}
          <li className="flex items-start gap-2"><FilterIcon state={w.turnoverCr >= 5 ? "pass" : "fail"} /><span><b className="font-medium">Liquidity (must pass)</b><span className="block text-[11px] text-muted-foreground">₹{w.turnoverCr} cr a day on average</span></span></li>
        </ul>
      </Panel>
      <Panel title="Trigger levels">
        <Metrics items={[
          ["Day high (base high)", money(w.high)],
          ["Round number above", money(w.round)],
          ["Day range", `${w.rangePct}%`],
          ["Volume vs 20-day average", `${w.volVsAvg}×`],
          ["Close in the day's range", `${Math.round(w.closePos * 100)}%`],
          ["For session", w.forSession ?? "next session"],
        ]} />
        <Points items={[{ text: "Before the open: check results, order wins, bulk/block deals and sector news. During the session the 5-min trigger only fires on a close above an 18+ bar base on 5× volume." }]} />
      </Panel>
    </div>
  );
}

function StatsPanel({ result }: { result: IntradayResult }) {
  return (
    <Panel title={`Results over ${result.statsSessions} finished sessions`} aside={result.scope === "watchlist" ? "Watchlist only" : "All stocks"}>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-muted text-muted-foreground"><tr>{["Signals", "Trades", "Win rate", "Layered exits", "Layered %", "Hold to close", "Fixed 2R"].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {result.stats.map(r => (
              <tr key={r.label} className="border-t border-border">
                <td className="px-3 py-2 font-medium">{r.label}</td><td className={td}>{r.trades}</td><td className={td}>{r.trades ? `${r.winRate}%` : "–"}</td>
                <td className={cn(td, upDown(r.layeredR))}>{r.trades ? r2(r.layeredR) : "–"}</td><td className={cn(td, upDown(r.layeredPct))}>{r.trades ? signed(r.layeredPct) : "–"}</td>
                <td className={cn(td, upDown(r.holdR))}>{r.trades ? r2(r.holdR) : "–"}</td><td className={cn(td, upDown(r.fixed2R))}>{r.trades ? r2(r.fixed2R) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-border px-3 py-2.5 text-[11px] text-muted-foreground">Same entry and stop managed three ways. Win rate is for the layered plan. Yahoo keeps about 60 days of 5-min bars and the page loads the last ~11 sessions, so these are small samples; costs and slippage are ignored.</p>
    </Panel>
  );
}
