import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { Boxes, LayoutList, LoaderCircle, Play, RefreshCw, Search, Settings2, Star, Table2, TrendingUp, Activity, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ScreenerSync } from "@/components/ScreenerSync";
import { DataSourcePicker, useDataSource } from "@/components/DataSource";
import { LeadershipSettings, ScoreBar } from "@/components/sector-charts/Leadership";
import { ChartScanner, type ScanItem } from "@/components/sector-charts/ChartScanner";
import { useLocalState } from "@/hooks/use-local-state";
import { marketPhase } from "@/lib/display";
import { listSectors, loadLeadershipBoard, loadSectorStats, type BoardRow, type BoardScore } from "@/lib/sector-charts/sector.functions";
import { DEFAULT_LEADERSHIP_PARAMS, LEADERSHIP_PARTS, normalizeLeadershipParams, type LeadershipParams } from "@/lib/sector-charts/leadership";
import { PERIODS, TIMEFRAMES, fitPeriod, isIntraday, type Period, type Timeframe } from "@/lib/sector-charts/types";
import { cn } from "@/lib/utils";

const MODES = ["sector", "market"] as const;
type Mode = (typeof MODES)[number];
const TIERS = ["all", "Strong", "Average", "Weak"] as const;

const search = z.object({
  mode: z.enum(MODES).optional().catch(undefined),
  sector: z.string().max(120).optional().catch(undefined),
  tier: z.enum(TIERS).optional().catch(undefined),
  // chart scan (same settings as the Near 52W high scan)
  view: z.enum(["list", "scan"]).optional().catch(undefined),
  layout: z.enum(["focus", "grid"]).optional().catch(undefined),
  stock: z.string().max(25).optional().catch(undefined),
  tf: z.enum(TIMEFRAMES).optional().catch(undefined),
  period: z.enum(PERIODS).optional().catch(undefined),
  page: z.number().int().min(0).optional().catch(undefined),
});

export const Route = createFileRoute("/leadership-board")({
  validateSearch: search,
  loader: () => listSectors(),
  head: () => ({ meta: [{ title: "Leadership board · NSE Sector Charts" }, { name: "description", content: "Every stock ranked by Leadership score, within its sector or across the market." }] }),
  component: LeadershipBoard,
});

