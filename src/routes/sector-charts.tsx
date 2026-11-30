import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ArrowDownRight, ArrowUpRight, Boxes, Star, TrendingUp, Activity, Table2, ChevronLeft, ChevronRight, Grid2x2, LayoutList, LoaderCircle, Maximize2, RefreshCw, Rows3, TriangleAlert } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ScreenerSync } from "@/components/ScreenerSync";
import { DataSourcePicker, useDataSource } from "@/components/DataSource";
import { Button } from "@/components/ui/button";
import { CandleChart, ChartKey, EmaVisibilityContext, compactVol, type EmaVisibility, type RsLine } from "@/components/sector-charts/CandleChart";
import { SectorPicker } from "@/components/sector-charts/SectorPicker";
import { StockSearch } from "@/components/sector-charts/StockSearch";
import { useLocalState } from "@/hooks/use-local-state";
import { marketPhase, money } from "@/lib/display";
import { listSectors, loadLeadership, loadLiveQuote, loadStockChart } from "@/lib/sector-charts/sector.functions";
import { DEFAULT_LEADERSHIP_PARAMS, RS_SPANS, normalizeLeadershipParams, type Leadership, type LeadershipParams, type RsSpan } from "@/lib/sector-charts/leadership";
import { LeadershipPanel, RankBadge, ScoreStrip } from "@/components/sector-charts/Leadership";
import {
  BENCHMARKS, BENCH_KEYS, EXCHANGES, LAYOUTS, PERIODS, PERIOD_LABEL, SORTS, SORT_LABEL, TIMEFRAMES, TIMEFRAME_LABEL,
  downFromHigh, fitPeriod, isIntraday, periodsFor, relativeStrength,
  type Bar, type BenchKey, type Exchange, type Layout, type Period, type Quote, type Sort, type StockChart, type Timeframe,
} from "@/lib/sector-charts/types";
import type { SectorGroup } from "@/lib/stock-list";
import type { StockInfo } from "@/lib/stock-types";
import { cn } from "@/lib/utils";

const search = z.object({
  sector: z.string().max(120).optional().catch(undefined),
  tf: z.enum(TIMEFRAMES).optional().catch(undefined),
  period: z.enum(PERIODS).optional().catch(undefined),
  ex: z.enum(EXCHANGES).optional().catch(undefined),
  layout: z.enum(LAYOUTS).optional().catch(undefined),
  sort: z.enum(SORTS).optional().catch(undefined),
  bm: z.enum(BENCH_KEYS).optional().catch(undefined),
  stock: z.string().max(25).optional().catch(undefined),
});

export const Route = createFileRoute("/sector-charts")({
  validateSearch: search,
  loader: () => listSectors(),
  head: () => ({ meta: [{ title: "Sector charts · NSE Sector Charts" }, { name: "description", content: "Every stock in an NSE sector on one page, with 10/21/50 EMAs and volume." }] }),
  component: SectorCharts,
});

