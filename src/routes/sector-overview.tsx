import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ArrowDown, ArrowUp, Boxes, Star, TrendingUp, Activity, LayoutList, LoaderCircle, RefreshCw, Search, Table2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ScreenerSync } from "@/components/ScreenerSync";
import { DataSourcePicker, useDataSource } from "@/components/DataSource";
import { useLocalState } from "@/hooks/use-local-state";
import { marketPhase } from "@/lib/display";
import { listSectors, loadSectorStats, loadSectorStrength, loadStockChart, type SectorStrength, type StockStat } from "@/lib/sector-charts/sector.functions";
import { SectorStrengthSection } from "@/components/sector-charts/SectorStrength";
import { BENCHMARKS, BENCH_KEYS, DAILY_PERIODS, EXCHANGES, PERIOD_LABEL, relativeStrength, type BenchKey, type Exchange } from "@/lib/sector-charts/types";
import { cn } from "@/lib/utils";

const SORT_KEYS = ["sector", "stocks", "day", "dayBreadth", "w1", "w1Breadth", "chg", "breadth", "rs"] as const;
type SortKey = (typeof SORT_KEYS)[number];

const search = z.object({
  period: z.enum(DAILY_PERIODS).optional().catch(undefined),
  ex: z.enum(EXCHANGES).optional().catch(undefined),
  bm: z.enum(BENCH_KEYS).optional().catch(undefined),
  sort: z.enum(SORT_KEYS).optional().catch(undefined),
  dir: z.enum(["asc", "desc"]).optional().catch(undefined),
});

export const Route = createFileRoute("/sector-overview")({
  validateSearch: search,
  loader: () => listSectors(),
  head: () => ({ meta: [{ title: "Sector overview · NSE Sector Charts" }, { name: "description", content: "Every sector in one table: average change, advancers and decliners, and strength vs the index." }] }),
  component: SectorOverview,
});

