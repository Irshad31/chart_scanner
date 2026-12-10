import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppFooter, AppHeader, AppMain } from "@/components/AppShell";
import { Field, Note, Progress, Segmented as Seg, Toolbar, ToolbarRow } from "@/components/controls";
import { BarChart, LineChart, dateLabel, fmtNum, type LineSeries } from "@/components/market-breadth/BreadthCharts";
import { useLocalState } from "@/hooks/use-local-state";
import { breadthPlan, fetchBhavDays, loadBreadth, UNIVERSES, type BreadthResult, type Universe } from "@/lib/market-breadth/breadth.functions";
import { cn } from "@/lib/utils";

const HISTORY = ["3M", "6M", "1Y", "3Y", "5Y", "2019"] as const;
type History = (typeof HISTORY)[number];
const HISTORY_SESSIONS: Record<History, number> = { "3M": 63, "6M": 126, "1Y": 250, "3Y": 750, "5Y": 1250, "2019": Infinity };
const BENCHES = ["50", "500"] as const;
const UNIVERSE_LABEL: Record<Universe, string> = { all: "All NSE stocks", main: "Main board only", sme: "SME only" };
// 21 / 50 DMA match the EMA colours on the charts; checked for colour-blind separation.
const MA_COLOR = { d21: "#d97706", d50: "#7c3aed", d200: "#0891b2", e50: "#db2777" } as const;
const BATCH = 20;

const search = z.object({
  universe: z.enum(UNIVERSES).optional().catch(undefined),
  hist: z.enum(HISTORY).optional().catch(undefined),
  bench: z.enum(BENCHES).optional().catch(undefined),
});

export const Route = createFileRoute("/market-breadth")({
  validateSearch: search,
  head: () => ({ meta: [{ title: "Market breadth · Coil" }, { name: "description", content: "Advances, declines, % of stocks above their moving averages and new highs/lows across every NSE-listed stock." }] }),
  component: MarketBreadth,
});

const pct = (v: number | null | undefined, d = 0) => (v == null ? "–" : `${v.toFixed(d)}%`);
const signed = (v: number) => `${v > 0 ? "+" : ""}${v}`;

function Tile({ label, children, sub, className }: { label: string; children: React.ReactNode; sub: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-card px-4 py-3", className)}>
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      {children}
      <span className="text-[11px] text-muted-foreground">{sub}</span>
    </div>
  );
}
function Panel({ title, note, children, className }: { title: string; note?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn("min-w-0 rounded-lg border border-border bg-card px-3 py-3 sm:px-4", className)}>
      <h2 className="text-sm font-semibold">{title}</h2>
      {note && <p className="mb-1.5 text-[11px] text-muted-foreground">{note}</p>}
      {children}
    </section>
  );
}
function Delta({ now, ago, what }: { now: number | null | undefined; ago: number | null | undefined; what: string }) {
  if (now == null || ago == null) return null;
  const d = Math.round(now - ago);
  return <span className={d > 0 ? "text-positive" : d < 0 ? "text-failed" : ""}>{d > 0 ? "▲" : d < 0 ? "▼" : "="} {Math.abs(d)} pts {what}</span>;
}

