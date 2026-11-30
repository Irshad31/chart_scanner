import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ChevronLeft, ChevronRight, Grid2x2, LoaderCircle, Maximize2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CandleChart, ChartKey, EmaVisibilityContext, type EmaVisibility, type RsLine } from "@/components/sector-charts/CandleChart";
import { InfoLine } from "@/components/sector-charts/InfoLine";
import { useLocalState } from "@/hooks/use-local-state";
import type { StockInfo } from "@/lib/stock-types";
import { money } from "@/lib/display";
import { loadStockChart } from "@/lib/sector-charts/sector.functions";
import { RS_SPANS, type RsSpan } from "@/lib/sector-charts/leadership";
import { buildRsLine } from "@/lib/sector-charts/rs-line";
import { PERIOD_LABEL, TIMEFRAMES, TIMEFRAME_LABEL, isIntraday, periodsFor, type DataSource, type Period, type StockChart, type Timeframe } from "@/lib/sector-charts/types";
import { cn } from "@/lib/utils";

// Chart scanner shared by list pages (Near 52W high, Leadership board): steps through a list
// of stocks in Focus view (one big chart + details) or Grid view (12 per page).

const GRID_PAGE = 12, CHART_CONCURRENCY = 4;
const BENCH = "^CRSLDX"; // Nifty 500: the RS line
const pct = (v: number | null | undefined, d = 2) => (v == null ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null ? "text-muted-foreground" : v >= 0 ? "text-positive" : "text-failed");
const RS_LABEL: Record<RsSpan, string> = { w1: "1W", m1: "1M", m3: "3M" };
const BADGE = { good: "bg-positive/10 text-positive", watch: "bg-watch/15 text-watch", bad: "bg-failed/10 text-failed", neutral: "bg-muted text-muted-foreground" } as const;

export type ScanItem = {
  symbol: string; name: string; sector: string;
  price?: number | null; d1?: number | null; chg1y?: number | null; // price/1D fall back to the chart's quote
  rsBy?: Record<RsSpan, number | null>; // 1W/1M/3M RS chips
  rsHighs?: string[]; // blue RS-line dots (daily charts)
  highLine?: number | null; // green dashed "52W high" line
  badge?: { text: string; tone: keyof typeof BADGE }; // pill next to the price (Focus) / under it (Grid)
  stripTag?: { text: string; good?: boolean }; // right side of each card in the Focus strip
  info?: StockInfo | undefined; // Screener fundamentals: MCap, Sales, PAT, result date
  details: Array<[string, string]>; // Focus side panel rows
};
export type ScanState = { layout: "focus" | "grid"; stock: string | undefined; tf: Timeframe; period: Period; page: number };
/** URL patch: undefined puts a setting back to its default. */
export type ScanPatch = Partial<{ view: "list" | undefined; layout: "focus" | "grid" | undefined; stock: string | undefined; tf: Timeframe | undefined; period: Period | undefined; page: number | undefined }>;