type Entry = { state: "loading" | "ready" | "error"; data?: StockChart; error?: string };
const CONCURRENCY = 4;
const pct = (v: number | null | undefined, digits = 2) => (v == null ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`);
const tone = (v: number | null | undefined) => (v == null ? "text-muted-foreground" : v >= 0 ? "text-positive" : "text-failed");
// Auto-refresh during market hours: 1-min charts every minute, others every 2 minutes.
const refreshMs = (tf: Timeframe) => (tf === "1m" ? 60_000 : 120_000);

// Grid view: stocks per row. Narrow screens always drop to 1–2 columns.
// Fewer columns → wider cards → taller charts.
const GRID_COLS = ["1", "2", "3", "4", "5", "6"] as const;
type GridCols = (typeof GRID_COLS)[number];
const GRID_CLASS: Record<GridCols, string> = {
  "1": "grid-cols-1",
  "2": "grid-cols-1 sm:grid-cols-2",
  "3": "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
  "4": "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
  "5": "grid-cols-1 sm:grid-cols-2 lg:grid-cols-5",
  "6": "grid-cols-1 sm:grid-cols-2 lg:grid-cols-6",
};
/** Daily period that suits each stocks-per-row choice (wider cards → longer history). */
const GRID_PERIOD: Record<GridCols, Period> = { "1": "1Y", "2": "6M", "3": "3M", "4": "1M", "5": "1M", "6": "1M" };
const GRID_CHART_H: Record<GridCols, number> = { "1": 520, "2": 300, "3": 220, "4": 180, "5": 150, "6": 130 };

/** A small uppercase caption above one control in the settings row. */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function Segmented<T extends string>({ value, options, label, onChange, render }: { value: T; options: readonly T[]; label: string; onChange: (v: T) => void; render?: (v: T) => React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex gap-0.5 rounded-md bg-muted p-0.5">
      {options.map(o => (
        <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)}
          className={cn("flex h-7 items-center gap-1 rounded px-2.5 text-xs font-medium transition-colors", value === o ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {render ? render(o) : o}
        </button>
      ))}
    </div>
  );
}

function SectorCharts() {
  const sectorsAll = Route.useLoaderData();
  const s = Route.useSearch();
  const navigate = useNavigate({ from: "/sector-charts" });
  const runChart = useServerFn(loadStockChart), runQuote = useServerFn(loadLiveQuote), runLead = useServerFn(loadLeadership);

  const [prefs, setPrefs] = useLocalState("sector-charts-prefs", { hideSmall: false, order: "az" as "az" | "size", auto: true, cols: "1" as GridCols, emaLines: { e10: false, e21: true, e50: true } as EmaVisibility, rankingTable: false, rsLine: true });
  const cols: GridCols = GRID_COLS.includes(prefs.cols) ? prefs.cols : "1"; // older saved prefs may have no cols or "auto"
  // Default: EMA 10 off, EMA 21 and 50 on. (Saved as "emaLines": an earlier version saved all-on as "emas".)
  const emas: EmaVisibility = useMemo(() => ({ e10: prefs.emaLines?.e10 ?? false, e21: prefs.emaLines?.e21 ?? true, e50: prefs.emaLines?.e50 ?? true }), [prefs.emaLines]);
  const sectors = useMemo(() => {
    const list = sectorsAll.filter(g => !prefs.hideSmall || g.stocks.length >= 3);
    return prefs.order === "size" ? [...list].sort((a, b) => b.stocks.length - a.stocks.length || a.sector.localeCompare(b.sector)) : list;
  }, [sectorsAll, prefs.hideSmall, prefs.order]);

  const tf: Timeframe = s.tf ?? "1d";
  // Daily default follows Per row in Grid view (1 → 1Y, 2 → 6M, 3 → 3M, 4–6 → 1M).
  const layout: Layout = s.layout ?? "grid";
  const dailyDefault: Period = layout === "grid" ? GRID_PERIOD[cols] : "1Y";
  const period: Period = fitPeriod(tf, s.period ?? (isIntraday(tf) ? "1S" : dailyDefault));
  const ex: Exchange = s.ex ?? "NSE";
  const sort: Sort = s.sort ?? "leader";
  const index = Math.max(0, sectors.findIndex(g => g.sector === s.sector));
  const group: SectorGroup | undefined = sectors[index];
  const set = useCallback((patch: Partial<z.infer<typeof search>>) => void navigate({ search: prev => ({ ...prev, ...patch }), replace: true }), [navigate]);
  const goSector = useCallback((i: number, stock?: string) => {
    const g = sectors[(i + sectors.length) % sectors.length];
    if (g) set({ sector: g.sector, stock });
  }, [sectors, set]);

  // ---- data: one entry per symbol|exchange|timeframe|period, filled one by one
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const entriesRef = useRef(entries); entriesRef.current = entries;
  const [source, setSource] = useDataSource(); // Yahoo or Zerodha
  const keyOf = useCallback((sym: string) => `${source}|${sym}|${ex}|${tf}|${period}`, [source, ex, tf, period]);
  const gen = useRef(0);
  const bm: BenchKey = s.bm ?? "500";
  const bench = BENCHMARKS[ex][bm];

  const loadQueue = useCallback((symbols: string[], refresh = false) => {
    const id = ++gen.current;
    const todo = symbols.filter(sym => refresh || entriesRef.current[keyOf(sym)]?.state !== "ready");
    let next = 0;
    const worker = async () => {
      while (next < todo.length && id === gen.current) {
        const sym = todo[next++]!;
        const key = keyOf(sym);
        setEntries(m => (m[key]?.state === "ready" && refresh ? m : { ...m, [key]: { ...m[key], state: m[key]?.data ? "ready" : "loading" } }));
        try {
          const data = await runChart({ data: { symbol: sym, exchange: ex, timeframe: tf, period, refresh, source } });
          setEntries(m => ({ ...m, [key]: { state: "ready", data } }));
        } catch (e) {
          const error = e instanceof Error ? e.message : "Could not load";
          setEntries(m => (m[key]?.data ? m : { ...m, [key]: { state: "error", error } }));
        }
      }
    };
    void Promise.all(Array.from({ length: CONCURRENCY }, worker));
  }, [keyOf, runChart, ex, tf, period, source]);

  const symbols = useMemo(() => group?.stocks.map(x => x.symbol) ?? [], [group]);
  // Focus view loads the open stock first.
  const focusFirst = layout === "focus" && s.stock && symbols.includes(s.stock) ? [s.stock, ...symbols.filter(x => x !== s.stock)] : symbols;
  const queueKey = `${source}|${bench.symbol}|${focusFirst.join(",")}|${ex}|${tf}|${period}`;
  useEffect(() => { loadQueue([bench.symbol, ...focusFirst]); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueKey]);
  const refreshAll = () => loadQueue([bench.symbol, ...symbols], true);
  const refreshRef = useRef(refreshAll); refreshRef.current = refreshAll;
  useEffect(() => {
    if (!prefs.auto || !isIntraday(tf)) return;
    const t = setInterval(() => { if (marketPhase().open) refreshRef.current(); }, refreshMs(tf));
    return () => clearInterval(t);
  }, [prefs.auto, tf]);

  // ---- leadership score: daily data for the whole sector, scored on the server with the user's settings
  const [savedParams, setSavedParams] = useLocalState("leadership-params", DEFAULT_LEADERSHIP_PARAMS as LeadershipParams);
  const leadParams = useMemo(() => normalizeLeadershipParams(savedParams), [savedParams]);
  const leadKey = `${source}|${ex}|${bench.symbol}|${symbols.join(",")}|${JSON.stringify(leadParams)}`;
  const [lead, setLead] = useState<{ key: string; state: "loading" | "ready" | "error"; scores: Leadership[]; index: string; error?: string }>({ key: "", state: "loading", scores: [], index: "Nifty 500" });
  useEffect(() => {
    if (!symbols.length) return;
    let on = true;
    setLead(l => ({ key: leadKey, state: "loading", scores: l.key === leadKey ? l.scores : [], index: l.index }));
    runLead({ data: { symbols, exchange: ex, source, params: leadParams, rsBench: bench.symbol } })
      .then(r => on && setLead({ key: leadKey, state: "ready", scores: r.scores, index: r.index }))
      .catch(e => on && setLead({ key: leadKey, state: "error", scores: [], index: "Nifty 500", error: e instanceof Error ? e.message : "Could not score the sector" }));
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadKey]);
  const leadBySymbol = useMemo(() => new Map((lead.key === leadKey ? lead.scores : []).map(x => [x.symbol, x])), [lead, leadKey]);

  // ---- derived rows
  const benchEntry = entries[keyOf(bench.symbol)];
  const benchPct = benchEntry?.data?.periodChangePct ?? null;
  // RS line: each bar's close ÷ the benchmark's close at the same time (or its latest bar before it).
  // Blue dots (daily charts): days the server found a new 52-week RS high.
  const benchBars = benchEntry?.data?.bars;
  const rsOn = prefs.rsLine ?? true;
  const rsLineFor = useCallback((bars: Bar[] | undefined, highs: string[] | undefined): RsLine | null => {
    if (!rsOn || !bars?.length || !benchBars?.length) return null;
    let j = 0;
    const values = bars.map(b => {
      while (j + 1 < benchBars.length && benchBars[j + 1]!.t <= b.t) j++;
      const ic = benchBars[j]!.t <= b.t ? benchBars[j]!.c : null;
      return ic ? b.c / ic : null;
    });
    let dots: Set<number> | undefined;
    if (!isIntraday(tf) && highs?.length) {
      const want = new Set(highs), day = (t: number) => new Date((t + 5.5 * 3600) * 1000).toISOString().slice(0, 10);
      dots = new Set(bars.flatMap((b, i) => (want.has(day(b.t)) ? [i] : [])));
    }
    return { values, dots, bench: bench.name };
  }, [rsOn, benchBars, tf, bench.name]);
  const rows = useMemo(() => {
    const base = (group?.stocks ?? []).map(st => {
      const e = entries[keyOf(st.symbol)];
      const chg = e?.data?.periodChangePct ?? null;
      const lead = leadBySymbol.get(st.symbol);
      return { ...st, entry: e, chg, rs: relativeStrength(chg, benchPct), off52: downFromHigh(e?.data?.quote.price, e?.data?.quote.high52), lead, rsLine: rsLineFor(e?.data?.bars, lead?.rsHighs) };
    });
    const nullLast = (a: number | null, b: number | null, dir: 1 | -1) => (a == null ? (b == null ? 0 : 1) : b == null ? -1 : (b - a) * dir);
    if (sort === "leader") base.sort((a, b) => nullLast(a.lead?.score ?? null, b.lead?.score ?? null, 1));
    if (sort === "rs") base.sort((a, b) => nullLast(a.rs, b.rs, 1));
    if (sort === "rsWeak") base.sort((a, b) => nullLast(a.rs, b.rs, -1));
    if (sort === "gain") base.sort((a, b) => nullLast(a.chg, b.chg, 1));
    if (sort === "loss") base.sort((a, b) => nullLast(a.chg, b.chg, -1));
    if (sort === "nearHigh") base.sort((a, b) => nullLast(a.off52, b.off52, 1));
    if (sort === "offHigh") base.sort((a, b) => nullLast(a.off52, b.off52, -1));
    return base;
  }, [group, entries, keyOf, benchPct, sort, leadBySymbol, rsLineFor]);
  const loaded = rows.filter(r => r.entry?.state === "ready");
  const failed = rows.filter(r => r.entry?.state === "error").length;
  const avg = loaded.length ? loaded.reduce((a, r) => a + (r.chg ?? 0), 0) / loaded.length : null;
  // Today's % change vs previous close, the same on every timeframe/period.
  const dayVals = loaded.map(r => r.entry?.data?.quote.changePct).filter((v): v is number => v != null);
  const dayAvg = dayVals.length ? dayVals.reduce((a, v) => a + v, 0) / dayVals.length : null;
  const up = loaded.filter(r => (r.chg ?? 0) > 0).length, down = loaded.filter(r => (r.chg ?? 0) < 0).length;
  const dayUp = dayVals.filter(v => v > 0).length, dayDown = dayVals.filter(v => v < 0).length;
  const sectorAvg = useCallback((sector: string) => {
    const g = sectorsAll.find(x => x.sector === sector);
    const vals = g?.stocks.map(st => entries[keyOf(st.symbol)]?.data?.periodChangePct).filter((v): v is number => v != null) ?? [];
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }, [sectorsAll, entries, keyOf]);

  // ---- focus view
  const focusIdx = Math.max(0, rows.findIndex(r => r.symbol === s.stock));
  const focus = rows[focusIdx];
  const stepStock = (d: 1 | -1) => {
    const i = focusIdx + d;
    if (i >= rows.length) goSector(index + 1);
    else if (i < 0) { const g = sectors[(index - 1 + sectors.length) % sectors.length]; goSector(index - 1, g?.stocks.at(-1)?.symbol); }
    else set({ stock: rows[i]?.symbol });
  };
  const openFocus = (sym: string) => set({ layout: "focus", stock: sym });
  const runQuoteSrc = useCallback((a: { data: { symbol: string; exchange: Exchange } }) => runQuote({ data: { ...a.data, source } }), [runQuote, source]);
  // Search result: jump to the stock's sector and show it in Focus view. If that
  // sector is hidden by "Skip sectors with 1–2 stocks", show small sectors again.
  const pickStock = (symbol: string, sector: string) => {
    if (!sectors.some(g => g.sector === sector)) setPrefs({ ...prefs, hideSmall: false });
    set({ sector, layout: "focus", stock: symbol });
  };

  // ---- keyboard: [ ] sector, ← → stock (focus), g f l layout, Esc back to grid
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = e => {
    const t = e.target as HTMLElement | null;
    if (t && (t.closest("input, textarea, select, [cmdk-root]") || t.isContentEditable) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "/") document.getElementById("stock-search")?.focus();
    else if (e.key === "]") goSector(index + 1);
    else if (e.key === "[") goSector(index - 1);
    else if (layout === "focus" && e.key === "ArrowRight") stepStock(1);
    else if (layout === "focus" && e.key === "ArrowLeft") stepStock(-1);
    else if (e.key === "Escape" && layout === "focus") set({ layout: "grid" });
    else if (e.key === "g") set({ layout: "grid" });
    else if (e.key === "f") set({ layout: "focus" });
    else if (e.key === "l") set({ layout: "list" });
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const total = rows.length, done = loaded.length + failed;
  const busy = rows.some(r => r.entry?.state === "loading");

  return (
    <EmaVisibilityContext.Provider value={emas}>
    <div className="min-h-screen">
      <header className="app-header">
        <div className="brand-mark"><Boxes size={17} /></div>
        <div><b>NSE Sector Charts</b><span>Sector charts</span></div>
        <nav>
          <Button size="sm" variant="active" aria-current="page"><LayoutList size={14} />Sector charts</Button>
          <Button asChild size="sm" variant="ghost"><Link to="/sector-overview"><Table2 size={14} />Sector overview</Link></Button>
          <Button asChild size="sm" variant="ghost"><Link to="/leadership-board"><Star size={14} />Leadership board</Link></Button>
          <Button asChild size="sm" variant="ghost"><Link to="/near-highs"><TrendingUp size={14} />Near 52W high</Link></Button>
          <Button asChild size="sm" variant="ghost"><Link to="/market-breadth"><Activity size={14} />Market breadth</Link></Button>
        </nav>
        <div className="market-pill">
          {benchEntry?.data && <span className="hidden items-center gap-1 lg:flex">{bench.name} <b className={tone(benchPct)}>{pct(benchPct)}</b><small>{PERIOD_LABEL[period].toLowerCase()}</small></span>}
          <i className={marketPhase().open ? "!bg-positive" : ""} />{marketPhase().label}
        </div>
        <ScreenerSync />
        <ThemeToggle />
      </header>

      <main className="app-main space-y-3">
        {/* Page title for screen readers only; the header already says "Sector charts". */}
        <h1 className="sr-only">Sector charts</h1>

        {/* Controls */}
        {/* Two rows: which sector (top), how to show it (bottom). */}
        <section aria-label="Sector controls" className="rounded-md border border-border bg-card">
          <div className="flex flex-wrap items-end gap-2 p-3">
            <Button variant="outline" className="h-9" onClick={() => goSector(index - 1)} aria-label="Previous sector" title="Previous sector ( [ )"><ChevronLeft size={16} />Prev</Button>
            <SectorPicker sectors={sectors} value={group?.sector ?? ""} index={index} onChange={sector => set({ sector, stock: undefined })} avg={sectorAvg} />
            <Button variant="primary" className="h-9" onClick={() => goSector(index + 1)} aria-label="Next sector" title="Next sector ( ] )">Next sector<ChevronRight size={16} /></Button>
            <div className="w-full sm:ml-auto sm:w-auto"><StockSearch sectors={sectorsAll} onPick={pickStock} /></div>
          </div>
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3 border-t border-border px-3 py-3">
            <DataSourcePicker value={source} onChange={setSource} />
            <Field label="Exchange"><Segmented value={ex} options={EXCHANGES} label="Exchange" onChange={v => set({ ex: v })} /></Field>
            <Field label="Timeframe"><Segmented value={tf} options={TIMEFRAMES} label="Timeframe" render={v => TIMEFRAME_LABEL[v]} onChange={v => set({ tf: v, period: !isIntraday(v) && isIntraday(tf) ? dailyDefault : fitPeriod(v, period) })} /></Field>
            <Field label="Period"><Segmented value={period} options={periodsFor(tf)} label="Period" render={v => PERIOD_LABEL[v]} onChange={v => set({ period: v })} /></Field>
            <Field label="RS vs"><Segmented value={bm} options={BENCH_KEYS} label="Relative strength benchmark" render={v => BENCHMARKS[ex][v].name} onChange={v => set({ bm: v })} /></Field>
            <Field label="Sort">
              <select value={sort} aria-label="Sort" onChange={e => set({ sort: e.target.value as Sort })} className="h-8 rounded-md border border-input bg-card px-2 text-xs">
                {SORTS.map(o => <option key={o} value={o}>{SORT_LABEL[o]}</option>)}
              </select>
            </Field>
            <Field label="Layout">
              <Segmented value={layout} options={LAYOUTS} label="Layout" onChange={v => set({ layout: v })}
                render={v => v === "grid" ? <><Grid2x2 size={13} />Grid</> : v === "focus" ? <><Maximize2 size={13} />Focus</> : <><Rows3 size={13} />List</>} />
            </Field>
            {layout === "grid" && <Field label="Per row"><Segmented value={cols} options={GRID_COLS} label="Stocks per row" onChange={v => { setPrefs({ ...prefs, cols: v }); if (!isIntraday(tf)) set({ period: GRID_PERIOD[v] }); }} /></Field>}
          </div>
        </section>

        {/* Summary */}
        <section aria-label="Sector summary" className="flex flex-wrap items-center gap-x-7 gap-y-3 rounded-md border border-border bg-card px-4 py-3">
          <Stat label="Avg day change" value={pct(dayAvg)} className={tone(dayAvg)} />
          <Stat label="Up / down today" value={`${dayUp} / ${dayDown}`} />
          <Stat label={`Avg change · ${PERIOD_LABEL[period]}`} value={pct(avg)} className={tone(avg)} />
          <Stat label={`Up / down · ${PERIOD_LABEL[period]}`} value={`${up} / ${down}`} />
          <div className="ml-auto flex min-w-[240px] flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{busy ? <span className="flex items-center gap-1"><LoaderCircle size={12} className="animate-spin" />Loading charts one by one</span> : "Charts loaded"} · <b className="text-foreground">{loaded.length} of {total}</b>{failed > 0 && <span className="text-failed"> · {failed} failed</span>}</span>
              <span className="flex items-center gap-2">
                <label className="flex items-center gap-1" title="Refresh intraday charts during market hours"><input type="checkbox" checked={prefs.auto} onChange={e => setPrefs({ ...prefs, auto: e.target.checked })} />Auto</label>
                <Button size="sm" variant="ghost" onClick={refreshAll} disabled={busy}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-[width]" style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></div>
          </div>
        </section>

        {group && <LeadershipPanel scores={lead.key === leadKey ? lead.scores : []} state={lead.key === leadKey ? lead.state : "loading"} error={lead.error} indexName={lead.index}
          open={prefs.rankingTable ?? false} onToggle={() => setPrefs({ ...prefs, rankingTable: !(prefs.rankingTable ?? false) })} onPick={openFocus}
          params={leadParams} onParams={setSavedParams} />}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <ChartKey intraday={isIntraday(tf)} emas={emas} onToggleEma={(k, on) => setPrefs({ ...prefs, emaLines: { ...emas, [k]: on } })}
            rsLine={{ on: prefs.rsLine ?? true, bench: bench.name, onToggle: on => setPrefs({ ...prefs, rsLine: on }) }} />
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
            <span>RS = % change vs {bench.name} over the same period</span>
            <label className="flex items-center gap-1"><input type="checkbox" checked={prefs.hideSmall} onChange={e => setPrefs({ ...prefs, hideSmall: e.target.checked })} />Skip sectors with 1–2 stocks</label>
            <label className="flex items-center gap-1">Next goes
              <select value={prefs.order} onChange={e => setPrefs({ ...prefs, order: e.target.value as "az" | "size" })} className="h-6 rounded border border-input bg-card px-1 text-[11px]">
                <option value="az">A–Z</option><option value="size">largest sector first</option>
              </select></label>
            <span className="hidden md:inline">Keys: / search · [ ] sector · ← → stock · g f l layout</span>
          </div>
        </div>

        {!group ? (
          <div className="empty-state min-h-[40vh]"><TriangleAlert size={22} /><p>No sectors in the stock list.</p></div>
        ) : layout === "grid" ? (
          <div className={cn("grid gap-3", GRID_CLASS[cols])}>
            {rows.map(r => <StockCard key={r.symbol} row={r} tf={tf} period={period} ex={ex} chartH={GRID_CHART_H[cols]} onOpen={() => openFocus(r.symbol)} onRetry={() => loadQueue([r.symbol], true)} />)}
          </div>
        ) : layout === "focus" && focus ? (
          <FocusView row={focus} rows={rows} pos={focusIdx} tf={tf} period={period} ex={ex} benchName={bench.name} runQuote={runQuoteSrc}
            onStep={stepStock} onPick={sym => set({ stock: sym })} lastSector={index === sectors.length - 1} />
        ) : (
          <div className="flex min-w-0 flex-col gap-3">
            {rows.map(r => <ListRow key={r.symbol} row={r} tf={tf} period={period} ex={ex} onOpen={() => openFocus(r.symbol)} onRetry={() => loadQueue([r.symbol], true)} />)}
          </div>
        )}

        <div className="flex justify-center gap-2 pt-2">
          <Button variant="outline" onClick={() => goSector(index - 1)}><ChevronLeft size={16} />{sectors[(index - 1 + sectors.length) % sectors.length]?.sector}</Button>
          <Button variant="primary" onClick={() => { goSector(index + 1); window.scrollTo({ top: 0 }); }}>Next: {sectors[(index + 1) % sectors.length]?.sector}<ChevronRight size={16} /></Button>
        </div>
      </main>
      <footer>Bars: {source === "zerodha" ? "Zerodha (Kite Connect)" : `Yahoo Finance (${ex === "NSE" ? ".NS" : ".BO"} tickers)`}. Live quote in Focus view: {ex === "NSE" ? "nseindia.com" : "bseindia.com"}, falling back to the chart's data. Data can be delayed. Not financial advice.</footer>
    </div>
    </EmaVisibilityContext.Provider>
  );
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</span>
      <b className={cn("font-mono text-base", className)}>{value}</b>
    </div>
  );
}

type Row = { symbol: string; name: string; info?: StockInfo | undefined; entry: Entry | undefined; chg: number | null; rs: number | null; off52: number | null; lead?: Leadership | undefined; rsLine?: RsLine | null };
type ViewProps = { row: Row; tf: Timeframe; period: Period; ex: Exchange };

function Placeholder({ entry, height, onRetry }: { entry: Entry | undefined; height: number; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded bg-muted/60 text-xs text-muted-foreground" style={{ height }}>
      {entry?.state === "error" ? (
        <><span className="flex items-center gap-1 px-3 text-center text-failed"><TriangleAlert size={13} className="shrink-0" />{entry.error}</span><Button size="sm" variant="ghost" onClick={onRetry}>Try again</Button></>
      ) : entry?.state === "loading" ? <span className="flex items-center gap-1"><LoaderCircle size={13} className="animate-spin" />Loading…</span> : <span>Queued</span>}
    </div>
  );
}

/** Exchange the bars came from; flagged when the source had no data under the plain ticker (e.g. NSE → BSE, or an SME listing). */
function ExLabel({ d, ex }: { d: StockChart | undefined; ex: Exchange }) {
  const zerodha = d?.quote.source === "Zerodha";
  const plain = d ? (zerodha ? `${ex}:${d.symbol}` : `${d.symbol}.${ex === "BSE" ? "BO" : "NS"}`) : "";
  if (!d || d.ticker === plain || d.symbol.startsWith("^")) return <>{ex}</>;
  return <span className="text-watch" title={`No data for ${plain} on ${zerodha ? "Zerodha" : "Yahoo Finance"}, showing ${d.ticker}`}>{d.ticker}</span>;
}

/** "History before 17 Aug 2026 from BSE": the stock listed recently on this exchange, so older daily candles come from the other one. */
function JoinedNote({ d }: { d: StockChart | undefined }) {
  if (!d?.joined) return null;
  const until = new Date(`${d.joined.until}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return <span className="text-watch" title={`${d.symbol} was listed recently on ${d.exchange}. Daily candles up to ${until} are from ${d.joined.from} (volume scaled to ${d.exchange}'s), so EMAs, the 52-week high, RS and the Leadership score use the full history.`}>History before {until} from {d.joined.from}</span>;
}

