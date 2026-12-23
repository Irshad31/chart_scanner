import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ChevronLeft, ChevronRight, LoaderCircle, RefreshCw, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppHeader, AppMain } from "@/components/AppShell";
import { Field, Note, SearchBox, Segmented as Seg, Toolbar, ToolbarRow } from "@/components/controls";
import { SpikeChart } from "@/components/volume-spikes/SpikeChart";
import { VOL_TIMEFRAMES, VOL_TF_LABEL, WINDOW, spikeTime, type VolTf } from "@/lib/volume-spikes/detect";
import { loadSpikeChart, scanSpikes, type SpikeChart as SpikeChartData, type SpikeRow, type SpikeScan } from "@/lib/volume-spikes/spikes.functions";
import { cn } from "@/lib/utils";

const DEFAULT_X = 3, DEFAULT_N = 1;
// Table order: biggest spike first (default), or by candle time; the "-asc" twin reverses it.
const SORTS = ["ratio", "ratio-asc", "time", "time-asc"] as const;
type SortKey = (typeof SORTS)[number];
const QUICK_X = [2, 3, 5] as const;
const search = z.object({
  tf: z.enum(VOL_TIMEFRAMES).optional().catch(undefined),
  x: z.number().min(1.5).max(20).optional().catch(undefined),
  n: z.number().int().min(1).max(20).optional().catch(undefined),
  stock: z.string().max(60).optional().catch(undefined),
  sort: z.enum(SORTS).optional().catch(undefined),
});
type Search = z.infer<typeof search>;

export const Route = createFileRoute("/volume-spikes")({
  validateSearch: search,
  head: () => ({ meta: [{ title: "Volume spikes · Coil" }, { name: "description", content: `Stocks whose latest finished candle traded a multiple of the ${WINDOW}-candle average volume, on 15m, 30m, 1h and daily.` }] }),
  component: VolumeSpikes,
});

const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const vol = (n: number) => new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const capCr = (v: number | null) => (v == null ? "–" : v >= 1e5 ? `₹${(v / 1e5).toFixed(1)}L Cr` : `₹${Math.round(v).toLocaleString("en-IN")} Cr`);