type Entry = { state: "loading" | "ready" | "error"; data?: StockChart; error?: string };

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex flex-col gap-1"><span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>{children}</div>;
}
function Seg<T extends string>({ value, options, label, onChange, render }: { value: T; options: readonly T[]; label: string; onChange: (v: T) => void; render?: (v: T) => React.ReactNode }) {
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
function RsChips({ rs, idx }: { rs: Record<RsSpan, number | null>; idx: string }) {
  return (
    <span className="flex gap-1 font-mono text-[10px]">
      {(Object.keys(RS_SPANS) as RsSpan[]).map(k => {
        const v = rs[k];
        return <span key={k} title={`RS vs ${idx} over the last ${RS_SPANS[k]} trading days`} className={cn("whitespace-nowrap rounded px-1", v == null ? "bg-muted text-muted-foreground" : v >= 0 ? "bg-positive/10 text-positive" : "bg-failed/10 text-failed")}>{RS_LABEL[k]} {pct(v, 1)}</span>;
      })}
    </span>
  );
}
function Kv({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-3 border-b border-border/60 py-1.5 text-xs"><span className="shrink-0 text-muted-foreground">{k}</span><b className="truncate text-right font-mono font-medium" title={v}>{v}</b></div>;
}

export function ChartScanner({ items, scope, sortNote, detailsTitle, benchName, source, state, onChange, busy, showHighKey = false }: {
  items: ScanItem[]; scope: string; sortNote: string; detailsTitle: string; benchName: string; source: DataSource;
  state: ScanState; onChange: (p: ScanPatch) => void; busy: boolean; showHighKey?: boolean;
}) {
  const runChart = useServerFn(loadStockChart);
  const { layout, tf, period } = state;
  const [chartPrefs, setChartPrefs] = useLocalState("sector-charts-prefs", { emaLines: { e10: false, e21: true, e50: true } as EmaVisibility, rsLine: true });
  const emas: EmaVisibility = useMemo(() => ({ e10: chartPrefs.emaLines?.e10 ?? false, e21: chartPrefs.emaLines?.e21 ?? true, e50: chartPrefs.emaLines?.e50 ?? true }), [chartPrefs.emaLines]);
  const rsOn = chartPrefs.rsLine ?? true;

  // ---- charts: loaded on demand, 4 at a time; a newer request list replaces waiting ones
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const entriesRef = useRef(entries); entriesRef.current = entries;
  const keyOf = useCallback((sym: string) => `${source}|${sym}|${tf}|${period}`, [source, tf, period]);
  const inflight = useRef(new Set<string>()), queue = useRef<string[]>([]);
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
  const want = useCallback((syms: string[]) => {
    queue.current = syms.filter(x => { const e = entriesRef.current[keyOf(x)]; return !e || e.state === "error"; });
    pump();
  }, [keyOf, pump]);
  const rsFor = (r: ScanItem): RsLine | null => (rsOn ? buildRsLine(entries[keyOf(r.symbol)]?.data?.bars, entries[keyOf(BENCH)]?.data?.bars, r.rsHighs, !isIntraday(tf), benchName) : null);

  const idx = Math.max(0, items.findIndex(r => r.symbol === state.stock)), cur = items[idx];
  const gridPage = Math.min(state.page, Math.max(0, Math.ceil(items.length / GRID_PAGE) - 1));
  const gridRows = items.slice(gridPage * GRID_PAGE, (gridPage + 1) * GRID_PAGE);
  const stripFrom = Math.max(0, Math.min(idx - 3, items.length - 10)), strip = items.slice(stripFrom, stripFrom + 10);
  const wantKey = layout === "focus" ? `${keyOf("")}|${cur?.symbol}|${strip.map(r => r.symbol).join(",")}` : `${keyOf("")}|${gridRows.map(r => r.symbol).join(",")}`;
  useEffect(() => {
    if (layout === "focus" && cur) want([BENCH, cur.symbol, ...items.slice(idx + 1, idx + 3).map(r => r.symbol), ...strip.map(r => r.symbol)]);
    else want([BENCH, ...gridRows.map(r => r.symbol)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantKey]);
  const step = (d: 1 | -1) => { const r = items[(idx + d + items.length) % items.length]; if (r) onChange({ stock: r.symbol }); };

  // ---- keyboard: ← → stock, g / f layout, Esc back to the list
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = e => {
    const t = e.target as HTMLElement | null;
    if ((t && (t.closest("input, textarea, select") || t.isContentEditable)) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowRight" && layout === "focus") step(1);
    else if (e.key === "ArrowLeft" && layout === "focus") step(-1);
    else if (e.key === "Escape") onChange({ view: undefined });
    else if (e.key === "g") onChange({ layout: "grid" });
    else if (e.key === "f") onChange({ layout: undefined });
    else return;
    e.preventDefault();
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keyRef.current(e); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, []);

  const quote = (r: ScanItem) => entries[keyOf(r.symbol)]?.data?.quote;
  const priceOf = (r: ScanItem) => r.price ?? quote(r)?.price ?? null, d1Of = (r: ScanItem) => r.d1 ?? quote(r)?.changePct ?? null;

  return (
    <EmaVisibilityContext.Provider value={emas}>
      <section aria-label="Scan controls" className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-md border border-border bg-card p-3">
        <Button size="sm" variant="outline" onClick={() => onChange({ view: undefined })}><ChevronLeft size={14} />Back to list</Button>
        <span className="text-xs"><b>Scanning: {scope}</b> <span className="text-muted-foreground">· {sortNote}</span></span>
        <Field label="Layout"><Seg value={layout} options={["focus", "grid"] as const} label="Layout" onChange={v => onChange({ layout: v === "focus" ? undefined : v })} render={v => v === "focus" ? <><Maximize2 size={13} />Focus</> : <><Grid2x2 size={13} />Grid</>} /></Field>
        <Field label="Timeframe"><Seg value={tf} options={TIMEFRAMES} label="Timeframe" render={v => TIMEFRAME_LABEL[v]} onChange={v => onChange({ tf: v === "1d" ? undefined : v, period: undefined })} /></Field>
        <Field label="Period"><Seg value={period} options={periodsFor(tf)} label="Period" render={v => PERIOD_LABEL[v]} onChange={v => onChange({ period: v })} /></Field>
        {layout === "focus" ? (
          <span className="ml-auto flex items-center gap-2">
            <Button variant="outline" onClick={() => step(-1)}><ChevronLeft size={16} />Prev stock</Button>
            <span className="text-xs text-muted-foreground">Stock {items.length ? idx + 1 : 0} of {items.length}</span>
            <Button variant="primary" onClick={() => step(1)}>Next stock<ChevronRight size={16} /></Button>
          </span>
        ) : (
          <span className="ml-auto flex items-center gap-2">
            <Button variant="outline" disabled={gridPage === 0} onClick={() => onChange({ page: gridPage - 1 || undefined })}><ChevronLeft size={16} />Prev</Button>
            <span className="text-xs text-muted-foreground">{items.length ? gridPage * GRID_PAGE + 1 : 0}–{Math.min(items.length, (gridPage + 1) * GRID_PAGE)} of {items.length}</span>
            <Button variant="primary" disabled={(gridPage + 1) * GRID_PAGE >= items.length} onClick={() => { onChange({ page: gridPage + 1 }); window.scrollTo({ top: 0 }); }}>Next<ChevronRight size={16} /></Button>
          </span>
        )}
      </section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ChartKey intraday={isIntraday(tf)} emas={emas} onToggleEma={(k, on) => setChartPrefs({ ...chartPrefs, emaLines: { ...emas, [k]: on } })}
          rsLine={{ on: rsOn, bench: benchName, onToggle: on => setChartPrefs({ ...chartPrefs, rsLine: on }) }} />
        <span className="flex items-center gap-3 text-[11px] text-muted-foreground">
          {showHighKey && <span className="flex items-center gap-1"><i className="block w-3.5 border-t-2 border-dashed border-positive" />52W high</span>}
          Keys: ← → stock · g f layout · Esc list
        </span>
      </div>

      {!items.length ? (
        <div className="empty-state min-h-[40vh]"><TriangleAlert size={22} /><p>{busy ? "Loading…" : "No stock to scan with these filters."}</p></div>
      ) : layout === "focus" && cur ? (
        <>
          <div className="flex flex-col gap-3 xl:flex-row">
            <section className="min-w-0 flex-1 rounded-md border border-border bg-card p-4">
              <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                <div>
                  <b className="block font-mono text-xl">{cur.symbol}</b>
                  <span className="text-xs text-muted-foreground">{cur.name} · {cur.sector} · NSE</span>
                  <InfoLine info={cur.info} className="mt-0.5" />
                  {cur.rsBy && <div className="mt-1 flex items-center gap-1 font-mono text-[10px] text-muted-foreground">RS vs {benchName === "Nifty 500" ? "N500" : benchName} <RsChips rs={cur.rsBy} idx={benchName} /></div>}
                </div>
                <b className="font-mono text-2xl">{priceOf(cur) == null ? "–" : money(quote(cur)?.price ?? priceOf(cur)!)}</b>
                <span className={cn("font-mono text-sm font-semibold", tone(d1Of(cur)))}>1D {pct(d1Of(cur))}</span>
                {cur.chg1y !== undefined && <span className={cn("font-mono text-sm", tone(cur.chg1y))}>1Y {pct(cur.chg1y)}</span>}
                {cur.badge && <span className={cn("rounded px-2 py-0.5 font-mono text-xs font-bold", BADGE[cur.badge.tone])}>{cur.badge.text}</span>}
              </div>
              <ChartBox entry={entries[keyOf(cur.symbol)]} tf={tf} period={period} height={480} high={cur.highLine ?? null} label={cur.symbol} rs={rsFor(cur)} onRetry={() => want([cur.symbol])} />
            </section>
            <aside className="flex w-full shrink-0 flex-col rounded-md border border-border bg-card p-4 xl:w-72">
              <h2 className="mb-2 text-sm font-semibold">{detailsTitle}</h2>
              {cur.details.map(([k, v]) => <Kv key={k} k={k} v={v} />)}
              <Link to="/sector-charts" search={{ sector: cur.sector, stock: cur.symbol, layout: "focus" }} className="mt-3 text-xs text-primary hover:underline">Open in Sector charts ›</Link>
              <p className="mt-auto pt-3 text-[11px] text-muted-foreground">← → stock · Esc back to list</p>
            </aside>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1" role="list" aria-label="Stocks in this scan">
            {strip.map(r => {
              const on = r.symbol === cur.symbol, e = entries[keyOf(r.symbol)];
              return (
                <button key={r.symbol} type="button" role="listitem" onClick={() => onChange({ stock: r.symbol })}
                  className={cn("flex w-40 shrink-0 flex-col gap-1 rounded-md border bg-card p-2 text-left", on ? "border-2 border-primary" : "border-border hover:border-primary/50")}>
                  <span className="flex justify-between gap-1 font-mono text-[11px] font-semibold"><span className="truncate">{r.symbol}</span>{r.stripTag && <span className={r.stripTag.good ? "text-positive" : "text-muted-foreground"}>{r.stripTag.text}</span>}</span>
                  {e?.data ? <CandleChart bars={e.data.bars} timeframe={tf} period={period} height={48} highLine={r.highLine ?? null} label={r.symbol} /> : <div className="h-12 rounded bg-muted/60" />}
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
                <button type="button" onClick={() => onChange({ layout: undefined, stock: r.symbol })} className="min-w-0 text-left hover:text-primary" title="Open in Focus view">
                  <b className="block font-mono text-[13px]">{r.symbol}</b>
                  <span className="block truncate text-[11px] text-muted-foreground">{r.name} · {r.sector}</span>
                  <InfoLine info={r.info} />
                </button>
                <span className="flex shrink-0 flex-col items-end gap-0.5">
                  <span className="flex items-baseline gap-2"><b className="font-mono text-[13px]">{priceOf(r) == null ? "–" : money(priceOf(r)!)}</b><span className={cn("font-mono text-[12px] font-semibold", tone(d1Of(r)))}>1D {pct(d1Of(r))}</span></span>
                  {r.badge && <span className={cn("rounded px-1.5 py-0.5 font-mono text-[10px] font-bold", BADGE[r.badge.tone])}>{r.badge.text}</span>}
                </span>
              </div>
              {r.rsBy && <RsChips rs={r.rsBy} idx={benchName} />}
              <ChartBox entry={entries[keyOf(r.symbol)]} tf={tf} period={period} height={220} high={r.highLine ?? null} label={r.symbol} rs={rsFor(r)} onRetry={() => want([r.symbol])} />
            </article>
          ))}
        </div>
      )}
    </EmaVisibilityContext.Provider>
  );
}

function ChartBox({ entry, tf, period, height, high, label, onRetry, rs }: { entry: Entry | undefined; tf: Timeframe; period: Period; height: number; high: number | null; label: string; onRetry: () => void; rs: RsLine | null }) {
  if (entry?.data) return <CandleChart bars={entry.data.bars} timeframe={tf} period={period} height={height} baseLine={entry.data.baseClose} highLine={high} axes rs={rs} label={`${label} ${TIMEFRAME_LABEL[tf]} chart`} />;
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded bg-muted/60 text-xs text-muted-foreground" style={{ height }}>
      {entry?.state === "error" ? <><span className="flex items-center gap-1 px-3 text-center text-failed"><TriangleAlert size={13} />{entry.error}</span><Button size="sm" variant="ghost" onClick={onRetry}>Try again</Button></>
        : <span className="flex items-center gap-1"><LoaderCircle size={13} className="animate-spin" />Loading…</span>}
    </div>
  );
}