/** ₹ crore, shortened past 1 lakh crore: "₹734 Cr", "₹18.6L Cr". */
const capCr = (v: number | null | undefined) =>
  v == null ? "–" : v >= 1e5 ? `₹${(v / 1e5).toFixed(1)}L Cr` : `₹${Math.round(v).toLocaleString("en-IN")} Cr`;

/** Screener fundamentals under the stock name (only after a Screener sync). */
function InfoLine({ info }: { info?: StockInfo | undefined }) {
  if (!info) return null;
  const g = (v: number | null) => (v == null ? <span>–</span> : <span className={tone(v)}>{pct(v, 1)}</span>);
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-muted-foreground">
      <span title="Market capitalisation (Screener)">MCap {capCr(info.marketCapCr)}</span>
      <span title="Quarterly sales vs the same quarter last year (Screener)">Sales {g(info.salesQtrVarPct)}</span>
      <span title="Quarterly net profit (PAT) vs the same quarter last year (Screener)">PAT {g(info.profitQtrVarPct)}</span>
      {info.upcomingResult && <span className="text-watch" title="Upcoming result date (Screener)">Result {info.upcomingResult}</span>}
      {info.sme && <span className="rounded bg-muted px-1" title="Listed on the SME platform">SME</span>}
    </span>
  );
}

