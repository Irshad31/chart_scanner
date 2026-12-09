import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ChevronLeft, ChevronRight, LoaderCircle, Mountain, RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppFooter, AppHeader, AppMain } from "@/components/AppShell";
import { Field, MultiSegmented, Note, SearchBox, Segmented as Seg, Stat, Toolbar, ToolbarRow, selectClass } from "@/components/controls";
import { Metrics, Panel, Pill, Points, td, th, upDown } from "@/components/base-scanner/common";
import { STAGE_FILL, Stage2Chart, Stage2Legend } from "@/components/stage2/Stage2Chart";
import { money, signed } from "@/lib/base-scanner/display";
import { loadStage2Chart, runStage2 } from "@/lib/stage2/stage2.functions";
import { STAGE2_TFS, STAGE_NAMES, scoreBand, tfLabel, tfShort, type Stage, type Stage2Chart as ChartData, type Stage2Result, type Stage2Row, type Stage2Stock, type Stage2Tf } from "@/lib/stage2/types";
import { cn } from "@/lib/utils";

// Stage 2: Weinstein stage analysis on 1, 5, 30-minute and daily charts, after "Stage 2 Intraday Detector"
// spec v1.0 (which covers 1 and 5-min; 30-min carries the same minute values over, daily uses Weinstein's
// 30-week = 150-day MA). Detection: src/lib/stage2/stage2.ts (a port of the spec's stage2.js).
// Two views: Events (turns, bases and breakouts, the spec's output) and Stocks by stage (the stage each
// stock is in now on every timeframe, filtered to the timeframes that must agree).

export const Route = createFileRoute("/stage2")({
  head: () => ({ meta: [{ title: "Stage 2 · Coil" }, { name: "description", content: "Weinstein stage analysis on 1, 5, 30-minute and daily NSE charts: Stage 2 turns, volume breakouts and stocks in Stage 2 on several timeframes at once." }] }),
  component: Stage2Page,
});

const VIEWS = ["stocks", "events"] as const;
type View = (typeof VIEWS)[number];
const STATUSES = ["ALL", "breakout", "turned", "failed"] as const;
const MIN_SCORES = [0, 40, 60, 80] as const;
const WANT: readonly Stage[] = [2, 1, 3, 4];
/** "MM/DD HH:MM" -> "HH:MM" on intraday times; daily times are already "MM/DD". */
const hm = (t: string) => (t.length > 5 ? t.slice(6) : t);

// Events list order; every option falls back to score, then the latest event (breakout, failure or turn).
const SORTS = [
  { id: "score", label: "Score, then latest event" },
  { id: "time", label: "Latest event, then score" },
  { id: "volume", label: "Breakout volume" },
  { id: "name", label: "Stock A–Z" },
] as const;
type SortId = (typeof SORTS)[number]["id"];
const eventTs = (r: Stage2Row) => r.breakoutTs ?? r.failedTs ?? r.turnTs;
const byScore = (a: Stage2Row, b: Stage2Row) => b.score - a.score || eventTs(b) - eventTs(a);
const ORDER: Record<SortId, (a: Stage2Row, b: Stage2Row) => number> = {
  score: byScore,
  time: (a, b) => eventTs(b) - eventTs(a) || b.score - a.score,
  volume: (a, b) => (b.breakoutVolX ?? -1) - (a.breakoutVolX ?? -1) || byScore(a, b),
  name: (a, b) => a.symbol.localeCompare(b.symbol) || byScore(a, b),
};

// Stocks list order.
const STOCK_SORTS = [
  { id: "count", label: "Most timeframes in the stage" },
  { id: "change", label: "Change on the day" },
  { id: "name", label: "Stock A–Z" },
] as const;
type StockSortId = (typeof STOCK_SORTS)[number]["id"];

/** The run of the stage a stock is in now on one timeframe: when it started, and whether the data reaches back
 *  further (the first run shown may have started earlier). */
function since(stock: Stage2Stock, tf: Stage2Tf) {
  const tl = stock.timeline[tf], last = tl.at(-1);
  if (!last || last.stage !== stock.stage[tf]) return null;
  return { from: last.from, bars: last.bars, open: tl.length === 1 };
}

