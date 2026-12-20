import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { LoaderCircle, Play, RefreshCw, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppFooter, AppHeader, AppMain } from "@/components/AppShell";
import { Field, Note, Progress, SearchBox, Segmented as Seg, Toolbar, ToolbarRow, selectClass } from "@/components/controls";
import { DataMenu, useDataSource } from "@/components/DataSource";
import { ChartScanner, type ScanItem } from "@/components/sector-charts/ChartScanner";
import { money } from "@/lib/display";
import { listSectors, loadNearHighs, loadSectorStats, type NearHighRow } from "@/lib/sector-charts/sector.functions";
import { RS_SPANS, type RsSpan } from "@/lib/sector-charts/leadership";
import { TIMEFRAMES, PERIODS, fitPeriod, isIntraday, type Period, type Timeframe } from "@/lib/sector-charts/types";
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
  stock: z.string().max(60).optional().catch(undefined),
  tf: z.enum(TIMEFRAMES).optional().catch(undefined),
  period: z.enum(PERIODS).optional().catch(undefined),
  page: z.number().int().min(0).optional().catch(undefined),
});
type Search = z.infer<typeof search>;

export const Route = createFileRoute("/near-highs")({
  validateSearch: search,
  loader: () => listSectors(),
  head: () => ({ meta: [{ title: "Near 52W high · Coil" }, { name: "description", content: "Every stock within a chosen % of its 52-week high, by sector, with a chart scanner." }] }),
  component: NearHighs,
});

const BATCH = 40, PARALLEL = 2, PAGE = 100;
const pct = (v: number | null | undefined, d = 1) => (v == null ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null ? "text-muted-foreground" : v >= 0 ? "text-positive" : "text-failed");
const capCr = (v: number | null) => (v == null ? "–" : v >= 1e5 ? `₹${(v / 1e5).toFixed(1)}L Cr` : `₹${Math.round(v).toLocaleString("en-IN")} Cr`);
const downText = (d: number) => (d < 0.05 ? "at high" : `−${d.toFixed(1)}%`);
const dateText = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "–");
const RS_LABEL: Record<RsSpan, string> = { w1: "1W", m1: "1M", m3: "3M" };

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