/** Today's change vs the previous close, e.g. "1D +1.25%". */
function DayChange({ v, className }: { v: number | null | undefined; className?: string }) {
  if (v == null) return null;
  return <span className={cn("font-mono", tone(v), className)} title="Today's change vs the previous close">1D {pct(v)}</span>;
}

/** Change over the selected period, labelled with it, e.g. "1Y +88.84%". */
function PeriodChange({ v, period, className }: { v: number | null; period: Period; className?: string }) {
  return <span className={cn("font-mono", tone(v), className)} title={`Change over ${PERIOD_LABEL[period]}`}>{PERIOD_LABEL[period]} {pct(v)}</span>;
}

function HighBadge({ off }: { off: number | null }) {
  if (off == null) return null;
  return <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground" title="Distance below the 52-week high">52W H {off === 0 ? "at high" : `${off.toFixed(1)}%`}</span>;
}

function RsBadge({ rs }: { rs: number | null }) {
  if (rs == null) return null;
  return <span className={cn("rounded px-1.5 py-0.5 font-mono text-[10px]", rs >= 0 ? "bg-positive/10 text-positive" : "bg-failed/10 text-failed")} title="Relative strength vs the index over this period">RS {pct(rs)}</span>;
}

/** "RS vs N500  1W +2.4%  1M +7.8%  3M +18.6%": fixed spans of daily closes vs the broad index, whatever the chart shows. */
function RsSpans({ lead, ex, className }: { lead: Leadership | undefined; ex: Exchange; className?: string }) {
  if (!lead) return null;
  const idx = ex === "BSE" ? "BSE 500" : "Nifty 500";
  return (
    <span className={cn("flex flex-wrap items-center gap-1 font-mono text-[10px] text-muted-foreground", className)}>
      RS vs {ex === "BSE" ? "BSE500" : "N500"}
      {(Object.keys(RS_SPANS) as RsSpan[]).map(k => {
        const v = lead.rsBy[k];
        return (
          <span key={k} className={cn("rounded px-1", v == null ? "bg-muted" : v >= 0 ? "bg-positive/10 text-positive" : "bg-failed/10 text-failed")}
            title={v == null ? `Not enough daily history for ${RS_LABEL[k]}` : `Relative strength vs ${idx} over the last ${RS_SPANS[k]} trading days (daily closes)`}>
            {RS_LABEL[k]} {v == null ? "–" : pct(v, 1)}
          </span>
        );
      })}
    </span>
  );
}
const RS_LABEL: Record<RsSpan, string> = { w1: "1W", m1: "1M", m3: "3M" };