const BATCH = 40, PARALLEL = 2, PAGE = 100;
const pct = (v: number | null | undefined, d = 1) => (v == null ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const capCr = (v: number | null) => (v == null ? "–" : v >= 1e5 ? `₹${(v / 1e5).toFixed(1)}L Cr` : `₹${Math.round(v).toLocaleString("en-IN")} Cr`);
const TIER_CLASS = { Strong: "bg-positive/10 text-positive border-positive/40", Average: "bg-watch/15 text-watch border-watch/50", Weak: "bg-failed/10 text-failed border-failed/40" } as const;
const TIER_TEXT = { Strong: "text-positive", Average: "text-watch", Weak: "text-failed" } as const;

function LeadershipBoard() {
  const sectors = Route.useLoaderData();
  const s = Route.useSearch();
  const navigate = useNavigate({ from: "/leadership-board" });
  const set = useCallback((patch: Partial<z.infer<typeof search>>) => void navigate({ search: prev => ({ ...prev, ...patch }), replace: true }), [navigate]);
  const runStats = useServerFn(loadSectorStats), runBoard = useServerFn(loadLeadershipBoard);
  const [source, setSource] = useDataSource();
  const [savedParams, setSavedParams] = useLocalState("leadership-params", DEFAULT_LEADERSHIP_PARAMS as LeadershipParams);
  const params = useMemo(() => normalizeLeadershipParams(savedParams), [savedParams]);
  const custom = JSON.stringify(params) !== JSON.stringify(DEFAULT_LEADERSHIP_PARAMS);
  const [prefs, setPrefs] = useLocalState("leadership-board-prefs", { onlyFirst: false, minScore: 0 });
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [settings, setSettings] = useState(false);

  const mode: Mode = s.mode ?? "sector", tier = s.tier ?? "all", sectorFilter = s.sector ?? "";

  // ---- data: warm the daily 1Y cache in batches (progress bar), then score everything
  const [rows, setRows] = useState<BoardRow[]>([]);
  const [state, setState] = useState<{ phase: "loading" | "scoring" | "ready" | "error"; done: number; total: number; error?: string; index: string }>({ phase: "loading", done: 0, total: 0, index: "Nifty 500" });
  const gen = useRef(0);
  const symbols = useMemo(() => [...new Set(sectors.flatMap(g => g.stocks.map(x => x.symbol)))], [sectors]);
  const load = useCallback(async () => {
    const id = ++gen.current;
    setState({ phase: "loading", done: 0, total: symbols.length, index: "Nifty 500" });
    const batches: string[][] = [];
    for (let i = 0; i < symbols.length; i += BATCH) batches.push(symbols.slice(i, i + BATCH));
    let next = 0;
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      while (next < batches.length && id === gen.current) {
        const b = batches[next++]!;
        try { await runStats({ data: { symbols: b, exchange: "NSE", period: "1Y", source } }); } catch { /* scored with what loaded */ }
        if (id === gen.current) setState(st => ({ ...st, done: Math.min(st.total, st.done + b.length) }));
      }
    }));
    if (id !== gen.current) return;
    setState(st => ({ ...st, phase: "scoring" }));
    try {
      const r = await runBoard({ data: { exchange: "NSE", source, params } });
      if (id === gen.current) { setRows(r.rows); setState(st => ({ ...st, phase: "ready", index: r.index })); }
    } catch (e) {
      if (id === gen.current) setState(st => ({ ...st, phase: "error", error: e instanceof Error ? e.message : "Could not score the stocks" }));
    }
  }, [symbols, runStats, runBoard, source, params]);
  useEffect(() => { void load(); }, [load]);

  // ---- filter + sort for the chosen scoring
  const sc = (r: BoardRow): BoardScore => (mode === "market" ? r.market : r.sector_);
  const filtered = useMemo(() => {
    const ql = q.trim().toUpperCase();
    return rows
      .filter(r => !sectorFilter || r.sector === sectorFilter)
      .filter(r => tier === "all" || sc(r).tier === tier)
      .filter(r => sc(r).score >= (prefs.minScore || 0))
      .filter(r => !prefs.onlyFirst || sc(r).place === 1)
      .filter(r => !ql || r.symbol.includes(ql) || r.name.toUpperCase().includes(ql))
      .sort((a, b) => sc(a).rank - sc(b).rank);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, mode, sectorFilter, tier, prefs.minScore, prefs.onlyFirst, q]);
  useEffect(() => setShown(PAGE), [mode, sectorFilter, tier, prefs.minScore, prefs.onlyFirst, q]);

  // ---- chart scan: the filtered board, in the same order
  const view = s.view ?? "list", layout = s.layout ?? "focus";
  const tf: Timeframe = s.tf ?? "1d", period: Period = fitPeriod(tf, s.period ?? (isIntraday(tf) ? "1S" : "1Y"));
  const scanItems: ScanItem[] = useMemo(() => filtered.map(r => {
    const x = sc(r);
    return {
      symbol: r.symbol, name: r.name, sector: r.sector, chg1y: r.chg1y, rsBy: r.rsBy, rsHighs: r.rsHighs, info: r.info,
      badge: { text: `#${x.rank} · score ${x.score} · ${x.tier}`, tone: x.tier === "Strong" ? "good" : x.tier === "Average" ? "watch" : "bad" },
      stripTag: { text: String(x.score), good: x.tier === "Strong" },
      details: [
        ["Leadership score", `${x.score}/100 · ${x.tier}`],
        ["Rank", `#${x.rank} ${mode === "sector" ? "(sector-relative)" : "(market-wide)"}`],
        ["Place in sector", `#${x.place} of ${r.sectorSize}`],
        ["Sector", r.sector],
        ["1Y change", pct(r.chg1y)],
        [`vs ${state.index}`, pct(r.rsVsIndex)],
        ["52W high", r.off52 == null ? "–" : r.off52 === 0 ? "at high" : pct(r.off52)],
        ["Market cap", capCr(r.mcap)],
        ["Strengths", r.good.slice(0, 2).join(" · ") || "–"],
        ["Weak points", r.bad.slice(0, 2).join(" · ") || "–"],
      ],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [filtered, mode, state.index]);
  const startScan = () => { set({ view: "scan", stock: filtered[0]?.symbol, page: undefined }); window.scrollTo({ top: 0 }); };
  const scope = `${mode === "sector" ? "sector-relative" : "market-wide"} scores${sectorFilter ? ` · ${sectorFilter}` : " · all sectors"}${tier !== "all" ? ` · ${tier}` : ""}${prefs.minScore ? ` · score ≥ ${prefs.minScore}` : ""}${prefs.onlyFirst ? " · sector #1 only" : ""}${q.trim() ? ` · “${q.trim()}”` : ""}`;

  const count = (t: string) => rows.filter(r => sc(r).tier === t).length;
  const busy = state.phase === "loading" || state.phase === "scoring";
  const openStock = (r: BoardRow) => void navigate({ to: "/sector-charts", search: { sector: r.sector, stock: r.symbol, layout: "focus", sort: "leader" } });

  return (
    <div className="min-h-screen">
      <header className="app-header">
        <div className="brand-mark"><Boxes size={17} /></div>
        <div><b>NSE Sector Charts</b><span>Leadership board</span></div>
        <nav>
          <Button asChild size="sm" variant="ghost"><Link to="/sector-charts"><LayoutList size={14} />Sector charts</Link></Button>
          <Button asChild size="sm" variant="ghost"><Link to="/sector-overview"><Table2 size={14} />Sector overview</Link></Button>
          <Button size="sm" variant="active" aria-current="page"><Star size={14} />Leadership board</Button>
          <Button asChild size="sm" variant="ghost"><Link to="/near-highs"><TrendingUp size={14} />Near 52W high</Link></Button>
          <Button asChild size="sm" variant="ghost"><Link to="/market-breadth"><Activity size={14} />Market breadth</Link></Button>
        </nav>
        <div className="market-pill"><i className={marketPhase().open ? "!bg-positive" : ""} />{marketPhase().label}</div>
        <ScreenerSync />
        <ThemeToggle />
      </header>

      <main className="app-main space-y-3">
        <h1 className="sr-only">Leadership board</h1>
        {view === "scan" ? (
          <ChartScanner items={scanItems} scope={scope} sortNote="sorted by Leadership score" detailsTitle="Leadership details" benchName={state.index} source={source}
            busy={busy} state={{ layout, stock: s.stock, tf, period, page: s.page ?? 0 }} onChange={p => set(p)} />
        ) : <>

        {/* Controls */}
        <section aria-label="Board controls" className="flex flex-wrap items-end gap-x-5 gap-y-3 rounded-md border border-border bg-card p-3">
          <Field label="Scores">
            <Seg value={mode} options={MODES} label="Scoring" onChange={v => set({ mode: v })} render={v => (v === "sector" ? "Sector-relative" : "Market-wide")}
              title={v => (v === "sector" ? "Ranked within each sector: the same scores as the Sector charts badges" : "Ranked against every stock: scores comparable across sectors")} />
          </Field>
          <Field label="Search">
            <label className="flex h-8 w-52 items-center gap-2 rounded-md border border-input bg-card px-2 text-muted-foreground">
              <Search size={13} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Symbol or company" className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none" />
              {q && <button type="button" aria-label="Clear" onClick={() => setQ("")}><X size={13} /></button>}
            </label>
          </Field>
          <Field label="Sector">
            <select value={sectorFilter} onChange={e => set({ sector: e.target.value || undefined })} className="h-8 w-52 rounded-md border border-input bg-card px-2 text-xs" aria-label="Sector">
              <option value="">All sectors</option>
              {sectors.map(g => <option key={g.sector} value={g.sector}>{g.sector} ({g.stocks.length})</option>)}
            </select>
          </Field>
          <Field label="Tier"><Seg value={tier} options={TIERS} label="Tier" onChange={v => set({ tier: v === "all" ? undefined : v })} render={v => (v === "all" ? "All" : v)} /></Field>
          <Field label="Min score">
            <input type="number" min={0} max={100} value={prefs.minScore} onChange={e => setPrefs({ ...prefs, minScore: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
              className="h-8 w-20 rounded-md border border-input bg-card px-2 font-mono text-xs" aria-label="Minimum score" />
          </Field>
          <label className="flex h-8 items-center gap-1.5 text-xs"><input type="checkbox" checked={prefs.onlyFirst} onChange={e => setPrefs({ ...prefs, onlyFirst: e.target.checked })} />Sector #1 only</label>
          <DataSourcePicker value={source} onChange={setSource} />
          <Button size="sm" variant="primary" className="ml-auto" onClick={startScan} disabled={!filtered.length}><Play size={13} />Scan charts ({filtered.length})</Button>
          <button type="button" onClick={() => setSettings(true)} className={cn("flex h-8 items-center gap-1 rounded-md border border-input px-2.5 text-xs hover:bg-muted", custom && "border-primary/50 font-medium text-primary")}>
            <Settings2 size={14} />Settings{custom && " (custom)"}
          </button>
        </section>

        <div>
          <div className="min-w-0 space-y-3">
            {/* Summary */}
            <section aria-label="Board summary" className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-md border border-border bg-card px-4 py-2.5 text-xs">
              <span>Stocks <b className="font-mono text-sm">{rows.length}</b></span>
              <span>Strong (≥{params.strong}) <b className="font-mono text-sm text-positive">{count("Strong")}</b></span>
              <span>Average <b className="font-mono text-sm text-watch">{count("Average")}</b></span>
              <span>Weak (&lt;{params.average}) <b className="font-mono text-sm text-failed">{count("Weak")}</b></span>
              <span className="text-muted-foreground">{mode === "sector" ? "Scored within each sector (same as Sector charts)" : `Scored against all ${rows.length} stocks`}</span>
              <span className="ml-auto flex items-center gap-2 text-muted-foreground">
                {state.phase === "loading" && <><LoaderCircle size={12} className="animate-spin" />Loading daily data · {state.done} of {state.total}</>}
                {state.phase === "scoring" && <><LoaderCircle size={12} className="animate-spin" />Scoring…</>}
                {state.phase === "error" && <span className="flex items-center gap-1 text-failed"><TriangleAlert size={12} />{state.error}</span>}
                {state.phase === "ready" && <>Showing {Math.min(shown, filtered.length)} of {filtered.length}</>}
                <Button size="sm" variant="ghost" onClick={() => void load()} disabled={busy}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
              </span>
            </section>
            {busy && <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-[width]" style={{ width: `${state.total ? (state.done / state.total) * 100 : 0}%` }} /></div>}

            {/* Table */}
            <section aria-label="Leadership board" className="overflow-hidden rounded-md border border-border bg-card">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-muted text-left text-[11px] text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">#</th><th className="px-3 py-2">Stock</th><th className="px-3 py-2">Sector · place</th><th className="px-3 py-2">Score ↓</th>
                      <th className="px-3 py-2">Breakdown</th><th className="px-3 py-2">Why</th><th className="px-3 py-2 text-right">1Y</th>
                      <th className="px-3 py-2 text-right">vs {state.index}</th><th className="px-3 py-2 text-right">52W high</th><th className="px-3 py-2 text-right">MCap</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.slice(0, shown).map(r => { const x = sc(r); return (
                      <tr key={r.symbol} onClick={() => openStock(r)} className="cursor-pointer border-t border-border hover:bg-accent/60" title={`Open ${r.symbol} in Sector charts`}>
                        <td className="px-3 py-1.5 font-mono text-sm font-bold text-muted-foreground">{x.rank}</td>
                        <td className="px-3 py-1.5"><b className="font-mono">{r.symbol}</b><div className="max-w-[160px] truncate font-sans text-[11px] text-muted-foreground">{r.name}</div></td>
                        <td className="px-3 py-1.5 font-sans"><div className="max-w-[190px] truncate">{r.sector}</div>
                          <span className={cn("mt-0.5 inline-block rounded px-1.5 font-mono text-[10px]", x.place === 1 ? "bg-amber-100 font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300" : "bg-muted text-muted-foreground")}>#{x.place} of {r.sectorSize}</span></td>
                        <td className="px-3 py-1.5"><span className={cn("inline-block rounded-md border px-1.5 font-mono text-sm font-bold", TIER_CLASS[x.tier])}>{x.score}</span><div className={cn("text-[10px] font-semibold", TIER_TEXT[x.tier])}>{x.tier}</div></td>
                        <td className="px-3 py-1.5" title={LEADERSHIP_PARTS.filter(p => x.max[p.k] > 0).map(p => `${p.label} ${Math.round(x.parts[p.k])}/${Math.round(x.max[p.k])}`).join("\n")}><ScoreBar lead={x} width={150} /></td>
                        <td className="min-w-[300px] max-w-[380px] px-3 py-1.5 font-sans text-[11px]">
                          {r.good.slice(0, 3).map(g => <span key={g} className="mr-2 inline-block text-positive">✓ {g}</span>)}
                          {r.bad.slice(0, 2).map(b => <span key={b} className="mr-2 inline-block text-failed">✗ {b}</span>)}
                        </td>
                        <td className={cn("px-3 py-1.5 text-right font-mono", (r.chg1y ?? 0) >= 0 ? "text-positive" : "text-failed")}>{pct(r.chg1y)}</td>
                        <td className={cn("px-3 py-1.5 text-right font-mono", r.rsVsIndex >= 0 ? "text-positive" : "text-failed")}>{pct(r.rsVsIndex)}</td>
                        <td className="px-3 py-1.5 text-right font-mono text-muted-foreground">{r.off52 == null ? "–" : r.off52 === 0 ? "at high" : pct(r.off52)}</td>
                        <td className="px-3 py-1.5 text-right font-mono text-muted-foreground">{capCr(r.mcap)}</td>
                      </tr>
                    ); })}
                    {state.phase === "ready" && !filtered.length && <tr><td colSpan={10} className="px-3 py-10 text-center text-muted-foreground">No stock matches these filters.</td></tr>}
                  </tbody>
                </table>
              </div>
              {filtered.length > shown && <div className="border-t border-border p-2 text-center"><Button size="sm" variant="outline" onClick={() => setShown(n => n + PAGE)}>Show {Math.min(PAGE, filtered.length - shown)} more</Button></div>}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
                {LEADERSHIP_PARTS.map(p => <span key={p.k} className="flex items-center gap-1"><i className="block size-2.5 rounded-sm" style={{ background: p.color }} />{p.label}</span>)}
                <span>Click a row to open the stock in Sector charts.</span>
                <span className="w-full text-[10px]">Ranks current leader traits (a checklist, not a forecast): a 2024–26 backtest found no reliable edge in predicting which stock outperforms its sector next.</span>
              </div>
            </section>
          </div>

        </div>
        </>}
      </main>
      <LeadershipSettings open={settings} onOpenChange={setSettings} params={params} onSave={setSavedParams} />
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex flex-col gap-1"><span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>{children}</div>;
}

function Seg<T extends string>({ value, options, label, onChange, render, title }: { value: T; options: readonly T[]; label: string; onChange: (v: T) => void; render?: (v: T) => React.ReactNode; title?: (v: T) => string }) {
  return (
    <div role="group" aria-label={label} className="flex gap-0.5 rounded-md bg-muted p-0.5">
      {options.map(o => (
        <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)} title={title?.(o)}
          className={cn("flex h-7 items-center rounded px-2.5 text-xs font-medium transition-colors", value === o ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {render ? render(o) : o}
        </button>
      ))}
    </div>
  );
}