const BATCH = 40, PARALLEL = 2; // 40 stocks per server call, 2 calls at a time
const pct = (v: number | null | undefined, digits = 2) => (v == null ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`);
const tone = (v: number | null | undefined) => (v == null ? "text-muted-foreground" : v >= 0 ? "text-positive" : "text-failed");
const avgOf = (vals: number[]) => (vals.length ? vals.reduce((a, v) => a + v, 0) / vals.length : null);

type SectorRow = {
  sector: string; stocks: number; loaded: number;
  day: number | null; dayUp: number; dayDown: number;
  w1: number | null; w1Up: number; w1Down: number; // last 5 trading days
  chg: number | null; up: number; down: number;
  rs: number | null;
};

function SectorOverview() {
  const sectors = Route.useLoaderData();
  const s = Route.useSearch();
  const navigate = useNavigate({ from: "/sector-overview" });
  const runStats = useServerFn(loadSectorStats), runChart = useServerFn(loadStockChart), runStrength = useServerFn(loadSectorStrength);
  // strengthShown: Sector strength section starts hidden (replaces the older "strengthOpen", which defaulted to shown)
  const [prefs, setPrefs] = useLocalState("sector-overview-prefs", { hideSmall: false, strengthShown: false });
  const [q, setQ] = useState("");

  const period = s.period ?? "1Y", ex: Exchange = s.ex ?? "NSE", bm: BenchKey = s.bm ?? "500";
  const sort: SortKey = s.sort ?? "day", dir = s.dir ?? (sort === "sector" ? "asc" : "desc");
  const bench = BENCHMARKS[ex][bm];
  const [source, setSource] = useDataSource(); // Yahoo or Zerodha
  const set = useCallback((patch: Partial<z.infer<typeof search>>) => void navigate({ search: prev => ({ ...prev, ...patch }), replace: true }), [navigate]);

  // ---- data: every stock's period and day change, loaded in batches
  const [stats, setStats] = useState<Record<string, StockStat>>({});
  const [benchPct, setBenchPct] = useState<number | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0, failed: 0 });
  const gen = useRef(0);
  const symbols = useMemo(() => [...new Set(sectors.flatMap(g => g.stocks.map(x => x.symbol)))], [sectors]);
  const load = useCallback(() => {
    const id = ++gen.current;
    setStats({}); setBenchPct(null);
    setProgress({ done: 0, total: symbols.length, failed: 0 });
    runChart({ data: { symbol: bench.symbol, exchange: ex, timeframe: "1d", period, source } })
      .then(c => { if (id === gen.current) setBenchPct(c.periodChangePct); }).catch(() => {});
    const batches: string[][] = [];
    for (let i = 0; i < symbols.length; i += BATCH) batches.push(symbols.slice(i, i + BATCH));
    let next = 0;
    const worker = async () => {
      while (next < batches.length && id === gen.current) {
        const batch = batches[next++]!;
        let got: StockStat[] = [];
        try { got = await runStats({ data: { symbols: batch, exchange: ex, period, source } }); } catch { /* counted as failed below */ }
        if (id !== gen.current) return;
        const ok = got.filter(x => x.chg != null || x.day != null);
        setStats(m => { const n = { ...m }; for (const x of got) n[x.symbol] = x; return n; });
        setProgress(p => ({ ...p, done: p.done + batch.length, failed: p.failed + (batch.length - ok.length) }));
      }
    };
    void Promise.all(Array.from({ length: PARALLEL }, worker));
  }, [symbols, runStats, runChart, bench.symbol, ex, period, source]);
  useEffect(() => { load(); }, [load]);

  // ---- one row per sector
  const rows = useMemo(() => {
    const list: SectorRow[] = sectors.filter(g => !prefs.hideSmall || g.stocks.length >= 3).map(g => {
      const st = g.stocks.map(x => stats[x.symbol]).filter((x): x is StockStat => !!x);
      const days = st.map(x => x.day).filter((v): v is number => v != null);
      const chgs = st.map(x => x.chg).filter((v): v is number => v != null);
      const w1s = st.map(x => x.w1).filter((v): v is number => v != null);
      const chg = avgOf(chgs);
      return {
        sector: g.sector, stocks: g.stocks.length, loaded: st.length,
        day: avgOf(days), dayUp: days.filter(v => v > 0).length, dayDown: days.filter(v => v < 0).length,
        w1: avgOf(w1s), w1Up: w1s.filter(v => v > 0).length, w1Down: w1s.filter(v => v < 0).length,
        chg, up: chgs.filter(v => v > 0).length, down: chgs.filter(v => v < 0).length,
        rs: relativeStrength(chg, benchPct),
      };
    });
    const ql = q.trim().toLowerCase();
    const shown = ql ? list.filter(r => r.sector.toLowerCase().includes(ql)) : list;
    const val = (r: SectorRow): number | string | null =>
      sort === "sector" ? r.sector : sort === "stocks" ? r.stocks : sort === "day" ? r.day : sort === "w1" ? r.w1 : sort === "chg" ? r.chg : sort === "rs" ? r.rs
      : sort === "w1Breadth" ? (r.w1Up + r.w1Down ? r.w1Up / (r.w1Up + r.w1Down) : null)
      : sort === "dayBreadth" ? (r.dayUp + r.dayDown ? r.dayUp / (r.dayUp + r.dayDown) : null) : (r.up + r.down ? r.up / (r.up + r.down) : null);
    const m = dir === "asc" ? 1 : -1;
    return shown.sort((a, b) => {
      const x = val(a), y = val(b);
      if (x == null) return y == null ? 0 : 1; // missing values last either way
      if (y == null) return -1;
      return (typeof x === "string" ? x.localeCompare(y as string) : x - (y as number)) * m;
    });
  }, [sectors, stats, benchPct, prefs.hideSmall, q, sort, dir]);

  // ---- market breadth across every loaded stock
  const all = Object.values(stats);
  const dayAll = all.map(x => x.day).filter((v): v is number => v != null), chgAll = all.map(x => x.chg).filter((v): v is number => v != null);
  const marketChg = avgOf(chgAll);
  const busy = progress.done < progress.total;
  const sectorsUp = rows.filter(r => (r.chg ?? 0) > 0).length, beating = rows.filter(r => (r.rs ?? -Infinity) > 0).length;

  const head = (key: SortKey, label: string, title?: string, align: "left" | "right" = "right") => (
    <th className={cn("whitespace-nowrap px-3 py-2 font-medium", align === "right" && "text-right")} title={title}
      aria-sort={sort === key ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className="inline-flex items-center gap-1 hover:text-foreground"
        onClick={() => set({ sort: key, dir: sort === key ? (dir === "asc" ? "desc" : "asc") : key === "sector" ? "asc" : "desc" })}>
        {label}{sort === key && (dir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
      </button>
    </th>
  );
  // ---- sector strength: loads once the table's data is in (shares the daily chart cache)
  const [strength, setStrength] = useState<{ key: string; state: "loading" | "ready" | "error"; data: { sectors: SectorStrength[]; index: string; asOf: string | null } | null; error?: string }>({ key: "", state: "loading", data: null });
  const strengthKey = `${ex}|${source}`;
  const tableDone = progress.total > 0 && progress.done >= progress.total;
  useEffect(() => {
    if (!tableDone || strength.key === strengthKey) return;
    let on = true;
    setStrength({ key: strengthKey, state: "loading", data: null });
    runStrength({ data: { exchange: ex, source } })
      .then(d => on && setStrength({ key: strengthKey, state: "ready", data: d }))
      .catch(e => on && setStrength({ key: strengthKey, state: "error", data: null, error: e instanceof Error ? e.message : "Could not work out sector strength" }));
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableDone, strengthKey]);

  const openSector = (sector: string) => void navigate({ to: "/sector-charts", search: { sector, tf: "1d", period, ex, bm } });

  return (
    <div className="min-h-screen">
      <header className="app-header">
        <div className="brand-mark"><Boxes size={17} /></div>
        <div><b>NSE Sector Charts</b><span>Sector overview</span></div>
        <nav>
          <Button asChild size="sm" variant="ghost"><Link to="/sector-charts"><LayoutList size={14} />Sector charts</Link></Button>
          <Button size="sm" variant="active" aria-current="page"><Table2 size={14} />Sector overview</Button>
          <Button asChild size="sm" variant="ghost"><Link to="/leadership-board"><Star size={14} />Leadership board</Link></Button>
          <Button asChild size="sm" variant="ghost"><Link to="/near-highs"><TrendingUp size={14} />Near 52W high</Link></Button>
          <Button asChild size="sm" variant="ghost"><Link to="/market-breadth"><Activity size={14} />Market breadth</Link></Button>
        </nav>
        <div className="market-pill">
          {benchPct != null && <span className="hidden items-center gap-1 lg:flex">{bench.name} <b className={tone(benchPct)}>{pct(benchPct)}</b><small>{PERIOD_LABEL[period].toLowerCase()}</small></span>}
          <i className={marketPhase().open ? "!bg-positive" : ""} />{marketPhase().label}
        </div>
        <ScreenerSync />
        <ThemeToggle />
      </header>

      <main className="app-main space-y-3">
        <h1 className="sr-only">Sector overview</h1>

        {/* Controls */}
        <section aria-label="Overview controls" className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-md border border-border bg-card p-3">
          <Field label="Period"><Segmented value={period} options={DAILY_PERIODS} label="Period" render={v => PERIOD_LABEL[v]} onChange={v => set({ period: v })} /></Field>
          <DataSourcePicker value={source} onChange={setSource} />
          <Field label="Exchange"><Segmented value={ex} options={EXCHANGES} label="Exchange" onChange={v => set({ ex: v })} /></Field>
          <Field label="RS vs"><Segmented value={bm} options={BENCH_KEYS} label="Relative strength benchmark" render={v => BENCHMARKS[ex][v].name} onChange={v => set({ bm: v })} /></Field>
          <Field label="Find a sector">
            <label className="flex h-8 w-56 items-center gap-2 rounded-md border border-input bg-card px-2 text-muted-foreground">
              <Search size={13} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Sector name" className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none" />
              {q && <button type="button" aria-label="Clear" onClick={() => setQ("")}><X size={13} /></button>}
            </label>
          </Field>
          <label className="flex h-8 items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={prefs.hideSmall} onChange={e => setPrefs({ ...prefs, hideSmall: e.target.checked })} />Skip sectors with 1–2 stocks</label>
        </section>

        <SectorStrengthSection data={strength.key === strengthKey ? strength.data : null} state={strength.key === strengthKey ? strength.state : "loading"} error={strength.error}
          open={prefs.strengthShown ?? false} onToggle={() => setPrefs({ ...prefs, strengthShown: !(prefs.strengthShown ?? false) })} onPick={openSector} />

        {/* Market breadth */}
        <section aria-label="Market breadth" className="flex flex-wrap items-center gap-x-7 gap-y-3 rounded-md border border-border bg-card px-4 py-3">
          <Stat label="Avg day change · all stocks" value={pct(avgOf(dayAll))} className={tone(avgOf(dayAll))} />
          <Stat label="Up / down today" value={`${dayAll.filter(v => v > 0).length} / ${dayAll.filter(v => v < 0).length}`} />
          <Stat label={`Avg change · ${PERIOD_LABEL[period]}`} value={pct(marketChg)} className={tone(marketChg)} />
          <Stat label={`Up / down · ${PERIOD_LABEL[period]}`} value={`${chgAll.filter(v => v > 0).length} / ${chgAll.filter(v => v < 0).length}`} />
          <Stat label="Sectors up" value={`${sectorsUp} / ${rows.length}`} />
          <Stat label={`Sectors beating ${bench.name}`} value={benchPct == null ? "–" : `${beating} / ${rows.length}`} />
          <div className="ml-auto flex min-w-[240px] flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{busy ? <span className="flex items-center gap-1"><LoaderCircle size={12} className="animate-spin" />Loading stocks</span> : "All stocks loaded"} · <b className="text-foreground">{progress.done} of {progress.total}</b>{progress.failed > 0 && <span className="text-failed"> · {progress.failed} no data</span>}</span>
              <Button size="sm" variant="ghost" onClick={load} disabled={busy}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-[width]" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
          </div>
        </section>

        {/* Sector table */}
        <section aria-label="Sectors" className="overflow-hidden rounded-md border border-border bg-card">
          <div className="max-h-[calc(100vh-17rem)] overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
                <tr>
                  {head("sector", "Sector", undefined, "left")}
                  {head("stocks", "Stocks")}
                  {head("day", "Avg day %", "Average of each stock's change today vs previous close")}
                  {head("dayBreadth", "Up / down today", "Stocks up and down today (sorts by share of advancers)")}
                  {head("w1", "Avg % · 1W", "Average of each stock's % change over the last 5 trading days")}
                  {head("w1Breadth", "Up / down · 1W", "Stocks up and down over the last 5 trading days (sorts by share of advancers)")}
                  {head("chg", `Avg % · ${PERIOD_LABEL[period]}`, "Average of each stock's % change over the period")}
                  {head("breadth", `Up / down · ${PERIOD_LABEL[period]}`, "Stocks up and down over the period (sorts by share of advancers)")}
                  {head("rs", `vs ${bench.name}`, "Relative strength of the sector average vs the index over the period")}
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.sector} onClick={() => openSector(r.sector)} className="cursor-pointer border-t border-border hover:bg-accent/60" title={`Open ${r.sector} in Sector charts`}>
                    <td className="px-3 py-2 font-sans font-medium">{r.sector}</td>
                    <td className="px-3 py-2 text-right font-mono text-muted-foreground">{r.loaded < r.stocks ? `${r.loaded}/${r.stocks}` : r.stocks}</td>
                    <td className={cn("px-3 py-2 text-right font-mono", tone(r.day))}>{pct(r.day)}</td>
                    <td className="px-3 py-2"><Breadth up={r.dayUp} down={r.dayDown} /></td>
                    <td className={cn("px-3 py-2 text-right font-mono", tone(r.w1))}>{pct(r.w1)}</td>
                    <td className="px-3 py-2"><Breadth up={r.w1Up} down={r.w1Down} /></td>
                    <td className={cn("px-3 py-2 text-right font-mono font-semibold", tone(r.chg))}>{pct(r.chg)}</td>
                    <td className="px-3 py-2"><Breadth up={r.up} down={r.down} /></td>
                    <td className={cn("px-3 py-2 text-right font-mono", tone(r.rs))}>{pct(r.rs)}</td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={9} className="px-3 py-10 text-center text-muted-foreground">No sector matches “{q}”.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
        <p className="text-[11px] text-muted-foreground">Daily closes from {source === "zerodha" ? "Zerodha (Kite Connect)" : "Yahoo Finance"}; averages are equal-weighted. Click a sector to open its charts. Free data can be delayed. Not financial advice.</p>
      </main>
    </div>
  );
}

/** "4 / 1" with a small green/red bar showing the split. */
function Breadth({ up, down }: { up: number; down: number }) {
  const n = up + down;
  return (
    <div className="flex items-center justify-end gap-2">
      <span className="font-mono"><span className="text-positive">{up}</span> / <span className="text-failed">{down}</span></span>
      <span className="flex h-1.5 w-16 overflow-hidden rounded-full bg-muted" aria-hidden>
        {n > 0 && <><i className="block h-full bg-positive" style={{ width: `${(up / n) * 100}%` }} /><i className="block h-full bg-failed" style={{ width: `${(down / n) * 100}%` }} /></>}
      </span>
    </div>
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