function StockCard({ row, tf, period, ex, chartH = 160, onOpen, onRetry }: ViewProps & { chartH?: number; onOpen: () => void; onRetry: () => void }) {
  const d = row.entry?.data;
  return (
    <article className={cn("flex min-w-0 flex-col gap-2 rounded-md border bg-card p-3", d ? "border-border" : "border-dashed border-border")}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <RankBadge lead={row.lead} className="mt-0.5" />
          <button type="button" onClick={onOpen} className="min-w-0 text-left hover:text-primary" title="Open in Focus view">
            <b className="block font-mono text-[13px]">{row.symbol}</b>
            <span className="block truncate text-[11px] text-muted-foreground">{row.name}</span>
            <InfoLine info={row.info} />
            <RsSpans lead={row.lead} ex={ex} className="mt-0.5" />
          </button>
        </div>
        {d && (
          <div className="flex shrink-0 flex-col items-end gap-0.5">
            <span className="flex items-baseline gap-2"><b className="font-mono text-[13px]">{money(d.quote.price)}</b><DayChange v={d.quote.changePct} className="text-[12px] font-semibold" /></span>
            <span className="flex items-center gap-1.5"><RsBadge rs={row.rs} /><HighBadge off={row.off52} /><PeriodChange v={row.chg} period={period} className="text-[11px]" /></span>
          </div>
        )}
      </div>
      <ScoreStrip lead={row.lead} />
      {d ? <CandleChart bars={d.bars} timeframe={tf} period={period} height={chartH} baseLine={d.baseClose} axes rs={row.rsLine} label={`${row.symbol} ${TIMEFRAME_LABEL[tf]} chart`} />
        : <Placeholder entry={row.entry} height={chartH} onRetry={onRetry} />}
      <div className="flex justify-between gap-2 font-mono text-[10px] text-muted-foreground">
        {d ? <><span>H {money(Math.max(...d.bars.map(b => b.h)))} · L {money(Math.min(...d.bars.map(b => b.l)))}</span><span className="flex items-center gap-2"><JoinedNote d={d} /><span>Vol {d.quote.volume != null ? compactVol(d.quote.volume) : "–"} · <ExLabel d={d} ex={ex} /></span></span></> : <span>{ex}</span>}
      </div>
    </article>
  );
}

