import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { Boxes, ChevronLeft, ChevronRight, Grid2x2, LayoutList, LoaderCircle, Maximize2, Play, RefreshCw, Search, Star, Table2, TrendingUp, Activity, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ScreenerSync } from "@/components/ScreenerSync";
import { DataSourcePicker, useDataSource } from "@/components/DataSource";
import { CandleChart, ChartKey, EmaVisibilityContext, type EmaVisibility, type RsLine } from "@/components/sector-charts/CandleChart";
import { buildRsLine } from "@/lib/sector-charts/rs-line";
import { useLocalState } from "@/hooks/use-local-state";
import { marketPhase, money } from "@/lib/display";
import { listSectors, loadNearHighs, loadSectorStats, loadStockChart, type NearHighRow } from "@/lib/sector-charts/sector.functions";
import { RS_SPANS, type RsSpan } from "@/lib/sector-charts/leadership";
import { PERIOD_LABEL, TIMEFRAMES, TIMEFRAME_LABEL, PERIODS, fitPeriod, isIntraday, periodsFor, type Period, type StockChart, type Timeframe } from "@/lib/sector-charts/types";
import { cn } from "@/lib/utils";

const MCAPS = ["any", "500cr", "2kcr", "10kcr"] as const;
type Mcap = (typeof MCAPS)[number];
const MCAP_LABEL: Record<Mcap, string> = { any: "Any", "500cr": "₹500 Cr+", "2kcr": "₹2k Cr+", "10kcr": "₹10k Cr+" };
const MCAP_MIN: Record<Mcap, number> = { any: 0, "500cr": 500, "2kcr": 2000, "10kcr": 10000 };
const QUICK = [5, 10, 15, 20, 25] as const;
const DEFAULT_WITHIN = 15;
// "Based on RS line": the RS line (stock ÷ Nifty 500) against its own 52-week high.
const RS_QUICK = [2, 5, 10, 15] as const;
const DEFAULT_RS_WITHIN = 10;
const SHOWS = ["all", "leads", "newhigh"] as const;
type Show = (typeof SHOWS)[number];
const SHOW_LABEL: Record<Show, string> = { all: "All", leads: "RS leads price", newhigh: "RS new high" };
const LEADS_RS = 2, LEADS_PRICE = 5; // RS within 2% of its high while price is 5%+ below its high
const leads = (r: NearHighRow) => r.rsDown != null && r.rsDown <= LEADS_RS && r.down >= LEADS_PRICE;

const search = z.object({
  basis: z.enum(["price", "rs"]).optional().catch(undefined),
  rsWithin: z.number().min(0.1).max(100).optional().catch(undefined),
  show: z.enum(SHOWS).optional().catch(undefined),
  within: z.number().min(0.1).max(100).optional().catch(undefined),
  sector: z.string().max(120).optional().catch(undefined),
  mcap: z.enum(MCAPS).optional().catch(undefined),
  view: z.enum(["list", "scan"]).optional().catch(undefined),
  layout: z.enum(["focus", "grid"]).optional().catch(undefined),
  stock: z.string().max(25).optional().catch(undefined),
  tf: z.enum(TIMEFRAMES).optional().catch(undefined),
  period: z.enum(PERIODS).optional().catch(undefined),
  page: z.number().int().min(0).optional().catch(undefined),
});
type Search = z.infer<typeof search>;

export const Route = createFileRoute("/near-highs")({
  validateSearch: search,
  loader: () => listSectors(),
  head: () => ({ meta: [{ title: "Near 52W high · NSE Sector Charts" }, { name: "description", content: "Every stock within a chosen % of its 52-week high, by sector, with a chart scanner." }] }),
  component: NearHighs,
});