/** A number box that commits on Enter or blur; bad input snaps back. */
function NumBox({ value, min, max, int, suffix, label, onCommit }: { value: number; min: number; max: number; int?: boolean; suffix: string; label: string; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (t: string) => { const v = Number(t); if (Number.isFinite(v) && v >= min && v <= max && (!int || Number.isInteger(v))) onCommit(v); else setText(String(value)); };
  return (
    <label className="flex h-8 w-[72px] shrink-0 items-center gap-1 rounded-md border border-input bg-card px-2 text-xs focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-ring/30">
      <input value={text} inputMode="decimal" aria-label={label} onChange={e => setText(e.target.value)} onBlur={e => commit(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") commit((e.target as HTMLInputElement).value); }} className="w-full min-w-0 bg-transparent font-mono font-semibold outline-none" />{suffix}
    </label>
  );
}

function VolumeSpikes() {
  const s = Route.useSearch(), navigate = useNavigate({ from: "/volume-spikes" });
  const set = useCallback((patch: Partial<Search>) => void navigate({ search: (prev: Search) => ({ ...prev, ...patch }), replace: true }), [navigate]);
  const sort: SortKey = s.sort ?? "ratio";
  const tf: VolTf = s.tf ?? "15m", multiple = s.x ?? DEFAULT_X, lastN = s.n ?? DEFAULT_N, daily = tf === "1d";
  const runScan = useServerFn(scanSpikes), runChart = useServerFn(loadSpikeChart);

  const [result, setResult] = useState<SpikeScan | null>(null);
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: true });
  const gen = useRef(0);
  const load = useCallback(async (refresh = false) => {
    const id = ++gen.current;
    setState({ busy: true });
    try {
      const r = await runScan({ data: { timeframe: tf, multiple, lastN, refresh } });
      if (id === gen.current) { setResult(r); setState({ busy: false }); }
    } catch (e) {
      if (id === gen.current) setState({ busy: false, error: e instanceof Error ? e.message : "Could not scan the stocks" });
    }
  }, [runScan, tf, multiple, lastN]);
  useEffect(() => { void load(); }, [load]);

  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const ql = q.trim().toUpperCase(), all = result?.timeframe === tf ? result.rows : [];
    const list = all.filter(r => !ql || r.symbol.includes(ql) || r.name.toUpperCase().includes(ql));
    const by = (a: SpikeRow, b: SpikeRow) =>
      sort === "ratio" ? b.ratio - a.ratio : sort === "ratio-asc" ? a.ratio - b.ratio
      : sort === "time" ? b.date.localeCompare(a.date) || b.ratio - a.ratio : a.date.localeCompare(b.date) || b.ratio - a.ratio;
    return [...list].sort(by);
  }, [result, tf, q, sort]);
  // Click a header: its default direction first, then the reverse.
  const sortBy = (k: "ratio" | "time") => set({ sort: sort === k ? `${k}-asc` : k === "ratio" ? undefined : k });
  const arrow = (k: "ratio" | "time") => (sort === k ? " ↓" : sort === `${k}-asc` ? " ↑" : "");
  const sortTh = (k: "ratio" | "time", label: string, title: string, right = false) => (
    <th className={cn("px-2 py-2", right && "text-right")} title={title} aria-sort={sort === k ? "descending" : sort === `${k}-asc` ? "ascending" : "none"}>
      <button type="button" onClick={() => sortBy(k)} className={cn("hover:text-foreground", sort.startsWith(k) && "font-semibold text-foreground")}>{label}{arrow(k)}</button>
    </th>
  );

  // Chart for the picked stock, marking its spike candle.
  const pickedAt = rows.findIndex(r => r.symbol === s.stock), picked = rows[pickedAt] ?? null;
  // Prev / Next walk the table in its order; ← / → do the same while a chart is open.
  const step = useCallback((d: -1 | 1) => { const r = rows[pickedAt + d]; if (r) set({ stock: r.symbol }); }, [rows, pickedAt, set]);
  useEffect(() => {
    if (!picked) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.altKey || e.ctrlKey || e.metaKey || t?.closest("input, textarea, select")) return;
      if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
      if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picked, step]);
  const [chart, setChart] = useState<SpikeChartData | null>(null);
  const [chartErr, setChartErr] = useState<string | null>(null);
  useEffect(() => {
    if (!picked) { setChart(null); return; }
    let live = true;
    setChartErr(null);
    runChart({ data: { symbol: picked.symbol, timeframe: tf, date: picked.date } })
      .then(c => { if (live) setChart(c); })
      .catch(e => { if (live) setChartErr(e instanceof Error ? e.message : "Could not load the chart"); });
    return () => { live = false; };
  }, [picked?.symbol, picked?.date, tf, runChart]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="min-h-screen">
      <AppHeader page="/volume-spikes" />
      <AppMain title="Volume spikes">
        <Toolbar label="Filters">
          <ToolbarRow>
            <Field label="Timeframe"><Seg value={tf} options={VOL_TIMEFRAMES} label="Timeframe" render={v => VOL_TF_LABEL[v]} onChange={v => set({ tf: v === "15m" ? undefined : v, stock: undefined })} /></Field>
            <Field label={`Volume ≥ × ${WINDOW}-candle average`}>
              <span className="flex items-center gap-2">
                <NumBox value={multiple} min={1.5} max={20} suffix="×" label="Volume multiple" onCommit={v => set({ x: v === DEFAULT_X ? undefined : v })} />
                <Seg value={(QUICK_X as readonly number[]).includes(multiple) ? multiple : null} options={QUICK_X} label="Quick multiple" render={v => `${v}×`} onChange={v => set({ x: v === DEFAULT_X ? undefined : v })} />
              </span>
            </Field>
            <Field label="In the last … finished candles"><NumBox value={lastN} min={1} max={20} int suffix="" label="Last finished candles" onCommit={v => set({ n: v === DEFAULT_N ? undefined : v })} /></Field>
            <Field label="Search"><SearchBox value={q} onChange={setQ} placeholder="Symbol or company" label="Search stocks" className="sm:w-48" /></Field>
            <div className="flex items-center gap-2 sm:ml-auto">
              <Button size="sm" variant="ghost" onClick={() => void load(true)} disabled={state.busy}><RefreshCw size={13} className={state.busy ? "animate-spin" : ""} />Refresh</Button>
            </div>
          </ToolbarRow>
        </Toolbar>

        <div className="flex flex-wrap items-center gap-3 px-1">
          {state.busy && <Note><LoaderCircle size={12} className="animate-spin" />Downloading {VOL_TF_LABEL[tf]} candles for every stock…</Note>}
          {state.error && <Note className="text-failed"><TriangleAlert size={12} />{state.error}</Note>}
          {!state.busy && !state.error && result && (
            <Note className="whitespace-normal">
              <b className="font-mono text-foreground">{rows.length}</b> spike{rows.length === 1 ? "" : "s"} of {result.scanned.toLocaleString("en-IN")} stocks
              {result.scanned < result.requested && ` (${result.requested - result.scanned} without data)`}
              {result.asOf && (result.asOfLive ? ` · latest candle ${spikeTime(result.asOf, daily)} (today, live: volume so far)` : ` · last finished candle ${spikeTime(result.asOf, daily)}`)}
              {!daily && " · candles with no volume (Yahoo often sends the 9:15 one empty) are never checked"}
            </Note>
          )}
        </div>

        {picked && (
          <section aria-label={`${picked.symbol} chart`} className="rounded-lg border border-border bg-card p-3">
            <div className="mb-2 flex items-center gap-3">
              <b className="font-mono">{picked.symbol}</b>
              <span className="truncate text-xs text-muted-foreground">{picked.name}</span>
              <span className="font-mono text-xs">{picked.ratio.toFixed(1)}× avg at {spikeTime(picked.date, daily)}</span>
              <span className="ml-auto flex items-center gap-1">
                <Button size="sm" variant="ghost" onClick={() => step(-1)} disabled={pickedAt <= 0} title="Previous stock (←)"><ChevronLeft size={13} />Prev</Button>
                <span className="font-mono text-xs text-muted-foreground">{pickedAt + 1} / {rows.length}</span>
                <Button size="sm" variant="ghost" onClick={() => step(1)} disabled={pickedAt >= rows.length - 1} title="Next stock (→)">Next<ChevronRight size={13} /></Button>
                <Button size="sm" variant="ghost" onClick={() => set({ stock: undefined })} aria-label="Close chart"><X size={13} /></Button>
              </span>
            </div>
            {chartErr ? <Note className="text-failed"><TriangleAlert size={12} />{chartErr}</Note>
              : chart && chart.symbol === picked.symbol && chart.timeframe === tf ? <SpikeChart data={chart} />
              : <Note><LoaderCircle size={12} className="animate-spin" />Loading chart…</Note>}
          </section>
        )}

        <section aria-label="Volume spikes" className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="thin-scrollbar overflow-x-auto">
            <table className="w-full min-w-[900px] text-xs">
              <thead className="bg-muted text-left text-[11px] text-muted-foreground [&_th]:whitespace-nowrap">
                <tr>
                  <th className="px-2 py-2">#</th><th className="px-2 py-2">Stock</th><th className="px-2 py-2">Sector</th>
                  {sortTh("ratio", "Volume × avg", `Candle volume ÷ average of the ${WINDOW} candles before it. Click to sort`, true)}
                  {!daily && <th className="px-2 py-2 text-right" title="Candle volume ÷ average at the same time of day on the last 10 sessions">× same time</th>}
                  <th className="px-2 py-2 text-right">Volume</th><th className="px-2 py-2 text-right">Candle</th><th className="px-2 py-2 text-right">Price</th>
                  <th className="px-2 py-2 text-right">MCap</th><th className="px-2 py-2 text-right" title="Price / earnings (Screener); – for a loss-maker">P/E</th>{sortTh("time", "Candle time", "When the spike candle started. Click to sort: newest first, then oldest first")}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.symbol} onClick={() => set({ stock: r.symbol })} title={`Open ${r.symbol} chart`}
                    className={cn("cursor-pointer border-t border-border hover:bg-accent/60", r.symbol === s.stock && "bg-accent/60")}>
                    <td className="px-2 py-1.5 font-mono font-bold text-muted-foreground">{i + 1}</td>
                    <td className="px-2 py-1.5"><b className="font-mono">{r.symbol}</b><div className="max-w-[170px] truncate text-[11px] text-muted-foreground">{r.name}</div></td>
                    <td className="px-2 py-1.5"><div className="max-w-[150px] truncate" title={r.sector}>{r.sector}</div></td>
                    <td className="px-2 py-1.5 text-right font-mono text-sm font-bold">{r.ratio.toFixed(1)}×</td>
                    {!daily && <td className={cn("px-2 py-1.5 text-right font-mono", r.slotRatio != null && r.slotRatio < multiple && "text-muted-foreground")}>{r.slotRatio == null ? "–" : `${r.slotRatio.toFixed(1)}×`}</td>}
                    <td className="px-2 py-1.5 text-right font-mono text-muted-foreground" title={`Average ${vol(r.avg)}`}>{vol(r.volume)}</td>
                    <td className="px-2 py-1.5 text-right"><span className={cn("rounded px-1.5 py-0.5 font-mono", r.up ? "bg-positive/10 text-positive" : "bg-failed/10 text-failed")}>{pct(r.changePct)}</span></td>
                    <td className="px-2 py-1.5 text-right font-mono">{money(r.close)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-muted-foreground">{capCr(r.marketCapCr)}</td>
                    <td className="px-2 py-1.5 text-right font-mono text-muted-foreground">{r.pe == null ? "–" : r.pe.toFixed(1)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 font-mono text-muted-foreground">{spikeTime(r.date, daily)}{r.live && <span className="ml-1.5 rounded bg-watch/15 px-1 font-sans text-[10px] font-semibold text-watch" title="Today's candle, still forming: volume so far, which can only grow">live</span>}</td>
                  </tr>
                ))}
                {!rows.length && !state.busy && !state.error && (
                  <tr><td colSpan={11} className="px-2 py-6 text-center text-muted-foreground">No stock traded {multiple}× its {WINDOW}-candle average in the last {lastN === 1 ? "finished candle" : `${lastN} finished candles`}.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </AppMain>
    </div>
  );
}