function ListRow({ row, tf, period, ex, onOpen, onRetry }: ViewProps & { onOpen: () => void; onRetry: () => void }) {
  const d = row.entry?.data;
  return (
    <article className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-card p-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <RankBadge lead={row.lead} />
        <button type="button" onClick={onOpen} className="font-mono text-[15px] font-semibold hover:text-primary">{row.symbol}</button>
        <span className="text-xs text-muted-foreground">{row.name} · <ExLabel d={d} ex={ex} /></span>
        <span className="text-xs"><JoinedNote d={d} /></span>
        <InfoLine info={row.info} />
        <RsSpans lead={row.lead} ex={ex} />
        {d && <span className="ml-auto flex items-baseline gap-2"><b className="font-mono text-[15px]">{money(d.quote.price)}</b><DayChange v={d.quote.changePct} className="text-xs font-semibold" /><PeriodChange v={row.chg} period={period} className="text-xs" /><RsBadge rs={row.rs} /><HighBadge off={row.off52} /><span className="font-mono text-[10px] text-muted-foreground">Vol {d.quote.volume != null ? compactVol(d.quote.volume) : "–"}</span></span>}
      </div>
      <ScoreStrip lead={row.lead} />
      {d ? <CandleChart bars={d.bars} timeframe={tf} period={period} height={500} baseLine={d.baseClose} axes rs={row.rsLine} label={`${row.symbol} ${TIMEFRAME_LABEL[tf]} chart`} />
        : <Placeholder entry={row.entry} height={500} onRetry={onRetry} />}
    </article>
  );
}