function MarketBreadth() {
  const s = Route.useSearch();
  const navigate = useNavigate({ from: "/market-breadth" });
  const set = useCallback((patch: Partial<z.infer<typeof search>>) => void navigate({ search: prev => ({ ...prev, ...patch }), replace: true, resetScroll: false }), [navigate]);
  const runPlan = useServerFn(breadthPlan), runFetch = useServerFn(fetchBhavDays), runLoad = useServerFn(loadBreadth);
  const universe: Universe = s.universe ?? "all", hist: History = s.hist ?? "1Y", bench = s.bench ?? "500";

  // ---- data: download missing bhavcopies (progress), then compute
  const [state, setState] = useState<{ phase: "plan" | "download" | "compute" | "ready" | "error"; done: number; total: number; failed: number; error?: string }>({ phase: "plan", done: 0, total: 0, failed: 0 });
  const [data, setData] = useState<BreadthResult | null>(null);
  const gen = useRef(0);
  const params = useRef({ universe, bench }); params.current = { universe, bench };
  const compute = useCallback(async (id: number) => {
    setState(st => ({ ...st, phase: "compute" }));
    try {
      const r = await runLoad({ data: params.current });
      if (id === gen.current) { setData(r); setState(st => ({ ...st, phase: "ready" })); }
    } catch (e) {
      if (id === gen.current) setState(st => ({ ...st, phase: "error", error: e instanceof Error ? e.message : "Could not work out market breadth" }));
    }
  }, [runLoad]);
  const sync = useCallback(async () => {
    const id = ++gen.current;
    setState({ phase: "plan", done: 0, total: 0, failed: 0 });
    let missing: string[] = [];
    try { missing = (await runPlan()).missing; } catch (e) { setState(st => ({ ...st, phase: "error", error: e instanceof Error ? e.message : "Could not check the NSE files" })); return; }
    if (id !== gen.current) return;
    if (missing.length) {
      setState({ phase: "download", done: 0, total: missing.length, failed: 0 });
      for (let i = 0; i < missing.length && id === gen.current; i += BATCH) {
        const b = missing.slice(i, i + BATCH);
        try { const r = await runFetch({ data: { days: b } }); if (id === gen.current) setState(st => ({ ...st, done: st.done + b.length, failed: st.failed + r.failed })); }
        catch { if (id === gen.current) setState(st => ({ ...st, done: st.done + b.length, failed: st.failed + b.length })); }
      }
    }
    if (id === gen.current) await compute(id);
  }, [runPlan, runFetch, compute]);
  // First visit: download + compute (once, even when React runs effects twice in development).
  const started = useRef(false);
  useEffect(() => { if (!started.current) { started.current = true; void sync(); } }, [sync]);
  // Universe / benchmark change after the first load: compute only (during the first load, sync picks up the latest choice).
  const loaded = useRef(false); loaded.current = data != null;
  const changeKey = `${universe}|${bench}`, lastKey = useRef(changeKey);
  useEffect(() => {
    if (lastKey.current === changeKey) return;
    lastKey.current = changeKey;
    if (loaded.current) void compute(++gen.current);
  }, [changeKey, compute]);

  // ---- the chosen history window
  const v = useMemo(() => {
    if (!data) return null;
    const n = Math.min(HISTORY_SESSIONS[hist], data.dates.length), from = data.dates.length - n, cut = <T,>(a: T[]) => a.slice(from);
    let run = 0;
    const adLine = cut(data.adv).map((a, j) => (run += a - data.dec[from + j]!));
    const net = cut(data.newHighs).map((h, j) => h - data.newLows[from + j]!);
    // A/D ratio: advances ÷ declines each day, and over the last 10 sessions (sums, so one lopsided day doesn't dominate)
    const r2 = (a: number, d: number) => (d ? Math.round((a / d) * 100) / 100 : null);
    const adRatio = cut(data.adv).map((a, j) => r2(a, data.dec[from + j]!));
    const adRatio10 = cut(data.adv).map((_, j) => {
      const i = from + j;
      if (i < 9) return null;
      let a = 0, d = 0;
      for (let k = i - 9; k <= i; k++) { a += data.adv[k]!; d += data.dec[k]!; }
      return r2(a, d);
    });
    return { dates: cut(data.dates), adLine, adRatio, adRatio10, net, bench: cut(data.bench.closes), d21: cut(data.above.d21), d50: cut(data.above.d50), d200: cut(data.above.d200) };
  }, [data, hist]);
  const [crossI, setCrossI] = useState<number | null>(null);
  // % above the 50 EMA over the whole history (since 2019), whatever the History choice
  const [crossE, setCrossE] = useState<number | null>(null);
  const emaStats = useMemo(() => {
    if (!data) return null;
    let hi = -1, lo = -1, sum = 0, n = 0;
    data.above.e50.forEach((x, i) => {
      if (x == null) return;
      sum += x; n++;
      if (hi < 0 || x > data.above.e50[hi]!) hi = i;
      if (lo < 0 || x < data.above.e50[lo]!) lo = i;
    });
    return n ? { hi, lo, avg: sum / n } : null;
  }, [data]);
  const busy = state.phase !== "ready" && state.phase !== "error";

  const L = data ? data.dates.length - 1 : -1, at = <T,>(a: T[] | undefined, back = 0) => (a && L - back >= 0 ? a[L - back] : undefined);
  const adv = at(data?.adv) ?? 0, dec = at(data?.dec) ?? 0, unch = at(data?.unch) ?? 0;
  const ratio = (a?: number, d?: number) => (a != null && d ? (a / d).toFixed(2) : "–");
  const netToday = (at(data?.newHighs) ?? 0) - (at(data?.newLows) ?? 0);
  const net10 = data ? Math.round(Array.from({ length: Math.min(10, L + 1) }, (_, k) => data.newHighs[L - k]! - data.newLows[L - k]!).reduce((a, b) => a + b, 0) / Math.min(10, L + 1)) : 0;
  const last60 = data ? Math.max(0, data.dates.length - 60) : 0;
  // which moving-average lines are drawn (saved in this browser)
  const [maShown, setMaShown] = useLocalState("market-breadth-prefs", { mas: { d21: true, d50: true, d200: true } });

  const maSeries: LineSeries[] = v ? [
    { key: "d21", label: "Above 21 DMA", color: MA_COLOR.d21, values: v.d21 },
    { key: "d50", label: "Above 50 DMA", color: MA_COLOR.d50, values: v.d50 },
    { key: "d200", label: "Above 200 DMA", color: MA_COLOR.d200, values: v.d200 },
  ] : [];
  const isShown = (k: string) => maShown.mas[k as keyof typeof maShown.mas] ?? true;

  return (
    <div className="min-h-screen">
      <AppHeader page="/market-breadth" />

      <AppMain title="Market breadth">

        <Toolbar label="Breadth controls">
        <ToolbarRow>
          <Field label="Universe"><Seg value={universe} options={UNIVERSES} label="Universe" onChange={u => set({ universe: u === "all" ? undefined : u })}
            render={u => <>{UNIVERSE_LABEL[u]}{data && <span className="font-mono text-[10px] text-muted-foreground">({data.sizes[u].toLocaleString("en-IN")})</span>}</>} /></Field>
          <Field label="History"><Seg value={hist} options={HISTORY} label="History" render={h => (h === "2019" ? "Since 2019" : h)} onChange={h => set({ hist: h === "1Y" ? undefined : h })} /></Field>
          <Field label="Benchmark"><Seg value={bench} options={BENCHES} label="Benchmark" render={b => (b === "50" ? "Nifty 50" : "Nifty 500")} onChange={b => set({ bench: b === "500" ? undefined : b })} /></Field>
          <span className="flex w-full min-w-0 items-center justify-between gap-3 text-xs text-muted-foreground lg:ml-auto lg:w-auto">
            <Note>
            {state.phase === "plan" && <><LoaderCircle size={12} className="animate-spin" />Checking NSE files…</>}
            {state.phase === "download" && <><LoaderCircle size={12} className="animate-spin" />Downloading NSE bhavcopy · {state.done} of {state.total} days</>}
            {state.phase === "compute" && <><LoaderCircle size={12} className="animate-spin" />Working out breadth…</>}
            {state.phase === "error" && <span className="flex items-center gap-1 text-failed"><TriangleAlert size={12} />{state.error}</span>}
            {state.phase === "ready" && data && <span className="truncate">NSE bhavcopy to {data.asOf ? dateLabel(data.asOf) : "–"}{state.failed > 0 && <span className="text-watch"> · {state.failed} days failed to download</span>}</span>}
            </Note>
            <Button size="sm" variant="ghost" onClick={() => void sync()} disabled={busy} title="Download any new bhavcopy and recompute"><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
          </span>
        </ToolbarRow>
        </Toolbar>
        {state.phase === "download" && <Progress done={state.done} total={state.total} />}
        {state.phase === "download" && state.done === 0 && <p className="text-xs text-muted-foreground">First visit: daily NSE files since January 2018 (shown from 2019, plus a year for the 200-day average, 50-day EMA and 52-week window) are downloaded once and kept in <code>.cache/nse</code>. After that only new days are fetched.</p>}

        {data && v ? <>
          {/* Tiles */}
          <section aria-label="Today" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1.7fr_repeat(6,1fr)]">
            <Tile label={`Advances / declines · ${data.asOf ? dateLabel(data.asOf) : ""}`} className="sm:col-span-2 xl:col-span-1"
              sub={<>{data.traded ? Math.round((adv / data.traded) * 100) : 0}% of {data.traded.toLocaleString("en-IN")} traded stocks up · previous day A/D {ratio(at(data.adv, 1), at(data.dec, 1))}</>}>
              <span className="flex items-baseline gap-2 font-mono">
                <b className="text-xl text-positive">{adv.toLocaleString("en-IN")}</b><span className="text-muted-foreground">/</span><b className="text-xl text-failed">{dec.toLocaleString("en-IN")}</b>
                <span className="text-xs text-muted-foreground">· {unch} unch</span><b className="ml-auto text-sm" title="Advances ÷ declines">A/D {ratio(adv, dec)}</b>
              </span>
              <span className="flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden><i className="bg-positive" style={{ flex: adv }} /><i className="bg-muted-foreground/40" style={{ flex: unch }} /><i className="bg-failed" style={{ flex: dec }} /></span>
            </Tile>
            <Tile label="New 52W highs / lows" sub={<>net {signed(netToday)} · 10-day avg {signed(net10)}</>}>
              <span className="font-mono"><b className="text-xl text-positive">{at(data.newHighs)}</b> <span className="text-muted-foreground">/</span> <b className="text-xl text-failed">{at(data.newLows)}</b></span>
            </Tile>
            {(["d21", "d50", "e50", "d200"] as const).map(k => (
              <Tile key={k} label={`Above ${k.slice(1)} ${k === "e50" ? "EMA" : "DMA"}`} sub={<>{(at(data.aboveCount[k]) ?? 0).toLocaleString("en-IN")} stocks · <Delta now={at(data.above[k])} ago={at(data.above[k], k === "d200" ? 21 : 5)} what={k === "d200" ? "vs last month" : "vs last week"} /></>}>
                <span className="flex items-center gap-2"><i className="block h-0.5 w-3" style={{ background: MA_COLOR[k] }} /><b className="font-mono text-xl">{pct(at(data.above[k]))}</b></span>
              </Tile>
            ))}
            <Tile label="Big moves today (±4%)" sub="up ≥ 4% / down ≥ 4%">
              <span className="font-mono"><b className="text-xl text-positive">{at(data.up4)}</b> <span className="text-muted-foreground">/</span> <b className="text-xl text-failed">{at(data.dn4)}</b></span>
            </Tile>
          </section>

          {/* Index + A/D line */}
          <Panel title={`${data.bench.name}, the Advance–Decline line and A/D ratio`} note="A/D line = running total of (advances − declines) over the period. Rising with the index = broad rally; index rising while the A/D line falls = narrow rally (divergence). A/D ratio = advances ÷ declines: above 1 more stocks rose than fell (red zone = below 1). Scale stops at 4; the rare days above it run off the top (hover shows the value).">
            <LineChart dates={v.dates} series={[{ key: "idx", label: data.bench.name, color: "var(--foreground)", values: v.bench }]} height={170} xAxis={false} title={data.bench.name}
              format={x => fmtNum(x)} hover={crossI} onHover={setCrossI} ariaLabel={`${data.bench.name} closing level`} />
            <LineChart dates={v.dates} series={[{ key: "ad", label: "A/D line", color: "#2563eb", values: v.adLine }]} height={160} xAxis={false} title={`A/D line · ${UNIVERSE_LABEL[universe]}`}
              format={x => fmtNum(x)} hover={crossI} onHover={setCrossI} ariaLabel="Advance-decline line" />
            <LineChart dates={v.dates} height={170} yMin={0} yMax={4} title={`A/D ratio · ${UNIVERSE_LABEL[universe]}`} format={x => x.toFixed(2)} hover={crossI} onHover={setCrossI}
              series={[{ key: "adr", label: "A/D ratio (day)", color: "#94a3b8", values: v.adRatio }, { key: "adr10", label: "A/D ratio (10-day)", color: "#2563eb", values: v.adRatio10 }]}
              bands={[{ from: 0, to: 1, color: "var(--signal-failed)" }]} ariaLabel="Advance-decline ratio, daily and 10-day" />
            <div className="flex flex-wrap gap-4 pt-1 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1.5"><i className="block h-0.5 w-3.5" style={{ background: "#94a3b8" }} />A/D ratio (day) <b className="font-mono text-foreground">{v.adRatio.at(-1)?.toFixed(2) ?? "–"}</b></span>
              <span className="flex items-center gap-1.5"><i className="block h-0.5 w-3.5" style={{ background: "#2563eb" }} />A/D ratio (10-day) <b className="font-mono text-foreground">{v.adRatio10.at(-1)?.toFixed(2) ?? "–"}</b></span>
            </div>
          </Panel>

          {/* % above 50 EMA, always the whole history since 2019 */}
          <Panel title="% of stocks above their 50-day EMA · since 2019"
            note={<>Close above its 50-day exponential moving average (split/bonus adjusted), out of stocks with at least 50 sessions of data. {emaStats && <>
              Now <b className="font-mono text-foreground">{pct(data.above.e50.at(-1), 1)}</b> · high <b className="font-mono text-foreground">{pct(data.above.e50[emaStats.hi], 1)}</b> ({dateLabel(data.dates[emaStats.hi]!)})
              · low <b className="font-mono text-foreground">{pct(data.above.e50[emaStats.lo], 1)}</b> ({dateLabel(data.dates[emaStats.lo]!)}) · average <b className="font-mono text-foreground">{pct(emaStats.avg, 1)}</b>.</>}</>}>
            <LineChart dates={data.dates} series={[{ key: "idx", label: data.bench.name, color: "var(--foreground)", values: data.bench.closes }]} height={150} xAxis={false} title={data.bench.name}
              format={x => fmtNum(x)} hover={crossE} onHover={setCrossE} ariaLabel={`${data.bench.name} closing level since 2019`} />
            <LineChart dates={data.dates} series={[{ key: "e50", label: "Above 50 EMA", color: MA_COLOR.e50, values: data.above.e50 }]} height={260} yMin={0} yMax={100} format={x => `${Math.round(x)}%`}
              title={`Above 50 EMA · ${UNIVERSE_LABEL[universe]}`} hover={crossE} onHover={setCrossE}
              bands={[{ from: 80, to: 100, color: "var(--signal-failed)" }, { from: 0, to: 20, color: "var(--signal-positive)" }]} ariaLabel="Percent of stocks above their 50-day EMA since 2019" />
          </Panel>

          <div className="grid gap-3 xl:grid-cols-2">
            <Panel title="% of stocks above their moving averages" note="Simple moving averages of daily closes (adjusted for splits/bonuses). Above 80% = very broad / overbought · below 20% = washed out.">
              <div className="mb-1 flex flex-wrap gap-4 text-[11px] text-muted-foreground">
                {maSeries.map(m => (
                  <label key={m.key} className="flex cursor-pointer items-center gap-1.5 hover:text-foreground" title={`Show or hide the ${m.label.toLowerCase()} line`}>
                    <input type="checkbox" checked={isShown(m.key)} onChange={e => setMaShown({ ...maShown, mas: { ...maShown.mas, [m.key]: e.target.checked } })} className="size-3 cursor-pointer" style={{ accentColor: m.color }} />
                    <i className="block h-0.5 w-3.5" style={{ background: m.color, opacity: isShown(m.key) ? 1 : 0.35 }} />
                    <span className={isShown(m.key) ? "" : "line-through opacity-60"}>{m.label}</span> <b className={cn("font-mono text-foreground", !isShown(m.key) && "opacity-60")}>{pct(m.values.at(-1))}</b>
                  </label>
                ))}
              </div>
              <LineChart dates={v.dates} series={maSeries.filter(m => isShown(m.key))} height={250} yMin={0} yMax={100} format={x => `${Math.round(x)}%`}
                bands={[{ from: 80, to: 100, color: "var(--signal-failed)" }, { from: 0, to: 20, color: "var(--signal-positive)" }]} ariaLabel="Percent of stocks above their 21, 50 and 200 day moving averages" />
            </Panel>
            <Panel title="Net new 52-week highs" note="New 52W highs − new lows each day (green = more highs). A stock needs about six months of history before its highs and lows count.">
              <BarChart dates={v.dates} values={v.net} height={268} ariaLabel="Net new 52-week highs per day"
                tip={i => { const j = data.dates.length - v.dates.length + i; return [{ label: "New highs", value: String(data.newHighs[j]) }, { label: "New lows", value: String(data.newLows[j]) }, { label: "Net", value: signed(v.net[i]!) }]; }} />
            </Panel>
          </div>

          <div className="grid gap-3 xl:grid-cols-2">
            <Panel title="Daily advances − declines" note="Last 60 sessions · each bar = advances minus declines that day">
              <BarChart dates={data.dates.slice(last60)} values={data.adv.slice(last60).map((a, i) => a - data.dec[last60 + i]!)} height={240} ariaLabel="Advances minus declines, last 60 sessions"
                tip={i => { const j = last60 + i; return [{ label: "Advances", value: String(data.adv[j]) }, { label: "Declines", value: String(data.dec[j]) }, { label: "Unchanged", value: String(data.unch[j]) }, { label: "A/D ratio", value: ratio(data.adv[j], data.dec[j]) }]; }} />
            </Panel>
            <section aria-label="Breadth by segment" className="min-w-0 overflow-hidden rounded-lg border border-border bg-card">
              <div className="px-3 pb-2 pt-3 sm:px-4">
                <h2 className="text-sm font-semibold">Breadth by segment · {data.asOf ? dateLabel(data.asOf) : ""}</h2>
                <p className="text-[11px] text-muted-foreground">Segments from the current NSE index members (Nifty 100 / Midcap 150 / Smallcap 250 / Microcap 250)</p>
              </div>
              {universe === "sme" ? <p className="px-3 py-8 text-center text-xs text-muted-foreground">SME stocks are not in the Nifty indices. Choose All NSE stocks or Main board to see segments.</p> : (
                <div className="thin-scrollbar overflow-x-auto">
                <table className="w-full min-w-[600px] text-xs">
                  <thead className="bg-muted text-left text-[11px] text-muted-foreground">
                    <tr><th className="px-3 py-1.5 font-medium">Segment</th><th className="px-3 py-1.5 text-right font-medium">Traded</th><th className="px-3 py-1.5 font-medium">Adv / Dec</th><th className="px-3 py-1.5 text-right font-medium">&gt; 50 DMA</th><th className="px-3 py-1.5 text-right font-medium">&gt; 50 EMA</th><th className="px-3 py-1.5 text-right font-medium">&gt; 200 DMA</th><th className="px-3 py-1.5 text-right font-medium">New H / L</th></tr>
                  </thead>
                  <tbody>
                    {data.segments.map(r => (
                      <tr key={r.key} className="border-t border-border">
                        <td className="px-3 py-2">{r.label}</td>
                        <td className="px-3 py-2 text-right font-mono">{r.stocks.toLocaleString("en-IN")}</td>
                        <td className="px-3 py-2"><span className="flex items-center gap-2"><span className="w-24 font-mono"><b className="text-positive">{r.adv.toLocaleString("en-IN")}</b> / <b className="text-failed">{r.dec.toLocaleString("en-IN")}</b></span>
                          <span className="flex h-1.5 min-w-[60px] flex-1 gap-0.5 overflow-hidden rounded-full" aria-hidden><i className="bg-positive" style={{ flex: r.adv }} /><i className="bg-failed" style={{ flex: r.dec }} /></span></span></td>
                        <td className="px-3 py-2 text-right font-mono">{pct(r.p50)}</td>
                        <td className="px-3 py-2 text-right font-mono">{pct(r.p50e)}</td>
                        <td className="px-3 py-2 text-right font-mono">{pct(r.p200)}</td>
                        <td className="px-3 py-2 text-right font-mono"><span className="text-positive">{r.newHighs}</span> / <span className="text-failed">{r.newLows}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              )}
            </section>
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Stock list: NSE EQUITY_L + SME list. {UNIVERSE_LABEL[universe]}: {data.sizes[universe].toLocaleString("en-IN")} listed, {data.traded.toLocaleString("en-IN")} traded on the last day. {data.sessions} sessions of NSE bhavcopy on disk.
            Advances/declines use NSE's close vs previous close; ETFs, bonds and other non-equity series are left out.
          </p>
        </> : state.phase !== "error" && (
          <div className="empty-state min-h-[40vh]"><LoaderCircle size={22} className="animate-spin" /><p>{state.phase === "download" ? `Downloading NSE bhavcopy · ${state.done} of ${state.total} days` : "Loading…"}</p></div>
        )}
      </AppMain>
      <AppFooter>Data: NSE daily bhavcopy (nsearchives.nseindia.com), NSE equity lists, Nifty index members (niftyindices.com); index line from Yahoo Finance. Not financial advice.</AppFooter>
    </div>
  );
}