function StageBadge({ stage, tf, dim }: { stage: Stage; tf?: number; dim?: boolean }) {
  return (
    <span title={`${tf != null ? `${tfLabel(tf)}: ` : ""}${STAGE_NAMES[stage]}`} className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium", dim && "opacity-45")}
      style={{ background: `color-mix(in srgb, ${STAGE_FILL[stage]} ${dim ? 10 : 22}%, transparent)` }}>
      {tf != null && <span className="font-normal opacity-70">{tfShort(tf)}</span>}{stage ? `S${stage}` : "–"}
    </span>
  );
}

function StatusPill({ r }: { r: Stage2Row }) {
  if (r.status === "breakout") return <Pill tone="positive">BO {r.breakoutTime && hm(r.breakoutTime)}</Pill>;
  if (r.status === "failed") return <Pill tone="failed">Failed {r.failedTime && hm(r.failedTime)}</Pill>;
  return <Pill tone="watch">Turned</Pill>;
}

function Stage2Page() {
  const run = useServerFn(runStage2), runChart = useServerFn(loadStage2Chart);
  const [result, setResult] = useState<Stage2Result | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("Loading 1-minute and daily bars from Yahoo Finance…");
  const [offset, setOffset] = useState(0);
  const [view, setView] = useState<View>("stocks");
  // Events view
  const [tfs, setTfs] = useState<Stage2Tf[]>([5]); // default 5-min; none picked = all
  const [status, setStatus] = useState<(typeof STATUSES)[number]>("ALL");
  const [minScore, setMinScore] = useState<number>(40);
  const [sort, setSort] = useState<SortId>("score");
  // Stocks view: the stage every picked timeframe must show now
  const [want, setWant] = useState<Stage>(2);
  const [need, setNeed] = useState<Stage2Tf[]>([5, 30, 375]);
  const [stockSort, setStockSort] = useState<StockSortId>("count");
  const [chartTf, setChartTf] = useState<Stage2Tf>(375);
  // Both
  const [q, setQ] = useState("");
  const [sector, setSector] = useState("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedSym, setSelectedSym] = useState<string | null>(null);
  const [charts, setCharts] = useState<Record<string, ChartData>>({});
  const [chartState, setChartState] = useState<"idle" | "loading" | "error">("idle");
  const [topHeight, setTopHeight] = useState(0);
  const request = useRef(0);

  async function refresh(o = offset, force = false) {
    const id = ++request.current;
    setState(s => (s === "ready" ? "ready" : "loading"));
    const day = [...(result?.sessions ?? [])].reverse()[o];
    setMessage(o >= 2 && day ? `Loading 1-minute bars for ${day} (an older session fetches its week once, about 20 s)…` : `${force ? "Downloading fresh" : "Loading"} 1-minute and daily bars from Yahoo Finance…`);
    try {
      const r = await run({ data: { sessionOffset: o, refresh: force } });
      if (id !== request.current) return;
      setResult(r); setState("ready"); setCharts({});
      setMessage(`${r.scanned}/${r.requested} stocks · 1-minute bars to ${r.asOf.slice(11)} IST on ${r.session}`);
    } catch (e) {
      if (id !== request.current) return;
      setState("error"); setMessage(e instanceof Error ? e.message : "Yahoo Finance is unavailable");
    }
  }
  useEffect(() => { void refresh(0); /* first load */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const all = result?.rows ?? [];
  const allStocks = result?.stocks ?? [];
  const stockBy = useMemo(() => new Map(allStocks.map(s => [s.symbol, s])), [allStocks]);
  /** The best event per stock and timeframe, for the stock view's chart markers and table. */
  const bestBy = useMemo(() => { const m = new Map<string, Stage2Row>(); for (const r of all) { const k = `${r.symbol}|${r.tf}`, b = m.get(k); if (!b || r.score > b.score) m.set(k, r); } return m; }, [all]);
  const matchesQ = (s: { symbol: string; name: string; sector: string }) => `${s.symbol} ${s.name} ${s.sector}`.toLowerCase().includes(q.toLowerCase());

  // Every filter but sector; the sector list (with counts) is built from these.
  const base = useMemo(() => all.filter(r =>
    (!tfs.length || tfs.includes(r.tf)) && (status === "ALL" || r.status === status) && r.score >= minScore && matchesQ(r)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [all, tfs, status, minScore, q]);
  const stockBase = useMemo(() => allStocks.filter(s => need.every(tf => s.stage[tf] === want) && matchesQ(s)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [allStocks, need, want, q]);
  const listed: Array<{ sector: string }> = view === "events" ? base : stockBase;
  const sectors = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of listed) n.set(r.sector, (n.get(r.sector) ?? 0) + 1);
    if (sector !== "ALL" && !n.has(sector)) n.set(sector, 0);
    return [...n].sort((a, b) => a[0].localeCompare(b[0]));
  }, [listed, sector]);
  const inSector = (s: { sector: string }) => sector === "ALL" || s.sector === sector;
  const rows = useMemo(() => base.filter(inSector).sort(ORDER[sort]),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [base, sector, sort]);
  const countIn = (s: Stage2Stock) => STAGE2_TFS.filter(tf => s.stage[tf] === want).length;
  const stocks = useMemo(() => stockBase.filter(inSector).sort((a, b) =>
    stockSort === "name" ? a.symbol.localeCompare(b.symbol)
      : stockSort === "change" ? b.changePct - a.changePct
        : countIn(b) - countIn(a) || b.changePct - a.changePct),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [stockBase, sector, stockSort, want]);

  const selected = rows.find(r => r.id === selectedId) ?? rows[0] ?? null;
  const selStock = stocks.find(s => s.symbol === selectedSym) ?? stocks[0] ?? null;
  const chartReq = view === "events"
    ? (selected ? { symbol: selected.symbol, tf: selected.tf, session: selected.session } : null)
    : (selStock && result ? { symbol: selStock.symbol, tf: chartTf, session: result.session } : null);
  const chartKey = chartReq ? `${chartReq.symbol}|${chartReq.tf}|${chartReq.session}` : null;

  useEffect(() => {
    if (!chartReq || !chartKey || charts[chartKey]) return;
    let live = true;
    setChartState("loading");
    runChart({ data: chartReq })
      .then(c => { if (live) { setCharts(m => ({ ...m, [chartKey]: c })); setChartState("idle"); } })
      .catch(() => live && setChartState("error"));
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartKey, charts, runChart]);

  // ↑ / ↓ and Prev / Next move through the list; only the list box scrolls.
  const ids = view === "events" ? rows.map(r => r.id) : stocks.map(s => s.symbol);
  const current = view === "events" ? selected?.id : selStock?.symbol;
  const listRef = useRef<HTMLDivElement>(null);
  const stepRef = useRef<(by: number) => void>(() => {});
  stepRef.current = (by: number) => {
    if (!ids.length) return;
    const at = current == null ? -1 : ids.indexOf(current);
    const next = ids[at < 0 ? 0 : Math.min(ids.length - 1, Math.max(0, at + by))]!;
    if (view === "events") setSelectedId(next); else setSelectedSym(next);
    requestAnimationFrame(() => {
      const box = listRef.current, row = box?.querySelector<HTMLElement>(`[data-row="${CSS.escape(next)}"]`);
      if (!box || !row) return;
      const b = box.getBoundingClientRect(), r = row.getBoundingClientRect(), head = box.querySelector("thead")?.getBoundingClientRect().height ?? 0;
      if (r.top < b.top + head) box.scrollTop -= b.top + head - r.top; else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
    });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName))) return;
      e.preventDefault(); stepRef.current(e.key === "ArrowDown" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const busy = state === "loading", at = current == null ? -1 : ids.indexOf(current);
  const nav = { at, total: ids.length, onStep: (by: number) => stepRef.current(by) };
  const byStage = (tf: Stage2Tf, s: Stage) => allStocks.filter(x => x.stage[tf] === s).length;
  const chart = chartKey ? charts[chartKey] : undefined;
  const wantName = `Stage ${want}`;

  return (
    <div className="min-h-screen">
      <AppHeader page="/stage2" />
      <AppMain title="Stage 2">
        <Toolbar label="Stage 2 controls">
          <ToolbarRow>
            <Field label="View"><Seg value={view} options={VIEWS} label="View" render={v => (v === "stocks" ? "Stocks by stage" : "Events")}
              title={v => (v === "stocks" ? "The stage each stock is in now, on every timeframe" : "Stage 2 turns, bases and volume breakouts (the spec's output)")} onChange={setView} /></Field>
            <Field label="Session">
              <select aria-label="Session" className={selectClass} value={offset} onChange={e => { const o = Number(e.target.value); setOffset(o); setSelectedId(null); void refresh(o); }}>
                {[...(result?.sessions ?? [])].reverse().map((d, i) => <option key={d} value={i}>{i === 0 ? `${d} (latest)` : d}</option>)}
              </select>
            </Field>
            {view === "stocks" ? (
              <>
                <Field label="In stage"><Seg value={want} options={WANT} label="In stage" render={s => `Stage ${s}`} title={s => STAGE_NAMES[s]} onChange={v => { setWant(v); setSelectedSym(null); }} /></Field>
                <Field label="On every one of"><MultiSegmented value={need} options={STAGE2_TFS} label="Timeframes that must be in the stage" render={tfLabel} onChange={v => { setNeed(v); setSelectedSym(null); }} /></Field>
                <Field label="Sort">
                  <select aria-label="Sort" className={selectClass} value={stockSort} onChange={e => setStockSort(e.target.value as StockSortId)}>
                    {STOCK_SORTS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </Field>
              </>
            ) : (
              <>
                <Field label="Timeframe"><MultiSegmented value={tfs} options={STAGE2_TFS} label="Timeframe" render={tfLabel} onChange={v => { setTfs(v); setSelectedId(null); }} /></Field>
                <Field label="Status"><Seg value={status} options={STATUSES} label="Status" render={v => (v === "ALL" ? "All" : v === "breakout" ? "Breakout" : v === "turned" ? "Turned" : "Failed")}
                  title={v => (v === "turned" ? "Turned up, no volume breakout yet: watchlist" : v === "failed" ? "Stage 4 came before a breakout" : undefined)} onChange={v => { setStatus(v); setSelectedId(null); }} /></Field>
                <Field label="Sort">
                  <select aria-label="Sort" className={selectClass} value={sort} onChange={e => setSort(e.target.value as SortId)}>
                    {SORTS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </Field>
                <Field label="Score">
                  <select aria-label="Minimum score" className={selectClass} value={minScore} onChange={e => { setMinScore(Number(e.target.value)); setSelectedId(null); }}>
                    {MIN_SCORES.map(s => <option key={s} value={s}>{s ? `${s}+` : "All scores"}</option>)}
                  </select>
                </Field>
              </>
            )}
            <Button size="sm" variant="outline" onClick={() => refresh(offset, true)} disabled={busy}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
            <div className="flex w-full flex-col gap-1 sm:ml-auto sm:w-auto sm:items-end"><Note>{busy && <LoaderCircle size={12} className="animate-spin" />}{message}</Note></div>
          </ToolbarRow>
        </Toolbar>

        {busy && !result ? (
          <div className="empty-state min-h-[50vh] rounded-lg border border-border bg-card"><LoaderCircle className="animate-spin" size={24} /><p>{message}</p><p>The whole stock list is fetched in batches and scanned on 1, 5, 30 minutes and daily; the first load can take a minute or two.</p></div>
        ) : state === "error" && !result ? (
          <div className="empty-state min-h-[50vh] rounded-lg border border-border bg-card"><TriangleAlert size={24} /><p>{message}</p><Button variant="primary" onClick={() => refresh(offset, true)}>Try again</Button></div>
        ) : result && (
          <>
            <section aria-label="Summary" className="flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3 xl:flex-row xl:items-center">
              <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6 xl:flex xl:gap-x-7">
                <Stat label="In Stage 2 now" value={<span className="flex flex-wrap gap-x-2.5 text-xs font-normal">{STAGE2_TFS.map(tf => <span key={tf}><StageBadge stage={2} tf={tf} /> {byStage(tf, 2)}</span>)}</span>} />
                <Stat label="Stage 2 on 5m + 30m + 1D" value={allStocks.filter(s => s.stage[5] === 2 && s.stage[30] === 2 && s.stage[375] === 2).length} className="text-positive" />
                <Stat label="Breakouts" value={all.filter(r => r.status === "breakout").length} className="text-positive" />
                <Stat label="Turned (watch)" value={all.filter(r => r.status === "turned").length} />
                <Stat label="Failed" value={all.filter(r => r.status === "failed").length} className="text-failed" />
              </div>
              <p className="text-xs text-muted-foreground xl:ml-auto xl:max-w-[380px] xl:text-right">
                Stage 2 = close above a rising 150-bar-equivalent MA (150 minutes intraday, 150 days daily); Stage 4 = below a falling one; 1 and 3 = basing and topping in between. Not backtested in this app yet.
              </p>
            </section>

            <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
              <section aria-label={view === "events" ? "Events" : "Stocks"} style={topHeight ? ({ "--list-h": `${topHeight}px` } as React.CSSProperties) : undefined} className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card xl:h-[var(--list-h)] xl:self-start">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
                  <b className="flex items-center gap-1.5 text-sm font-semibold"><Mountain size={14} />{view === "events" ? "Stage 2 events" : `In ${wantName}`}</b>
                  {view === "events"
                    ? <Note>{rows.length} shown · <span className="text-positive">{rows.filter(r => r.status === "breakout").length} BO</span> · {rows.filter(r => r.status === "turned").length} turned · <span className="text-failed">{rows.filter(r => r.status === "failed").length} failed</span></Note>
                    : <Note>{stocks.length} stocks{need.length ? ` · ${need.map(tfShort).join(" + ")}` : " · any timeframe"}</Note>}
                </div>
                <div className="flex flex-col gap-2 border-b border-border p-3">
                  <SearchBox value={q} onChange={setQ} placeholder="Stock or sector" label="Search" className="w-full" />
                  <select aria-label="Sector" className={cn(selectClass, "w-full")} value={sector} onChange={e => { setSector(e.target.value); setSelectedId(null); setSelectedSym(null); }}>
                    <option value="ALL">All sectors ({listed.length})</option>
                    {sectors.map(([name, count]) => <option key={name} value={name}>{name} ({count})</option>)}
                  </select>
                </div>
                <div ref={listRef} className="thin-scrollbar max-h-[480px] overflow-auto xl:max-h-none xl:min-h-0 xl:flex-1">
                  {view === "events" ? (
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 z-10 bg-muted text-muted-foreground"><tr>{["Stock", "Score", "Status"].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                      <tbody>
                        {!rows.length && <tr><td colSpan={3} className="px-3 py-10 text-center text-muted-foreground">{all.length ? "Nothing matches these filters. Try “All scores”." : "No Stage 2 events on this session."}</td></tr>}
                        {rows.map(r => {
                          const on = r.id === selected?.id, now = stockBy.get(r.symbol)?.stage[r.tf];
                          return (
                            <tr key={r.id} data-row={r.id} onClick={() => setSelectedId(r.id)} aria-selected={on} className={cn("cursor-pointer border-t border-border hover:bg-accent", on && "bg-primary/5")}>
                              <td className="px-3 py-2"><b className="font-mono font-semibold">{r.symbol}</b><span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">{now != null && <StageBadge stage={now} />}{tfLabel(r.tf)} · turn {hm(r.turnTime)}</span></td>
                              <td className={td}><b className="font-medium">{r.score}</b><span className="block text-[11px] text-muted-foreground">{scoreBand(r.score).label}</span></td>
                              <td className={td}><StatusPill r={r} />{r.status === "breakout" && r.breakoutVolX != null ? <span className="mt-0.5 block text-[11px] text-muted-foreground">vol {r.breakoutVolX}×</span> : r.status === "turned" && r.priceBreakTime ? <span className="mt-0.5 block text-[11px] text-muted-foreground">price out {hm(r.priceBreakTime)}</span> : null}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 z-10 bg-muted text-muted-foreground"><tr>{["Stock", "Stage now", "Chg"].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                      <tbody>
                        {!stocks.length && <tr><td colSpan={3} className="px-3 py-10 text-center text-muted-foreground">No stock is in {wantName} on {need.map(tfLabel).join(", ")} together. Untick a timeframe.</td></tr>}
                        {stocks.map(s => {
                          const on = s.symbol === selStock?.symbol;
                          return (
                            <tr key={s.symbol} data-row={s.symbol} onClick={() => setSelectedSym(s.symbol)} aria-selected={on} className={cn("cursor-pointer border-t border-border hover:bg-accent", on && "bg-primary/5")}>
                              <td className="px-3 py-2"><b className="font-mono font-semibold">{s.symbol}</b><span className="mt-0.5 block max-w-[120px] truncate text-[11px] text-muted-foreground">{s.sector}</span></td>
                              <td className={td}><span className="grid grid-cols-2 gap-1">{STAGE2_TFS.map(tf => <StageBadge key={tf} stage={s.stage[tf]} tf={tf} dim={s.stage[tf] !== want} />)}</span></td>
                              <td className={cn(td, "text-right tabular-nums", upDown(s.changePct))}>{signed(s.changePct)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
                <p className="mt-auto border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
                  {view === "events"
                    ? "Best 3 non-overlapping events per stock and timeframe; the badge is the stock's stage now. Scores under 40 are hidden by default. ↑ ↓ move through the list."
                    : `Stocks whose last bar is in ${wantName} on every picked timeframe (none picked = all stocks). Faded badges are the other timeframes. ↑ ↓ move through the list.`}
                </p>
              </section>

              {view === "events"
                ? <Detail row={selected} stock={selected ? stockBy.get(selected.symbol) : undefined} chart={chart} chartState={chartState} onTopHeight={setTopHeight} nav={nav} />
                : <StockDetail stock={selStock} session={result.session} tf={chartTf} onTf={setChartTf} bestBy={bestBy} chart={chart} chartState={chartState} onTopHeight={setTopHeight} nav={nav} />}
            </div>
          </>
        )}
      </AppMain>
      <AppFooter>
        Bars: Yahoo Finance 1-minute bars (.NS tickers), the same downloads as the VCP page, with 5 and 30-minute bars built from them, and the Base scanner's daily bars. Detection follows "Stage 2 Intraday Detector" spec v1.0 (rules S1–S3, E1–E5 and its score): a 150-minute SMA, rising if above its value 20 minutes earlier. The spec covers 1 and 5-min. 30-min uses the same minutes (a 5-bar MA, 2-bar minimum base), so it is the loosest. Daily uses Weinstein's 30-week MA (150 days, rising vs 20 days back), 20-day minimum base, turns from the last 60 sessions. Best move after the breakout and close vs base high look ahead: review only. Not trading advice.
      </AppFooter>
    </div>
  );
}

type Nav = { at: number; total: number; onStep: (by: number) => void };

function useTopHeight(onTopHeight: (px: number) => void, key: unknown) {
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = topRef.current; if (!el) return;
    const ro = new ResizeObserver(() => onTopHeight(el.offsetHeight)); ro.observe(el);
    return () => ro.disconnect();
  }, [onTopHeight, key]);
  return topRef;
}

function StockHeader({ symbol, name, sector, stock, session, nav }: { symbol: string; name: string; sector: string; stock: Stage2Stock | undefined; session: string; nav: Nav }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2"><b className="font-mono text-lg font-semibold">{symbol}</b><span className="text-[10px] text-muted-foreground">NSE</span>
          {stock && <span className="flex items-center gap-1 self-center">{STAGE2_TFS.map(t => <StageBadge key={t} stage={stock.stage[t]} tf={t} />)}</span>}</div>
        <p className="truncate text-xs text-muted-foreground">{name} · {sector}</p>
      </div>
      {stock && <div className="ml-auto text-right"><b className="block font-mono text-lg font-semibold tabular-nums">{money(stock.price)}</b><span className={cn("text-xs", upDown(stock.changePct))}>{signed(stock.changePct)} on {session}</span></div>}
      {nav.total > 0 && (
        <div className={cn("flex items-center gap-1.5 border-l border-border pl-3", !stock && "ml-auto")}>
          <Button size="sm" variant="outline" disabled={nav.at <= 0} onClick={() => nav.onStep(-1)} title="Previous (↑)"><ChevronLeft size={14} /> Prev</Button>
          <span className="min-w-[64px] text-center font-mono text-[11px] text-muted-foreground">{nav.at < 0 ? "–" : nav.at + 1} of {nav.total}</span>
          <Button size="sm" variant="outline" disabled={nav.at === nav.total - 1} onClick={() => nav.onStep(1)} title="Next (↓)">Next <ChevronRight size={14} /></Button>
        </div>
      )}
    </div>
  );
}

function ChartBox({ chart, chartState, row, tf, head }: { chart: ChartData | undefined; chartState: "idle" | "loading" | "error"; row: Stage2Row | null; tf: number; head: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground">{head}</div>
      {chart ? <Stage2Chart data={chart} row={row} /> : (
        <div className="empty-state h-[380px] xl:h-[520px]">{chartState === "error" ? <p>Could not load this chart from Yahoo Finance.</p> : <><LoaderCircle className="animate-spin" size={18} /><p>Loading chart…</p></>}</div>
      )}
      <Stage2Legend tf={tf} />
    </section>
  );
}

function TimelinePanel({ tf, timeline }: { tf: Stage2Tf; timeline: Stage2Stock["timeline"][Stage2Tf] }) {
  return (
    <Panel title="Stage timeline" aside={`${tfLabel(tf)} · ${tf === 375 ? "last 60 sessions" : "from the previous session"}`}>
      <ul className="thin-scrollbar max-h-[220px] space-y-1.5 overflow-auto px-3 py-2.5 text-xs">
        {[...timeline].reverse().map((t, k) => (
          <li key={k} className="flex items-center gap-2"><StageBadge stage={t.stage} /><span className="text-muted-foreground">{t.from} → {hm(t.to)}</span><span className="ml-auto font-mono text-[11px] text-muted-foreground">{t.bars} bars</span></li>
        ))}
        {!timeline.length && <li className="text-muted-foreground">No stage data.</li>}
      </ul>
    </Panel>
  );
}

function StockDetail({ stock, session, tf, onTf, bestBy, chart, chartState, nav, onTopHeight }: {
  stock: Stage2Stock | null; session: string; tf: Stage2Tf; onTf: (tf: Stage2Tf) => void; bestBy: Map<string, Stage2Row>;
  chart: ChartData | undefined; chartState: "idle" | "loading" | "error"; nav: Nav; onTopHeight: (px: number) => void;
}) {
  const topRef = useTopHeight(onTopHeight, stock?.symbol);
  if (!stock) return <section className="rounded-lg border border-border bg-card"><div className="empty-state"><Mountain size={20} /><p>Pick a stock to see its stage on every timeframe.</p></div></section>;
  const ev = bestBy.get(`${stock.symbol}|${tf}`) ?? null, s = since(stock, tf);
  return (
    <div className="min-w-0 space-y-3">
      <div ref={topRef} className="space-y-3">
        <StockHeader symbol={stock.symbol} name={stock.name} sector={stock.sector} stock={stock} session={session} nav={nav} />
        <ChartBox chart={chart} chartState={chartState} row={ev} tf={tf} head={<>
          <Seg value={tf} options={STAGE2_TFS} label="Chart timeframe" render={tfLabel} onChange={onTf} />
          <span className="ml-auto"><b className="font-medium text-foreground">{STAGE_NAMES[stock.stage[tf]]}</b>{s ? ` since ${s.open ? "≤ " : ""}${s.from} (${s.bars} bars)` : ""}{ev ? ` · best event: ${ev.status}, score ${ev.score}` : ""}</span>
        </>} />
      </div>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel title="Stage by timeframe" aside="now, at the last bar">
          <table className="w-full text-xs">
            <thead className="text-muted-foreground"><tr>{["Timeframe", "Stage", "Since", "Best event"].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {STAGE2_TFS.map(t => {
                const r = since(stock, t), e = bestBy.get(`${stock.symbol}|${t}`);
                return (
                  <tr key={t} onClick={() => onTf(t)} className={cn("cursor-pointer border-t border-border hover:bg-accent", t === tf && "bg-primary/5")}>
                    <td className={td}>{tfLabel(t)}</td>
                    <td className={td}><StageBadge stage={stock.stage[t]} /> <span className="text-muted-foreground">{STAGE_NAMES[stock.stage[t]].split("· ")[1] ?? ""}</span></td>
                    <td className={cn(td, "text-muted-foreground")}>{r ? `${r.open ? "≤ " : ""}${r.from} · ${r.bars} bars` : "–"}</td>
                    <td className={td}>{e ? <span className="flex items-center gap-1.5"><StatusPill r={e} /><span className="text-muted-foreground">{e.score}</span></span> : <span className="text-muted-foreground">–</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Points items={[{ text: "≤ means the stage was already running when the data starts (2 sessions intraday, 60 days daily). Click a row to chart that timeframe." }]} />
        </Panel>
        <TimelinePanel tf={tf} timeline={stock.timeline[tf]} />
      </div>
    </div>
  );
}

function Detail({ row, stock, chart, chartState, nav, onTopHeight }: {
  row: Stage2Row | null; stock: Stage2Stock | undefined; chart: ChartData | undefined; chartState: "idle" | "loading" | "error"; nav: Nav; onTopHeight: (px: number) => void;
}) {
  const topRef = useTopHeight(onTopHeight, row?.id);
  if (!row) return <section className="rounded-lg border border-border bg-card"><div className="empty-state"><Mountain size={20} /><p>Pick an event to see its review chart.</p></div></section>;
  const band = scoreBand(row.score), timeline = stock?.timeline[row.tf] ?? [];
  return (
    <div className="min-w-0 space-y-3">
      <div ref={topRef} className="space-y-3">
        <StockHeader symbol={row.symbol} name={row.name} sector={row.sector} stock={stock} session={row.session} nav={nav} />
        <ChartBox chart={chart} chartState={chartState} row={row} tf={row.tf} head={<>
          <span><b className="font-medium text-foreground">{row.symbol} · {tfLabel(row.tf)} · Stage 2 score {row.score}/100 · {row.status}</b></span>
          <span className="ml-auto">base {row.baseDepthPct}% deep, {row.baseBars} bars · MA slope {row.maSlopePct}% · flips {row.flips}{row.maxAfterBreakoutPct != null ? ` · after BO max +${row.maxAfterBreakoutPct}%` : ""} · close {signed(row.closeVsBaseHighPct)} vs base high</span>
        </>} />
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <Panel title="Event" aside={<StatusPill r={row} />}>
          <Metrics items={[
            ["Turn (close above rising MA)", `${row.turnTime} · ${money(row.turnClose)} vs MA ${money(row.turnMa)}`],
            ["Base", `${row.baseStart} · ${row.baseBars} bars`],
            ["Base range", `${money(row.baseLow)} – ${money(row.baseHigh)} (${row.baseDepthPct}%)`],
            ["Price out of the base", row.priceBreakTime ?? "–"],
            ["Breakout", row.breakoutTime ? `${row.breakoutTime} · ${money(row.breakoutClose!)} on ${row.breakoutVolX}× volume` : "–"],
            row.failedTime ? ["Failed (Stage 4)", row.failedTime, "text-failed"] : ["Failed (Stage 4)", "–"],
          ]} />
          <Points items={[row.status === "breakout"
            ? { text: `Broke out at ${row.breakoutTime}: the first close above ${money(row.baseHigh)} on ${row.breakoutVolX}× the base's average volume.` }
            : row.status === "failed"
              ? { text: `Failed at ${row.failedTime}: Stage 4 (close below a falling MA) came before a volume breakout.` }
              : { text: `Watch: alert on a ${tfLabel(row.tf)} close above ${money(row.baseHigh)} on ≥ 3× ${row.baseAvgVol.toLocaleString("en-IN")} volume; invalid on Stage 4.${row.priceBreakTime ? ` Price got out at ${row.priceBreakTime} without volume.` : ""}` }]} />
        </Panel>
        <Panel title="Score" aside={<Pill tone={row.score >= 80 ? "positive" : row.score >= 60 ? "watch" : "neutral"}>{row.score}/100 · {band.label}</Pill>}>
          <Metrics items={[
            ["Breakout volume", row.breakoutVolX != null ? `${row.breakoutVolX}× base average` : "– (0 points until a breakout)"],
            ["Base depth", `${row.baseDepthPct}% (tighter scores more)`],
            ["Base length", `${row.baseBars} bars`],
            ["MA slope", `${row.maSlopePct}%`],
            ["Flips (left Stage 2)", String(row.flips)],
            ["Best move after BO (review)", row.maxAfterBreakoutPct != null ? `+${row.maxAfterBreakoutPct}%` : "–", "text-positive"],
          ]} />
          <Points items={[{ text: band.note }]} />
        </Panel>
        <TimelinePanel tf={row.tf} timeline={timeline} />
      </div>
    </div>
  );
}