function FocusView({ row, rows, pos, tf, period, ex, benchName, runQuote, onStep, onPick, lastSector }: ViewProps & {
  rows: Row[]; pos: number; benchName: string; lastSector: boolean;
  runQuote: (a: { data: { symbol: string; exchange: Exchange } }) => Promise<{ quote: Quote; note: string | null }>;
  onStep: (d: 1 | -1) => void; onPick: (sym: string) => void;
}) {
  const d = row.entry?.data;
  const [live, setLive] = useState<{ key: string; quote?: Quote; note?: string | null; state: "loading" | "ready" | "error" }>({ key: "", state: "loading" });
  const key = `${row.symbol}|${ex}`;
  useEffect(() => {
    let on = true;
    setLive({ key, state: "loading" });
    runQuote({ data: { symbol: row.symbol, exchange: ex } })
      .then(r => on && setLive({ key, state: "ready", quote: r.quote, note: r.note }))
      .catch(() => on && setLive({ key, state: "error" }));
    return () => { on = false; };
  }, [key, row.symbol, ex, runQuote]);
  const q = live.key === key ? live.quote ?? d?.quote : d?.quote;
  const stripRef = useRef<HTMLButtonElement>(null);
  const stripBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = stripBox.current, el = stripRef.current;
    if (box && el) box.scrollLeft = el.offsetLeft - box.offsetLeft - box.clientWidth / 2 + el.clientWidth / 2;
  }, [row.symbol]);
  const kv = (k: string, v: string) => <div className="flex justify-between border-b border-border/60 py-1.5 text-xs"><span className="text-muted-foreground">{k}</span><b className="font-mono font-medium">{v}</b></div>;
  const m = (v: number | null | undefined) => (v == null ? "–" : money(v));

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 xl:flex-row">
        <section className="min-w-0 flex-1 rounded-md border border-border bg-card p-4">
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <div><b className="block font-mono text-xl">{row.symbol}</b><span className="text-xs text-muted-foreground">{row.name} · <ExLabel d={d} ex={ex} /></span><span className="block text-[11px]"><JoinedNote d={d} /></span><RsSpans lead={row.lead} ex={ex} className="mt-1" /></div>
            {d && <div className="flex items-baseline gap-2"><b className="font-mono text-2xl">{money(q?.price ?? d.quote.price)}</b><DayChange v={q?.changePct ?? d.quote.changePct} className="text-sm font-semibold" /><PeriodChange v={row.chg} period={period} className="text-sm" /><RsBadge rs={row.rs} /><HighBadge off={row.off52} /></div>}
            <div className="ml-auto flex items-center gap-2">
              <Button variant="outline" onClick={() => onStep(-1)}><ChevronLeft size={16} />Prev stock</Button>
              <span className="text-xs text-muted-foreground">Stock {pos + 1} of {rows.length}</span>
              <Button variant="primary" onClick={() => onStep(1)}>{pos === rows.length - 1 ? (lastSector ? "First sector" : "Next sector") : "Next stock"}<ChevronRight size={16} /></Button>
            </div>
          </div>
          {d ? <CandleChart bars={d.bars} timeframe={tf} period={period} height={480} baseLine={d.baseClose} axes rs={row.rsLine} label={`${row.symbol} ${TIMEFRAME_LABEL[tf]} chart`} />
            : <Placeholder entry={row.entry} height={480} onRetry={() => onPick(row.symbol)} />}
        </section>
        <aside className="flex w-full shrink-0 flex-col rounded-md border border-border bg-card p-4 xl:w-72">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">Live quote {live.state === "loading" && live.key === key && <LoaderCircle size={13} className="animate-spin text-muted-foreground" />}</h2>
          {kv("Last price", m(q?.price))}
          {kv("Change", q?.change != null ? `${q.change > 0 ? "+" : ""}${q.change.toFixed(2)} (${pct(q.changePct)})` : "–")}
          {kv("Open", m(q?.open))}{kv("Day high", m(q?.dayHigh))}{kv("Day low", m(q?.dayLow))}{kv("Prev close", m(q?.prevClose))}
          {row.info && <>
            {kv("Market cap", capCr(row.info.marketCapCr))}
            {kv("Sales growth (qtr, YoY)", pct(row.info.salesQtrVarPct, 1))}
            {kv("PAT growth (qtr, YoY)", pct(row.info.profitQtrVarPct, 1))}
            {kv("Upcoming result", row.info.upcomingResult || "Not announced")}
          </>}
          {row.lead && kv("Leadership", `#${row.lead.rank} · ${row.lead.score}/100`)}
          {kv("52-week high", m(q?.high52))}{kv("52-week low", m(q?.low52))}
          {kv("Volume", q?.volume != null ? compactVol(q.volume) : "–")}
          {kv(`RS vs ${benchName}`, pct(row.rs))}
          <p className="mt-2 text-[11px] text-muted-foreground">
            Source: {q?.source === "Yahoo" ? "Yahoo Finance" : q?.source === "Zerodha" ? "Zerodha (Kite Connect)" : q?.source === "NSE" ? "NSE (nseindia.com)" : q?.source === "BSE" ? "BSE (bseindia.com)" : "–"}
            {live.key === key && live.note ? <><br />{live.note}</> : null}
          </p>
          <p className="mt-auto pt-3 text-[11px] text-muted-foreground">← → stock · [ ] sector · Esc grid</p>
        </aside>
      </div>
      <div ref={stripBox} className="flex gap-2 overflow-x-auto pb-1" role="list" aria-label="Stocks in this sector">
        {rows.map((r, i) => {
          const rd = r.entry?.data, on = i === pos;
          return (
            <button key={r.symbol} ref={on ? stripRef : undefined} type="button" role="listitem" onClick={() => onPick(r.symbol)}
              className={cn("flex w-40 shrink-0 flex-col gap-1 rounded-md border bg-card p-2 text-left", on ? "border-2 border-primary" : "border-border hover:border-primary/50")}>
              <span className="flex justify-between font-mono text-[11px] font-semibold"><span className="truncate">{r.symbol}</span><span className={tone(r.chg)}>{pct(r.chg, 1)}</span></span>
              {rd ? <CandleChart bars={rd.bars} timeframe={tf} period={period} height={48} label={r.symbol} /> : <div className="h-12 rounded bg-muted/60" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