const BATCH = 40, PARALLEL = 2, PAGE = 100, GRID_PAGE = 12, CHART_CONCURRENCY = 4;
const BENCH = "^CRSLDX"; // Nifty 500: the RS line on the scan charts
const pct = (v: number | null | undefined, d = 1) => (v == null ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null ? "text-muted-foreground" : v >= 0 ? "text-positive" : "text-failed");
const capCr = (v: number | null) => (v == null ? "–" : v >= 1e5 ? `₹${(v / 1e5).toFixed(1)}L Cr` : `₹${Math.round(v).toLocaleString("en-IN")} Cr`);
const downText = (d: number) => (d < 0.05 ? "at high" : `−${d.toFixed(1)}%`);
const dateText = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "–");
const RS_LABEL: Record<RsSpan, string> = { w1: "1W", m1: "1M", m3: "3M" };

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex flex-col gap-1"><span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>{children}</div>;
}
function Seg<T extends string | number>({ value, options, label, onChange, render }: { value: T | null; options: readonly T[]; label: string; onChange: (v: T) => void; render?: (v: T) => React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex gap-0.5 rounded-md bg-muted p-0.5">
      {options.map(o => (
        <button key={String(o)} type="button" aria-pressed={value === o} onClick={() => onChange(o)}
          className={cn("flex h-7 items-center gap-1 rounded px-2.5 text-xs font-medium transition-colors", value === o ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {render ? render(o) : String(o)}
        </button>
      ))}
    </div>
  );
}

function RsChips({ rs, idx }: { rs: NearHighRow["rsBy"]; idx: string }) {
  return (
    <span className="flex gap-1 font-mono text-[10px]">
      {(Object.keys(RS_SPANS) as RsSpan[]).map(k => {
        const v = rs[k];
        return <span key={k} title={`RS vs ${idx} over the last ${RS_SPANS[k]} trading days`} className={cn("whitespace-nowrap rounded px-1", v == null ? "bg-muted text-muted-foreground" : v >= 0 ? "bg-positive/10 text-positive" : "bg-failed/10 text-failed")}>{RS_LABEL[k]} {pct(v)}</span>;
      })}
    </span>
  );
}

/** Bar filling up to the chosen % (empty = at the high). `rs`: the RS-line version, in the RS line's blue. */
function DownBar({ down, within, rs = false }: { down: number; within: number; rs?: boolean }) {
  const at = down < 0.05;
  return (
    <span className="flex items-center gap-2">
      <span className="relative h-1.5 min-w-[60px] flex-1 overflow-hidden rounded-full bg-muted">
        <i className={cn("absolute inset-y-0 left-0 rounded-full", rs ? "bg-[#2563eb]/80" : down <= 5 ? "bg-positive/70" : "bg-watch/70")} style={{ width: `${Math.min(100, (down / within) * 100)}%` }} />
      </span>
      <b className={cn("w-16 text-right font-mono", at && "text-positive")}>{downText(down)}</b>
    </span>
  );
}

type Entry = { state: "loading" | "ready" | "error"; data?: StockChart; error?: string };

function NearHighs() {
  const sectors = Route.useLoaderData();
  const s = Route.useSearch();
  const navigate = useNavigate({ from: "/near-highs" });
  const set = useCallback((patch: Partial<Search>) => void navigate({ search: prev => ({ ...prev, ...patch }), replace: true }), [navigate]);
  const runStats = useServerFn(loadSectorStats), runNear = useServerFn(loadNearHighs), runChart = useServerFn(loadStockChart);
  const [source, setSource] = useDataSource();
  const [chartPrefs, setChartPrefs] = useLocalState("sector-charts-prefs", { emaLines: { e10: false, e21: true, e50: true } as EmaVisibility, rsLine: true });
  const emas: EmaVisibility = useMemo(() => ({ e10: chartPrefs.emaLines?.e10 ?? false, e21: chartPrefs.emaLines?.e21 ?? true, e50: chartPrefs.emaLines?.e50 ?? true }), [chartPrefs.emaLines]);

  const isRs = s.basis === "rs", show: Show = isRs ? (s.show ?? "all") : "all";
  const within = isRs ? (s.rsWithin ?? DEFAULT_RS_WITHIN) : (s.within ?? DEFAULT_WITHIN);
  /** Distance from the 52-week high for the chosen basis (price, or the RS line). */
  const dist = useCallback((r: NearHighRow) => (isRs ? (r.rsDown ?? Infinity) : r.down), [isRs]);
  const mcap: Mcap = s.mcap ?? "any", sectorFilter = s.sector ?? "", view = s.view ?? "list", layout = s.layout ?? "focus";
  const tf: Timeframe = s.tf ?? "1d", period: Period = fitPeriod(tf, s.period ?? (isIntraday(tf) ? "1S" : "1Y"));
  const [withinText, setWithinText] = useState(String(within));
  useEffect(() => setWithinText(String(within)), [within]);
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [statSort, setStatSort] = useState<"share" | "count">("share");
  const [allSectors, setAllSectors] = useState(false);

  // ---- data: warm the daily 1Y cache in batches (progress bar), then one call for every stock
  const [rows, setRows] = useState<NearHighRow[]>([]);
  const [state, setState] = useState<{ phase: "loading" | "working" | "ready" | "error"; done: number; total: number; error?: string; index: string; asOf: string | null; missing: number }>({ phase: "loading", done: 0, total: 0, index: "Nifty 500", asOf: null, missing: 0 });
  const gen = useRef(0);
  const symbols = useMemo(() => [...new Set(sectors.flatMap(g => g.stocks.map(x => x.symbol)))], [sectors]);
  const load = useCallback(async () => {
    const id = ++gen.current;
    setState(st => ({ ...st, phase: "loading", done: 0, total: symbols.length }));
    const batches: string[][] = [];
    for (let i = 0; i < symbols.length; i += BATCH) batches.push(symbols.slice(i, i + BATCH));
    let next = 0;
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      while (next < batches.length && id === gen.current) {
        const b = batches[next++]!;
        try { await runStats({ data: { symbols: b, exchange: "NSE", period: "1Y", source } }); } catch { /* uses what loaded */ }
        if (id === gen.current) setState(st => ({ ...st, done: Math.min(st.total, st.done + b.length) }));
      }
    }));
    if (id !== gen.current) return;
    setState(st => ({ ...st, phase: "working" }));
    try {
      const r = await runNear({ data: { exchange: "NSE", source } });
      if (id === gen.current) { setRows(r.rows); setState(st => ({ ...st, phase: "ready", index: r.index, asOf: r.asOf, missing: r.missing })); }
    } catch (e) {
      if (id === gen.current) setState(st => ({ ...st, phase: "error", error: e instanceof Error ? e.message : "Could not load the stocks" }));
    }
  }, [symbols, runStats, runNear, source]);
  useEffect(() => { void load(); }, [load]);

  // ---- filters: market cap sets the universe; the % sets "near"; sector + search narrow the list
  const universe = useMemo(() => rows.filter(r => mcap === "any" || (r.mcap ?? 0) >= MCAP_MIN[mcap]), [rows, mcap]);
  const near = useMemo(() => universe.filter(r => dist(r) <= within).sort((a, b) => dist(a) - dist(b) || a.down - b.down || a.symbol.localeCompare(b.symbol)), [universe, within, dist]);
  const list = useMemo(() => {
    const ql = q.trim().toUpperCase();
    return near.filter(r => !sectorFilter || r.sector === sectorFilter).filter(r => !ql || r.symbol.includes(ql) || r.name.toUpperCase().includes(ql))
      .filter(r => show === "all" || (show === "leads" ? leads(r) : r.rsNewHigh));
  }, [near, sectorFilter, q, show]);
  useEffect(() => setShown(PAGE), [within, mcap, sectorFilter, q, isRs, show]);

  const sectorStats = useMemo(() => {
    const m = new Map<string, { sector: string; near: number; total: number }>();
    for (const r of universe) { const x = m.get(r.sector) ?? m.set(r.sector, { sector: r.sector, near: 0, total: 0 }).get(r.sector)!; x.total++; if (dist(r) <= within) x.near++; }
    const share = (x: { near: number; total: number }) => x.near / x.total;
    // by share: sectors with 1–2 stocks go last (1 of 1 = 100% says little)
    const small = (x: { total: number }) => (x.total < 3 ? 1 : 0);
    return [...m.values()].filter(x => x.near > 0).sort((a, b) => statSort === "count" ? b.near - a.near || share(b) - share(a) : small(a) - small(b) || share(b) - share(a) || b.near - a.near || a.sector.localeCompare(b.sector));
  }, [universe, within, statSort, dist]);
  const statFor = useMemo(() => new Map(sectorStats.map(x => [x.sector, x])), [sectorStats]);
  const newHighs = universe.filter(r => r.newHigh).length, within5 = universe.filter(r => r.down <= 5).length;
  const rsNewHighs = universe.filter(r => r.rsNewHigh).length, rsLeads = universe.filter(leads).length;
  const strongSectors = sectorStats.filter(x => x.total >= 3 && x.near / x.total >= 0.5).length;
  const sectorCount = new Set(universe.map(r => r.sector)).size;
  const busy = state.phase === "loading" || state.phase === "working";

  // ---- scan: charts for the filtered list, in the same order
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const entriesRef = useRef(entries); entriesRef.current = entries;
  const keyOf = useCallback((sym: string) => `${source}|${sym}|${tf}|${period}`, [source, tf, period]);
  // RS line: stock ÷ Nifty 500 on the same timeframe; blue dots = new 52-week RS highs (daily charts)
  const rsOn = chartPrefs.rsLine ?? true;
  const rsFor = (r: NearHighRow): RsLine | null => (rsOn ? buildRsLine(entries[keyOf(r.symbol)]?.data?.bars, entries[keyOf(BENCH)]?.data?.bars, r.rsHighs, !isIntraday(tf), state.index) : null);
  const inflight = useRef(new Set<string>());
  const queue = useRef<string[]>([]);
  const pump = useCallback(() => {
    while (inflight.current.size < CHART_CONCURRENCY && queue.current.length) {
      const sym = queue.current.shift()!, key = keyOf(sym);
      if (inflight.current.has(key) || entriesRef.current[key]?.state === "ready") continue;
      inflight.current.add(key);
      setEntries(m => ({ ...m, [key]: { state: "loading" } }));
      runChart({ data: { symbol: sym, exchange: "NSE", timeframe: tf, period, source } })
        .then(data => setEntries(m => ({ ...m, [key]: { state: "ready", data } })))
        .catch(e => setEntries(m => ({ ...m, [key]: { state: "error", error: e instanceof Error ? e.message : "Could not load" } })))
        .finally(() => { inflight.current.delete(key); pump(); });
    }
  }, [keyOf, runChart, tf, period, source]);
  /** Load these charts next (earlier requests that have not started are dropped). */
  const want = useCallback((syms: string[]) => {
    queue.current = syms.filter(x => { const e = entriesRef.current[keyOf(x)]; return !e || e.state === "error"; });
    pump();
  }, [keyOf, pump]);

  const scanIdx = Math.max(0, list.findIndex(r => r.symbol === s.stock));
  const cur = list[scanIdx];
  const gridPage = Math.min(s.page ?? 0, Math.max(0, Math.ceil(list.length / GRID_PAGE) - 1));
  const gridRows = list.slice(gridPage * GRID_PAGE, (gridPage + 1) * GRID_PAGE);
  const stripFrom = Math.max(0, Math.min(scanIdx - 3, list.length - 10)), strip = list.slice(stripFrom, stripFrom + 10);
  const wantKey = view !== "scan" ? "" : layout === "focus" ? `${keyOf("")}|${cur?.symbol}|${strip.map(r => r.symbol).join(",")}` : `${keyOf("")}|${gridRows.map(r => r.symbol).join(",")}`;
  useEffect(() => {
    if (!wantKey) return;
    if (layout === "focus" && cur) want([BENCH, cur.symbol, ...list.slice(scanIdx + 1, scanIdx + 3).map(r => r.symbol), ...strip.map(r => r.symbol)]);
    else want([BENCH, ...gridRows.map(r => r.symbol)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantKey]);

  const startScan = (sym?: string) => { set({ view: "scan", stock: sym ?? list[0]?.symbol, page: undefined }); window.scrollTo({ top: 0 }); };
  const step = (d: 1 | -1) => { const r = list[(scanIdx + d + list.length) % list.length]; if (r) set({ stock: r.symbol }); };

  // ---- keyboard (scan): ← → stock, g / f layout, Esc back to the list
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = e => {
    const t = e.target as HTMLElement | null;
    if (view !== "scan" || (t && (t.closest("input, textarea, select") || t.isContentEditable)) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowRight" && layout === "focus") step(1);
    else if (e.key === "ArrowLeft" && layout === "focus") step(-1);
    else if (e.key === "Escape") set({ view: "list" });
    else if (e.key === "g") set({ layout: "grid" });
    else if (e.key === "f") set({ layout: "focus" });
    else return;
    e.preventDefault();
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keyRef.current(e); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, []);

  const setWithin = (v: number) => set(isRs ? { rsWithin: v === DEFAULT_RS_WITHIN ? undefined : v } : { within: v === DEFAULT_WITHIN ? undefined : v });
  const commitWithin = (text: string) => { const v = Number(text); if (Number.isFinite(v) && v >= 0.1 && v <= 100) setWithin(v); else setWithinText(String(within)); };
  const quick: readonly number[] = isRs ? RS_QUICK : QUICK;
  const scope = `${isRs ? `RS line within ${within}% of its 52W high` : `within ${within}% of 52W high`}${show !== "all" ? ` · ${SHOW_LABEL[show]}` : ""}${sectorFilter ? ` · ${sectorFilter}` : " · all sectors"}${mcap !== "any" ? ` · MCap ${MCAP_LABEL[mcap]}` : ""}`;

  return (
    <EmaVisibilityContext.Provider value={emas}>
    <div className="min-h-screen">
      <header className="app-header">
        <div className="brand-mark"><Boxes size={17} /></div>
        <div><b>NSE Sector Charts</b><span>Near 52W high</span></div>
        <nav>
          <Button asChild size="sm" variant="ghost"><Link to="/sector-charts"><LayoutList size={14} />Sector charts</Link></Button>
          <Button asChild size="sm" variant="ghost"><Link to="/sector-overview"><Table2 size={14} />Sector overview</Link></Button>
          <Button asChild size="sm" variant="ghost"><Link to="/leadership-board"><Star size={14} />Leadership board</Link></Button>
          <Button size="sm" variant="active" aria-current="page"><TrendingUp size={14} />Near 52W high</Button>
          <Button asChild size="sm" variant="ghost"><Link to="/market-breadth"><Activity size={14} />Market breadth</Link></Button>
        </nav>
        <div className="market-pill"><i className={marketPhase().open ? "!bg-positive" : ""} />{marketPhase().label}</div>
        <ScreenerSync />
        <ThemeToggle />
      </header>

      <main className="app-main space-y-3">
        <h1 className="sr-only">Near 52-week high</h1>

        {view === "list" ? <>
          {/* Controls */}
          <section aria-label="Filters" className="flex flex-wrap items-end gap-x-5 gap-y-3 rounded-md border border-border bg-card p-3">
            <Field label="Based on">
              <Seg value={isRs ? "rs" : "price"} options={["price", "rs"] as const} label="Based on"
                render={v => (v === "price" ? "Price" : <span className={isRs ? "text-[#2563eb]" : ""}>RS line (÷ {state.index})</span>)}
                onChange={v => set({ basis: v === "rs" ? "rs" : undefined, show: undefined })} />
            </Field>
            <Field label={isRs ? "RS within % of its 52W high" : "Within % of 52W high"}>
              <span className="flex items-center gap-2">
                <label className="flex h-8 w-20 items-center gap-1 rounded-md border border-input bg-card px-2">
                  <input value={withinText} inputMode="decimal" aria-label={isRs ? "RS line within % of its 52-week high" : "Within % of 52-week high"} onChange={e => setWithinText(e.target.value)} onBlur={e => commitWithin(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") commitWithin((e.target as HTMLInputElement).value); }} className="w-full min-w-0 bg-transparent font-mono text-xs font-bold outline-none" />%
                </label>
                <Seg value={quick.includes(within) ? within : null} options={quick} label="Quick %" render={v => `${v}%`} onChange={setWithin} />
              </span>
            </Field>
            {isRs && <Field label="Show"><Seg value={show} options={SHOWS} label="Show" render={v => SHOW_LABEL[v]} onChange={v => set({ show: v === "all" ? undefined : v })} /></Field>}
            <Field label="Search">
              <label className="flex h-8 w-48 items-center gap-2 rounded-md border border-input bg-card px-2 text-muted-foreground">
                <Search size={13} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Symbol or company" className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none" />
                {q && <button type="button" aria-label="Clear" onClick={() => setQ("")}><X size={13} /></button>}
              </label>
            </Field>
            <Field label="Sector">
              <select value={sectorFilter} onChange={e => set({ sector: e.target.value || undefined })} className="h-8 w-52 rounded-md border border-input bg-card px-2 text-xs" aria-label="Sector">
                <option value="">All sectors</option>
                {sectors.map(g => <option key={g.sector} value={g.sector}>{g.sector}{statFor.get(g.sector) ? ` (${statFor.get(g.sector)!.near} near)` : ""}</option>)}
              </select>
            </Field>
            <Field label="Min MCap"><Seg value={mcap} options={MCAPS} label="Minimum market cap" render={v => MCAP_LABEL[v]} onChange={v => set({ mcap: v === "any" ? undefined : v })} /></Field>
            <DataSourcePicker value={source} onChange={setSource} />
            <span className="ml-auto flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => void load()} disabled={busy}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
              <Button size="sm" variant="primary" onClick={() => startScan()} disabled={!list.length}><Play size={13} />Scan charts ({list.length})</Button>
            </span>
          </section>

          {/* Summary */}
          <section aria-label="Summary" className="flex flex-wrap items-center gap-x-8 gap-y-2 rounded-md border border-border bg-card px-4 py-3">
            {isRs ? <>
              <Kpi label={`RS within ${within}% of its high`} value={near.length} sub={`of ${universe.length.toLocaleString("en-IN")}`} />
              <Kpi label="RS new 52W high" value={rsNewHighs} sub="last session" className="text-[#2563eb]" />
              <Kpi label="RS leads price" value={rsLeads} sub={`RS ≤ ${LEADS_RS}% from high, price ≥ ${LEADS_PRICE}% below`} className="text-positive" />
              <Kpi label={`Sectors ≥ 50% RS within ${within}%`} value={strongSectors} sub={`of ${sectorCount} · 3+ stocks`} className="text-primary" />
            </> : <>
              <Kpi label={`Stocks within ${within}%`} value={near.length} sub={`of ${universe.length.toLocaleString("en-IN")}`} />
              <Kpi label="New 52W high" value={newHighs} sub="last session" className="text-positive" />
              <Kpi label="Within 5%" value={within5} sub="very close" />
              <Kpi label="Sectors ≥ 50% near high" value={strongSectors} sub={`of ${sectorCount} · 3+ stocks`} className="text-primary" />
            </>}
            <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
              {state.phase === "loading" && <><LoaderCircle size={12} className="animate-spin" />Loading daily data · {state.done} of {state.total}</>}
              {state.phase === "working" && <><LoaderCircle size={12} className="animate-spin" />Finding 52W highs…</>}
              {state.phase === "error" && <span className="flex items-center gap-1 text-failed"><TriangleAlert size={12} />{state.error}</span>}
              {state.phase === "ready" && <>{isRs ? `RS = stock ÷ ${state.index}, daily closes` : "Daily data"}{state.asOf ? ` · to ${dateText(state.asOf)}` : ""}{state.missing > 0 ? ` · ${state.missing} without data` : ""} · sorted by {isRs ? "RS distance from its high" : "distance from high"}</>}
            </span>
          </section>
          {busy && <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-[width]" style={{ width: `${state.total ? (state.done / state.total) * 100 : 0}%` }} /></div>}

          <div className="flex flex-col gap-3 xl:flex-row">
            {/* Table */}
            <section aria-label="Stocks near their 52-week high" className="min-w-0 flex-1 overflow-hidden rounded-md border border-border bg-card">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-muted text-left text-[11px] text-muted-foreground">
                    {isRs ? (
                      <tr>
                        <th className="px-2 py-2">#</th><th className="px-2 py-2">Stock</th><th className="px-2 py-2">Sector</th>
                        <th className="px-2 py-2 text-[#2563eb]">RS line vs its 52W high ↑</th><th className="px-2 py-2">Price vs 52W high</th>
                        <th className="px-2 py-2 text-right">1D</th><th className="px-2 py-2 text-right" title={`RS vs ${state.index} over the last 63 trading days`}>3M RS</th><th className="px-2 py-2 text-right">1Y</th><th className="px-2 py-2 text-right">MCap</th>
                      </tr>
                    ) : (
                      <tr>
                        <th className="px-2 py-2">#</th><th className="px-2 py-2">Stock</th><th className="px-2 py-2">Sector</th><th className="px-2 py-2 text-right">Price</th>
                        <th className="px-2 py-2 text-right">52W high</th><th className="px-2 py-2">Down from high ↑</th><th className="px-2 py-2 text-right">1D</th><th className="px-2 py-2 text-right">1Y</th>
                        <th className="px-2 py-2">RS vs {state.index === "Nifty 500" ? "N500" : state.index}</th><th className="px-2 py-2 text-right">MCap</th>
                      </tr>
                    )}
                  </thead>
                  <tbody>
                    {isRs ? list.slice(0, shown).map((r, i) => (
                      <tr key={r.symbol} onClick={() => startScan(r.symbol)} className="cursor-pointer border-t border-border hover:bg-accent/60" title={`Open ${r.symbol} chart (scan from here)`}>
                        <td className="px-2 py-1.5 font-mono font-bold text-muted-foreground">{i + 1}</td>
                        <td className="px-2 py-1.5"><b className="font-mono">{r.symbol}</b>
                          {r.rsNewHigh && <span className="ml-1.5 whitespace-nowrap rounded bg-[#2563eb]/10 px-1 text-[9px] font-bold text-[#2563eb]" title={`RS line (÷ ${state.index}) set a new 52-week high on the latest session`}>● RS NEW HIGH</span>}
                          {leads(r) && <span className="ml-1.5 whitespace-nowrap rounded bg-positive/10 px-1 text-[9px] font-bold text-positive" title={`RS line within ${LEADS_RS}% of its high while the price is ${r.down.toFixed(1)}% below its own high`}>RS LEADS</span>}
                          {r.sme && <span className="ml-1.5 rounded bg-muted px-1 text-[9px]">SME</span>}
                          <div className="max-w-[160px] truncate font-sans text-[11px] text-muted-foreground">{r.name}</div></td>
                        <td className="px-2 py-1.5"><div className="max-w-[150px] truncate" title={r.sector}>{r.sector}</div></td>
                        <td className="w-[190px] px-2 py-1.5"><DownBar down={r.rsDown ?? 0} within={within} rs /></td>
                        <td className="w-[170px] px-2 py-1.5" title={`52W high ${money(r.high52)} on ${dateText(r.highDate)}`}><DownBar down={r.down} within={DEFAULT_WITHIN} /></td>
                        <td className={cn("px-2 py-1.5 text-right font-mono", tone(r.d1))}>{pct(r.d1)}</td>
                        <td className={cn("px-2 py-1.5 text-right font-mono", tone(r.rsBy.m3))}>{pct(r.rsBy.m3)}</td>
                        <td className={cn("px-2 py-1.5 text-right font-mono", tone(r.chg1y))}>{pct(r.chg1y)}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-muted-foreground">{capCr(r.mcap)}</td>
                      </tr>
                    )) : list.slice(0, shown).map((r, i) => (
                      <tr key={r.symbol} onClick={() => startScan(r.symbol)} className="cursor-pointer border-t border-border hover:bg-accent/60" title={`Open ${r.symbol} chart (scan from here)`}>
                        <td className="px-2 py-1.5 font-mono font-bold text-muted-foreground">{i + 1}</td>
                        <td className="px-2 py-1.5"><b className="font-mono">{r.symbol}</b>{r.newHigh && <span className="ml-1.5 whitespace-nowrap rounded bg-positive/10 px-1 text-[9px] font-bold text-positive" title={`New 52-week high on ${dateText(r.highDate)}`}>NEW HIGH</span>}{r.sme && <span className="ml-1.5 rounded bg-muted px-1 text-[9px]">SME</span>}
                          <div className="max-w-[150px] truncate font-sans text-[11px] text-muted-foreground">{r.name}</div></td>
                        <td className="px-2 py-1.5"><div className="max-w-[120px] truncate" title={r.sector}>{r.sector}</div></td>
                        <td className="px-2 py-1.5 text-right font-mono">{money(r.price)}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-muted-foreground" title={`High on ${dateText(r.highDate)}`}>{money(r.high52)}</td>
                        <td className="w-[170px] px-2 py-1.5"><DownBar down={r.down} within={within} /></td>
                        <td className={cn("px-2 py-1.5 text-right font-mono", tone(r.d1))}>{pct(r.d1)}</td>
                        <td className={cn("px-2 py-1.5 text-right font-mono", tone(r.chg1y))}>{pct(r.chg1y)}</td>
                        <td className="px-2 py-1.5"><RsChips rs={r.rsBy} idx={state.index} /></td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-muted-foreground">{capCr(r.mcap)}</td>
                      </tr>
                    ))}
                    {state.phase === "ready" && !list.length && <tr><td colSpan={10} className="px-3 py-10 text-center text-muted-foreground">{isRs ? `No stock's RS line is within ${within}% of its 52-week high with these filters.` : `No stock is within ${within}% of its 52-week high with these filters.`}</td></tr>}
                    {busy && !rows.length && <tr><td colSpan={10} className="px-3 py-10 text-center text-muted-foreground"><LoaderCircle size={14} className="mr-1 inline animate-spin" />Loading every stock's daily data (first time takes a while; then it is cached)…</td></tr>}
                  </tbody>
                </table>
              </div>
              {list.length > shown && <div className="border-t border-border p-2 text-center"><Button size="sm" variant="outline" onClick={() => setShown(n => n + PAGE)}>Show {Math.min(PAGE, list.length - shown)} more</Button></div>}
              <div className="border-t border-border px-4 py-2 text-[11px] text-muted-foreground">{isRs ? `RS line = stock ÷ ${state.index} on daily closes; its 52W high is the highest RS of the last year. RS leads = RS within ${LEADS_RS}% of its high while price is ${LEADS_PRICE}%+ below its own high. ` : "52W high = highest daily high of the last year. "}Click a row to scan charts from that stock.</div>
            </section>

            {/* Sector stats */}
            <section aria-label="Sectors near highs" className="w-full shrink-0 self-start overflow-hidden rounded-md border border-border bg-card xl:w-[360px]">
              <div className="border-b border-border px-3 py-2 text-sm font-semibold">{isRs ? "Sectors with RS near highs" : "Sectors near highs"} <span className="text-[11px] font-normal text-muted-foreground">{isRs ? `RS within ${within}% of its high` : `stocks within ${within}% of high`}</span></div>
              <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                <Seg value={statSort} options={["share", "count"] as const} label="Sort sectors" render={v => (v === "share" ? "By share" : "By count")} onChange={setStatSort} />
                {sectorFilter ? <button type="button" onClick={() => set({ sector: undefined })} className="ml-auto flex items-center gap-1 text-[11px] text-primary hover:underline"><X size={12} />Clear sector</button>
                  : <span className="ml-auto whitespace-nowrap text-[11px] text-muted-foreground" title={statSort === "share" ? "Sectors with 1–2 stocks are listed after the rest" : undefined}>click a sector to filter</span>}
              </div>
              <table className="w-full text-xs">
                <thead className="bg-muted text-left text-[11px] text-muted-foreground"><tr><th className="px-3 py-1.5 font-medium">Sector</th><th className="px-3 py-1.5 text-right font-medium">Near / total</th><th className="w-[130px] px-3 py-1.5 font-medium">Share</th></tr></thead>
                <tbody>
                  {(allSectors ? sectorStats : sectorStats.slice(0, 15)).map(x => {
                    const sh = (x.near / x.total) * 100, on = x.sector === sectorFilter;
                    return (
                      <tr key={x.sector} onClick={() => set({ sector: on ? undefined : x.sector })} className={cn("cursor-pointer border-t border-border hover:bg-accent/60", on && "bg-primary/10")} title={`${x.near} of ${x.total} ${x.sector} stocks ${isRs ? "have their RS line within" : "are within"} ${within}% of ${isRs ? "its" : "their"} 52W high`}>
                        <td className="px-3 py-1.5"><div className="max-w-[170px] truncate">{x.sector}</div></td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono"><b>{x.near}</b> / {x.total}</td>
                        <td className="px-3 py-1.5"><span className="flex items-center gap-1.5">
                          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><i className={cn("block h-full", isRs ? "bg-[#2563eb]" : sh >= 50 ? "bg-positive" : sh >= 25 ? "bg-watch" : "bg-failed")} style={{ width: `${sh}%` }} /></span>
                          <span className="w-8 text-right font-mono text-[10px]">{sh.toFixed(0)}%</span></span></td>
                      </tr>
                    );
                  })}
                  {!sectorStats.length && <tr><td colSpan={3} className="px-3 py-6 text-center text-muted-foreground">{busy ? "Loading…" : "None"}</td></tr>}
                </tbody>
              </table>
              {sectorStats.length > 15 && <button type="button" onClick={() => setAllSectors(v => !v)} className="w-full border-t border-border px-3 py-2 text-left text-[11px] text-primary hover:underline">{allSectors ? "Show top 15" : `+ ${sectorStats.length - 15} more sectors · Show all`}</button>}
            </section>
          </div>
        </> : (
          /* ---- Scan */
          <>
            <section aria-label="Scan controls" className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-md border border-border bg-card p-3">
              <Button size="sm" variant="outline" onClick={() => set({ view: "list" })}><ChevronLeft size={14} />Back to list</Button>
              <span className="text-xs"><b>Scanning: {scope}</b> <span className="text-muted-foreground">· sorted by distance from high</span></span>
              <Field label="Layout"><Seg value={layout} options={["focus", "grid"] as const} label="Layout" onChange={v => set({ layout: v })} render={v => v === "focus" ? <><Maximize2 size={13} />Focus</> : <><Grid2x2 size={13} />Grid</>} /></Field>
              <Field label="Timeframe"><Seg value={tf} options={TIMEFRAMES} label="Timeframe" render={v => TIMEFRAME_LABEL[v]} onChange={v => set({ tf: v === "1d" ? undefined : v, period: undefined })} /></Field>
              <Field label="Period"><Seg value={period} options={periodsFor(tf)} label="Period" render={v => PERIOD_LABEL[v]} onChange={v => set({ period: v })} /></Field>
              {layout === "focus" ? (
                <span className="ml-auto flex items-center gap-2">
                  <Button variant="outline" onClick={() => step(-1)}><ChevronLeft size={16} />Prev stock</Button>
                  <span className="text-xs text-muted-foreground">Stock {list.length ? scanIdx + 1 : 0} of {list.length}</span>
                  <Button variant="primary" onClick={() => step(1)}>Next stock<ChevronRight size={16} /></Button>
                </span>
              ) : (
                <span className="ml-auto flex items-center gap-2">
                  <Button variant="outline" disabled={gridPage === 0} onClick={() => set({ page: gridPage - 1 })}><ChevronLeft size={16} />Prev</Button>
                  <span className="text-xs text-muted-foreground">{list.length ? gridPage * GRID_PAGE + 1 : 0}–{Math.min(list.length, (gridPage + 1) * GRID_PAGE)} of {list.length}</span>
                  <Button variant="primary" disabled={(gridPage + 1) * GRID_PAGE >= list.length} onClick={() => { set({ page: gridPage + 1 }); window.scrollTo({ top: 0 }); }}>Next<ChevronRight size={16} /></Button>
                </span>
              )}
            </section>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ChartKey intraday={isIntraday(tf)} emas={emas} onToggleEma={(k, on) => setChartPrefs({ ...chartPrefs, emaLines: { ...emas, [k]: on } })}
                rsLine={{ on: rsOn, bench: state.index, onToggle: on => setChartPrefs({ ...chartPrefs, rsLine: on }) }} />
              <span className="flex items-center gap-3 text-[11px] text-muted-foreground"><span className="flex items-center gap-1"><i className="block w-3.5 border-t-2 border-dashed border-positive" />52W high</span>Keys: ← → stock · g f layout · Esc list</span>
            </div>

            {!list.length ? (
              <div className="empty-state min-h-[40vh]"><TriangleAlert size={22} /><p>{busy ? "Loading…" : "No stock to scan with these filters."}</p></div>
            ) : layout === "focus" && cur ? (
              <>
                <div className="flex flex-col gap-3 xl:flex-row">
                  <section className="min-w-0 flex-1 rounded-md border border-border bg-card p-4">
                    <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <div>
                        <b className="block font-mono text-xl">{cur.symbol}</b>
                        <span className="text-xs text-muted-foreground">{cur.name} · {cur.sector} · NSE</span>
                        <div className="mt-1 flex items-center gap-1 font-mono text-[10px] text-muted-foreground">RS vs {state.index === "Nifty 500" ? "N500" : state.index} <RsChips rs={cur.rsBy} idx={state.index} /></div>
                      </div>
                      <b className="font-mono text-2xl">{money(entries[keyOf(cur.symbol)]?.data?.quote.price ?? cur.price)}</b>
                      <span className={cn("font-mono text-sm font-semibold", tone(cur.d1))}>1D {pct(cur.d1, 2)}</span>
                      <span className={cn("font-mono text-sm", tone(cur.chg1y))}>1Y {pct(cur.chg1y, 2)}</span>
                      <span className={cn("rounded px-2 py-0.5 font-mono text-xs font-bold", cur.down <= 5 ? "bg-positive/10 text-positive" : "bg-watch/15 text-watch")}>
                        {cur.down < 0.05 ? "At 52W high" : `−${cur.down.toFixed(1)}% from 52W high`} {money(cur.high52)}
                      </span>
                    </div>
                    <ChartBox entry={entries[keyOf(cur.symbol)]} tf={tf} period={period} height={480} high={cur.high52} label={cur.symbol} rs={rsFor(cur)} onRetry={() => want([cur.symbol])} />
                  </section>
                  <aside className="flex w-full shrink-0 flex-col rounded-md border border-border bg-card p-4 xl:w-72">
                    <h2 className="mb-2 text-sm font-semibold">Near-high details</h2>
                    <Kv k="52W high" v={money(cur.high52)} />
                    <Kv k="High made on" v={`${dateText(cur.highDate)}${cur.newHigh ? " (latest)" : ""}`} />
                    <Kv k="Down from high" v={cur.down < 0.05 ? "at high" : `−${cur.down.toFixed(2)}%`} />
                    <Kv k="To reach high" v={cur.down < 0.05 ? "–" : `+${((cur.high52 / cur.price - 1) * 100).toFixed(2)}%`} />
                    <Kv k={`RS line vs its 52W high`} v={cur.rsDown == null ? "–" : `${cur.rsDown < 0.05 ? "at high" : `−${cur.rsDown.toFixed(2)}%`}${cur.rsNewHigh ? " · new high" : ""}${leads(cur) ? " · leads price" : ""}`} />
                    <Kv k="Sector" v={cur.sector} />
                    {statFor.get(cur.sector) && <Kv k="Sector near highs" v={`${statFor.get(cur.sector)!.near} of ${statFor.get(cur.sector)!.total} (${Math.round((statFor.get(cur.sector)!.near / statFor.get(cur.sector)!.total) * 100)}%)`} />}
                    <Kv k="Market cap" v={capCr(cur.mcap)} />
                    <Link to="/sector-charts" search={{ sector: cur.sector, stock: cur.symbol, layout: "focus" }} className="mt-3 text-xs text-primary hover:underline">Open in Sector charts ›</Link>
                    <p className="mt-auto pt-3 text-[11px] text-muted-foreground">← → stock · Esc back to list</p>
                  </aside>
                </div>
                <div className="flex gap-2 overflow-x-auto pb-1" role="list" aria-label="Stocks in this scan">
                  {strip.map(r => {
                    const on = r.symbol === cur.symbol, e = entries[keyOf(r.symbol)];
                    return (
                      <button key={r.symbol} type="button" role="listitem" onClick={() => set({ stock: r.symbol })}
                        className={cn("flex w-40 shrink-0 flex-col gap-1 rounded-md border bg-card p-2 text-left", on ? "border-2 border-primary" : "border-border hover:border-primary/50")}>
                        <span className="flex justify-between font-mono text-[11px] font-semibold"><span className="truncate">{r.symbol}</span><span className={r.down < 0.05 ? "text-positive" : "text-muted-foreground"}>{downText(r.down)}</span></span>
                        {e?.data ? <CandleChart bars={e.data.bars} timeframe={tf} period={period} height={48} highLine={r.high52} label={r.symbol} /> : <div className="h-12 rounded bg-muted/60" />}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {gridRows.map(r => (
                  <article key={r.symbol} className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-card p-3">
                    <div className="flex items-start justify-between gap-2">
                      <button type="button" onClick={() => set({ layout: "focus", stock: r.symbol })} className="min-w-0 text-left hover:text-primary" title="Open in Focus view">
                        <b className="block font-mono text-[13px]">{r.symbol}</b>
                        <span className="block truncate text-[11px] text-muted-foreground">{r.name} · {r.sector}</span>
                      </button>
                      <span className="flex shrink-0 flex-col items-end gap-0.5">
                        <span className="flex items-baseline gap-2"><b className="font-mono text-[13px]">{money(r.price)}</b><span className={cn("font-mono text-[12px] font-semibold", tone(r.d1))}>1D {pct(r.d1, 2)}</span></span>
                        <span className={cn("rounded px-1.5 py-0.5 font-mono text-[10px] font-bold", r.down <= 5 ? "bg-positive/10 text-positive" : "bg-watch/15 text-watch")}>{r.down < 0.05 ? "at 52W high" : `−${r.down.toFixed(1)}% from high`}</span>
                      </span>
                    </div>
                    <RsChips rs={r.rsBy} idx={state.index} />
                    <ChartBox entry={entries[keyOf(r.symbol)]} tf={tf} period={period} height={220} high={r.high52} label={r.symbol} rs={rsFor(r)} onRetry={() => want([r.symbol])} />
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </main>
      <footer>Bars: {source === "zerodha" ? "Zerodha (Kite Connect)" : "Yahoo Finance (.NS tickers)"}. 52-week high from daily candles. Data can be delayed. Not financial advice.</footer>
    </div>
    </EmaVisibilityContext.Provider>
  );
}

function Kpi({ label, value, sub, className }: { label: string; value: number; sub: string; className?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</span>
      <span><b className={cn("font-mono text-xl", className)}>{value.toLocaleString("en-IN")}</b> <span className="text-xs text-muted-foreground">{sub}</span></span>
    </div>
  );
}

function Kv({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-3 border-b border-border/60 py-1.5 text-xs"><span className="shrink-0 text-muted-foreground">{k}</span><b className="truncate text-right font-mono font-medium">{v}</b></div>;
}

function ChartBox({ entry, tf, period, height, high, label, onRetry, rs }: { entry: Entry | undefined; tf: Timeframe; period: Period; height: number; high: number; label: string; onRetry: () => void; rs: RsLine | null }) {
  if (entry?.data) return <CandleChart bars={entry.data.bars} timeframe={tf} period={period} height={height} baseLine={entry.data.baseClose} highLine={high} axes rs={rs} label={`${label} ${TIMEFRAME_LABEL[tf]} chart`} />;
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded bg-muted/60 text-xs text-muted-foreground" style={{ height }}>
      {entry?.state === "error" ? <><span className="flex items-center gap-1 px-3 text-center text-failed"><TriangleAlert size={13} />{entry.error}</span><Button size="sm" variant="ghost" onClick={onRetry}>Try again</Button></>
        : <span className="flex items-center gap-1"><LoaderCircle size={13} className="animate-spin" />Loading…</span>}
    </div>
  );
}