function NearHighs() {
  const sectors = Route.useLoaderData();
  const s = Route.useSearch();
  const navigate = useNavigate({ from: "/near-highs" });
  const set = useCallback((patch: Partial<Search>) => void navigate({ search: prev => ({ ...prev, ...patch }), replace: true, resetScroll: "view" in patch }), [navigate]); // keep the scroll position, except entering/leaving the scan
  const runStats = useServerFn(loadSectorStats), runNear = useServerFn(loadNearHighs);
  const [source, setSource] = useDataSource();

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

  // ---- scan: the filtered list, in the same order, in the shared chart scanner
  const scanItems: ScanItem[] = useMemo(() => list.map(r => {
    const st = statFor.get(r.sector);
    return {
      symbol: r.symbol, name: r.name, sector: r.sector, price: r.price, d1: r.d1, chg1y: r.chg1y, rsBy: r.rsBy, rsHighs: r.rsHighs, rsStrong: r.rsStrong, highLine: r.high52, info: r.info,
      badge: { text: `${r.down < 0.05 ? "At 52W high" : `−${r.down.toFixed(1)}% from 52W high`} ${money(r.high52)}`, tone: r.down <= 5 ? "good" : "watch" },
      stripTag: { text: downText(r.down), good: r.down < 0.05 },
      details: [
        ["52W high", money(r.high52)],
        ["High made on", `${dateText(r.highDate)}${r.newHigh ? " (latest)" : ""}`],
        ["Down from high", r.down < 0.05 ? "at high" : `−${r.down.toFixed(2)}%`],
        ["To reach high", r.down < 0.05 ? "–" : `+${((r.high52 / r.price - 1) * 100).toFixed(2)}%`],
        ["RS line vs its 52W high", r.rsDown == null ? "–" : `${r.rsDown < 0.05 ? "at high" : `−${r.rsDown.toFixed(2)}%`}${r.rsNewHigh ? " · new high" : ""}${leads(r) ? " · leads price" : ""}`],
        ["Sector", r.sector],
        ...(st ? [["Sector near highs", `${st.near} of ${st.total} (${Math.round((st.near / st.total) * 100)}%)`] as [string, string]] : []),
        ["Market cap", capCr(r.mcap)],
        ["P/E", r.pe == null ? "–" : r.pe.toFixed(1)],
      ],
    };
  }), [list, statFor]);
  const startScan = (sym?: string) => { set({ view: "scan", stock: sym ?? list[0]?.symbol, page: undefined }); window.scrollTo({ top: 0 }); };

  const setWithin = (v: number) => set(isRs ? { rsWithin: v === DEFAULT_RS_WITHIN ? undefined : v } : { within: v === DEFAULT_WITHIN ? undefined : v });
  const commitWithin = (text: string) => { const v = Number(text); if (Number.isFinite(v) && v >= 0.1 && v <= 100) setWithin(v); else setWithinText(String(within)); };
  const quick: readonly number[] = isRs ? RS_QUICK : QUICK;
  const scope = `${isRs ? `RS line within ${within}% of its 52W high` : `within ${within}% of 52W high`}${show !== "all" ? ` · ${SHOW_LABEL[show]}` : ""}${sectorFilter ? ` · ${sectorFilter}` : " · all sectors"}${mcap !== "any" ? ` · MCap ${MCAP_LABEL[mcap]}` : ""}`;

  return (
    <div className="min-h-screen">
      <AppHeader page="/near-highs" />

      <AppMain title="Near 52-week high">

        {view === "list" ? <>
          {/* Controls: what counts as near (top row), which stocks (bottom row) */}
          <Toolbar label="Filters">
            <ToolbarRow>
              <Field label="Based on">
                <Seg value={isRs ? "rs" : "price"} options={["price", "rs"] as const} label="Based on"
                  render={v => (v === "price" ? "Price" : <span className={isRs ? "text-[#2563eb]" : ""}>RS line (÷ {state.index})</span>)}
                  onChange={v => set({ basis: v === "rs" ? "rs" : undefined, show: undefined })} />
              </Field>
              <Field label={isRs ? "RS within % of its 52W high" : "Within % of 52W high"}>
                <span className="flex max-w-full items-center gap-2">
                  <label className="flex h-8 w-[72px] shrink-0 items-center gap-1 rounded-md border border-input bg-card px-2 text-xs focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-ring/30">
                    <input value={withinText} inputMode="decimal" aria-label={isRs ? "RS line within % of its 52-week high" : "Within % of 52-week high"} onChange={e => setWithinText(e.target.value)} onBlur={e => commitWithin(e.target.value)}
                      onKeyDown={e => { if (e.key === "Enter") commitWithin((e.target as HTMLInputElement).value); }} className="w-full min-w-0 bg-transparent font-mono font-semibold outline-none" />%
                  </label>
                  <Seg value={quick.includes(within) ? within : null} options={quick} label="Quick %" render={v => `${v}%`} onChange={setWithin} />
                </span>
              </Field>
              {isRs && <Field label="Show"><Seg value={show} options={SHOWS} label="Show" render={v => SHOW_LABEL[v]} onChange={v => set({ show: v === "all" ? undefined : v })} /></Field>}
              <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
                <DataMenu source={source} onSource={setSource} />
                <Button size="sm" variant="ghost" onClick={() => void load()} disabled={busy}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
                <Button size="sm" variant="primary" onClick={() => startScan()} disabled={!list.length}><Play size={13} />Scan charts <span className="font-mono">{list.length}</span></Button>
              </div>
            </ToolbarRow>
            <ToolbarRow>
              <Field label="Search" className="w-full sm:w-auto"><SearchBox value={q} onChange={setQ} placeholder="Symbol or company" label="Search stocks" className="sm:w-48" /></Field>
              <Field label="Sector" className="w-full sm:w-auto">
                <select value={sectorFilter} onChange={e => set({ sector: e.target.value || undefined })} className={cn(selectClass, "sm:w-56")} aria-label="Sector">
                  <option value="">All sectors</option>
                  {sectors.map(g => <option key={g.sector} value={g.sector}>{g.sector}{statFor.get(g.sector) ? ` (${statFor.get(g.sector)!.near} near)` : ""}</option>)}
                </select>
              </Field>
              <Field label="Min market cap"><Seg value={mcap} options={MCAPS} label="Minimum market cap" render={v => MCAP_LABEL[v]} onChange={v => set({ mcap: v === "any" ? undefined : v })} /></Field>
            </ToolbarRow>
          </Toolbar>

          {/* Summary */}
          <section aria-label="Summary" className="flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3 xl:flex-row xl:items-center">
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 lg:grid-cols-4 xl:flex xl:gap-x-8">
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
            </div>
            <Note className="whitespace-normal xl:ml-auto xl:max-w-[420px] xl:justify-end xl:text-right">
              {state.phase === "loading" && <><LoaderCircle size={12} className="animate-spin" />Loading daily data · {state.done} of {state.total}</>}
              {state.phase === "working" && <><LoaderCircle size={12} className="animate-spin" />Finding 52W highs…</>}
              {state.phase === "error" && <span className="flex items-center gap-1 text-failed"><TriangleAlert size={12} />{state.error}</span>}
              {state.phase === "ready" && <>{isRs ? `RS = stock ÷ ${state.index}, daily closes` : "Daily data"}{state.asOf ? ` · to ${dateText(state.asOf)}` : ""}{state.missing > 0 ? ` · ${state.missing} without data` : ""} · sorted by {isRs ? "RS distance from its high" : "distance from high"}</>}
            </Note>
          </section>
          {busy && <Progress done={state.done} total={state.total} />}

          <div className="flex flex-col gap-3 xl:flex-row">
            {/* Table */}
            <section aria-label="Stocks near their 52-week high" className="min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-card">
              <div className="thin-scrollbar overflow-x-auto">
                <table className="w-full min-w-[860px] text-xs">
                  <thead className="bg-muted text-left text-[11px] text-muted-foreground [&_th]:whitespace-nowrap">
                    {isRs ? (
                      <tr>
                        <th className="px-2 py-2">#</th><th className="px-2 py-2">Stock</th><th className="px-2 py-2">Sector</th>
                        <th className="px-2 py-2 text-[#2563eb]">RS line vs its 52W high ↑</th><th className="px-2 py-2">Price vs 52W high</th>
                        <th className="px-2 py-2 text-right">1D</th><th className="px-2 py-2 text-right" title={`RS vs ${state.index} over the last 63 trading days`}>3M RS</th><th className="px-2 py-2 text-right">1Y</th><th className="px-2 py-2 text-right">MCap</th><th className="px-2 py-2 text-right" title="Price / earnings (Screener); – for a loss-maker">P/E</th>
                      </tr>
                    ) : (
                      <tr>
                        <th className="px-2 py-2">#</th><th className="px-2 py-2">Stock</th><th className="px-2 py-2">Sector</th><th className="px-2 py-2 text-right">Price</th>
                        <th className="px-2 py-2 text-right">52W high</th><th className="px-2 py-2">Down from high ↑</th><th className="px-2 py-2 text-right">1D</th><th className="px-2 py-2 text-right">1Y</th>
                        <th className="px-2 py-2">RS vs {state.index === "Nifty 500" ? "N500" : state.index}</th><th className="px-2 py-2 text-right">MCap</th><th className="px-2 py-2 text-right" title="Price / earnings (Screener); – for a loss-maker">P/E</th>
                      </tr>
                    )}
                  </thead>
                  <tbody>
                    {isRs ? list.slice(0, shown).map((r, i) => (
                      <tr key={r.symbol} onClick={() => startScan(r.symbol)} className="cursor-pointer border-t border-border hover:bg-accent/60" title={`Open ${r.symbol} chart (scan from here)`}>
                        <td className="px-2 py-1.5 font-mono font-bold text-muted-foreground">{i + 1}</td>
                        <td className="px-2 py-1.5"><b className="font-mono">{r.symbol}</b>
                          {r.rsNewHigh && <span className="ml-1.5 whitespace-nowrap rounded bg-[#2563eb]/10 px-1 text-[10px] font-semibold text-[#2563eb]" title={`RS line (÷ ${state.index}) set a new 52-week high on the latest session`}>● RS new high</span>}
                          {leads(r) && <span className="ml-1.5 whitespace-nowrap rounded bg-positive/10 px-1 text-[10px] font-semibold text-positive" title={`RS line within ${LEADS_RS}% of its high while the price is ${r.down.toFixed(1)}% below its own high`}>RS leads</span>}
                          {r.sme && <span className="ml-1.5 rounded bg-muted px-1 text-[10px]">SME</span>}
                          <div className="max-w-[160px] truncate font-sans text-[11px] text-muted-foreground">{r.name}</div></td>
                        <td className="px-2 py-1.5"><div className="max-w-[150px] truncate" title={r.sector}>{r.sector}</div></td>
                        <td className="w-[190px] px-2 py-1.5"><DownBar down={r.rsDown ?? 0} within={within} rs /></td>
                        <td className="w-[170px] px-2 py-1.5" title={`52W high ${money(r.high52)} on ${dateText(r.highDate)}`}><DownBar down={r.down} within={DEFAULT_WITHIN} /></td>
                        <td className={cn("px-2 py-1.5 text-right font-mono", tone(r.d1))}>{pct(r.d1)}</td>
                        <td className={cn("px-2 py-1.5 text-right font-mono", tone(r.rsBy.m3))}>{pct(r.rsBy.m3)}</td>
                        <td className={cn("px-2 py-1.5 text-right font-mono", tone(r.chg1y))}>{pct(r.chg1y)}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-muted-foreground">{capCr(r.mcap)}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-muted-foreground">{r.pe == null ? "–" : r.pe.toFixed(1)}</td>
                      </tr>
                    )) : list.slice(0, shown).map((r, i) => (
                      <tr key={r.symbol} onClick={() => startScan(r.symbol)} className="cursor-pointer border-t border-border hover:bg-accent/60" title={`Open ${r.symbol} chart (scan from here)`}>
                        <td className="px-2 py-1.5 font-mono font-bold text-muted-foreground">{i + 1}</td>
                        <td className="px-2 py-1.5"><b className="font-mono">{r.symbol}</b>{r.newHigh && <span className="ml-1.5 whitespace-nowrap rounded bg-positive/10 px-1 text-[10px] font-semibold text-positive" title={`New 52-week high on ${dateText(r.highDate)}`}>New high</span>}{r.sme && <span className="ml-1.5 rounded bg-muted px-1 text-[10px]">SME</span>}
                          <div className="max-w-[150px] truncate font-sans text-[11px] text-muted-foreground">{r.name}</div></td>
                        <td className="px-2 py-1.5"><div className="max-w-[120px] truncate" title={r.sector}>{r.sector}</div></td>
                        <td className="px-2 py-1.5 text-right font-mono">{money(r.price)}</td>
                        <td className="px-2 py-1.5 text-right font-mono text-muted-foreground" title={`High on ${dateText(r.highDate)}`}>{money(r.high52)}</td>
                        <td className="w-[170px] px-2 py-1.5"><DownBar down={r.down} within={within} /></td>
                        <td className={cn("px-2 py-1.5 text-right font-mono", tone(r.d1))}>{pct(r.d1)}</td>
                        <td className={cn("px-2 py-1.5 text-right font-mono", tone(r.chg1y))}>{pct(r.chg1y)}</td>
                        <td className="px-2 py-1.5"><RsChips rs={r.rsBy} idx={state.index} /></td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-muted-foreground">{capCr(r.mcap)}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-muted-foreground">{r.pe == null ? "–" : r.pe.toFixed(1)}</td>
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
            <section aria-label="Sectors near highs" className="w-full shrink-0 self-start overflow-hidden rounded-lg border border-border bg-card xl:w-[360px]">
              <div className="border-b border-border px-3 py-2.5 text-sm font-semibold">{isRs ? "Sectors with RS near highs" : "Sectors near highs"} <span className="text-[11px] font-normal text-muted-foreground">{isRs ? `RS within ${within}% of its high` : `stocks within ${within}% of high`}</span></div>
              <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                <Seg value={statSort} options={["share", "count"] as const} label="Sort sectors" render={v => (v === "share" ? "By share" : "By count")} onChange={setStatSort} />
                {sectorFilter ? <button type="button" onClick={() => set({ sector: undefined })} className="ml-auto flex items-center gap-1 text-[11px] text-primary hover:underline"><X size={12} />Clear sector</button>
                  : <span className="ml-auto whitespace-nowrap text-[11px] text-muted-foreground" title={statSort === "share" ? "Sectors with 1–2 stocks are listed after the rest" : undefined}>click a sector to filter</span>}
              </div>
              <table className="w-full text-xs">
                <thead className="bg-muted text-left text-[11px] text-muted-foreground [&_th]:whitespace-nowrap"><tr><th className="px-3 py-1.5 font-medium">Sector</th><th className="px-3 py-1.5 text-right font-medium">Near / total</th><th className="w-[130px] px-3 py-1.5 font-medium">Share</th></tr></thead>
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
          <ChartScanner items={scanItems} scope={scope} sortNote={isRs ? "sorted by RS distance from its high" : "sorted by distance from high"} detailsTitle="Near-high details"
            benchName={state.index} source={source} busy={busy} showHighKey
            state={{ layout, stock: s.stock, tf, period, page: s.page ?? 0 }} onChange={p => set(p)} />
        )}
      </AppMain>
      <AppFooter>Bars: {source === "zerodha" ? "Zerodha (Kite Connect)" : "Yahoo Finance (.NS tickers)"}. 52-week high from daily candles. Data can be delayed. Not financial advice.</AppFooter>
    </div>
  );
}

function Kpi({ label, value, sub, className }: { label: string; value: number; sub: string; className?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate text-[11px] text-muted-foreground" title={label}>{label}</span>
      <span className="truncate"><b className={cn("font-mono text-xl font-semibold tabular-nums", className)}>{value.toLocaleString("en-IN")}</b> <span className="text-xs text-muted-foreground" title={sub}>{sub}</span></span>
    </div>
  );
}


