import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ChevronLeft, ChevronRight, Layers, LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppFooter, AppHeader, AppMain } from "@/components/AppShell";
import { Field, MultiSegmented, Note, SearchBox, Segmented as Seg, Stat, Toolbar, ToolbarRow, selectClass } from "@/components/controls";
import { DirBadge, Metrics, Panel, Pill, Points, td, th, upDown } from "@/components/base-scanner/common";
import { VcpChart, VcpLegend } from "@/components/vcp/VcpChart";
import { money, signed } from "@/lib/base-scanner/display";
import { loadVcpChart, runVcp } from "@/lib/vcp/vcp.functions";
import { VCP_TFS, scoreBand, tfLabel, type VcpChart as ChartData, type VcpTf, type VcpResult, type VcpRow } from "@/lib/vcp/types";
import { cn } from "@/lib/utils";

// VCP: volatility contraction patterns on 1, 5 and 10-minute charts, as in "VCP Scanner Spec",
// plus 30-minute, 1-hour and daily charts with this app's settings (src/lib/vcp/higher.ts).
// Detection: src/lib/vcp/vcp.ts (a port of the spec's vcp.js). Bars: the Base scanner's Yahoo
// 1-minute and daily downloads, and the Base breakouts page's 59-day 5-minute download.
// The two groups load separately, so 1/5/10-min results show while the longer charts scan.
// Long (the spec) and short (the same pattern upside down: shrinking rallies in a downtrend, then a
// breakdown; src/lib/vcp/short.ts). A review tool: confirm each pattern on its chart.

export const Route = createFileRoute("/vcp")({
  head: () => ({ meta: [{ title: "VCP · Coil" }, { name: "description", content: "Long and short volatility contraction patterns on 1, 5, 10, 30-minute, 1-hour and daily NSE charts, with a review chart for each." }] }),
  component: VcpPage,
});

const SIDES = ["ALL", "long", "short"] as const;
const STATUSES = ["ALL", "breakout", "forming"] as const;
const MIN_SCORES = [0, 55, 70, 85] as const;

// List order. Every option falls back to score, then latest trigger, so ties are never left in scan order.
// "Latest trigger": breakouts / breakdowns by their bar time, newest first; forming patterns (no trigger yet) after them, newest last low first.
const SORTS = [
  { id: "score", label: "Score, then latest trigger" },
  { id: "time", label: "Latest trigger, then score" },
  { id: "volume", label: "Breakout volume" },
  { id: "tight", label: "Tightest last contraction" },
  { id: "name", label: "Stock A–Z" },
] as const;
type SortId = (typeof SORTS)[number]["id"];
const byTrigger = (a: VcpRow, b: VcpRow) =>
  (a.breakoutTs == null ? 1 : 0) - (b.breakoutTs == null ? 1 : 0) ||
  (b.breakoutTs ?? b.contractions.at(-1)!.lowTs) - (a.breakoutTs ?? a.contractions.at(-1)!.lowTs);
const byScore = (a: VcpRow, b: VcpRow) => b.score - a.score || byTrigger(a, b);
const tightness = (r: VcpRow) => r.contractions.at(-1)!.depthPct / r.contractions[0]!.depthPct;
const ORDER: Record<SortId, (a: VcpRow, b: VcpRow) => number> = {
  score: byScore,
  time: (a, b) => byTrigger(a, b) || b.score - a.score,
  volume: (a, b) => (b.breakoutVolX ?? -1) - (a.breakoutVolX ?? -1) || byScore(a, b),
  tight: (a, b) => tightness(a) - tightness(b) || byScore(a, b),
  name: (a, b) => a.symbol.localeCompare(b.symbol) || byScore(a, b),
};
/** Candidate times are "MM/DD HH:MM": the time on intraday charts (breakouts fall on the session), the date on daily ones. */
/** Clean = this app's stricter VCP shape (vcp.ts cleanWhy); all = every pattern the spec's rules accept. */
const SHAPES = ["clean", "all"] as const;
const boWhen = (tf: number, t: string) => (tf === 375 ? t.slice(0, 5) : t.slice(6));
const when = (tf: number, t: string) => (tf === 375 ? t.slice(0, 5) : t);

function VcpPage() {
  const run = useServerFn(runVcp), runChart = useServerFn(loadVcpChart);
  const [result, setResult] = useState<VcpResult | null>(null);
  const [higher, setHigher] = useState<VcpResult | null>(null);
  const [higherState, setHigherState] = useState<"loading" | "ready" | "error">("loading");
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("Loading 1-minute bars from Yahoo Finance…");
  const [offset, setOffset] = useState(0);
  const [tfs, setTfs] = useState<VcpTf[]>([5]); // default 5-min; none picked = all timeframes
  const [side, setSide] = useState<(typeof SIDES)[number]>("ALL");
  const [status, setStatus] = useState<(typeof STATUSES)[number]>("forming");
  const [minScore, setMinScore] = useState<number>(55);
  const [shape, setShape] = useState<(typeof SHAPES)[number]>("clean");
  const [sort, setSort] = useState<SortId>("score");
  const [q, setQ] = useState("");
  const [sector, setSector] = useState("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [charts, setCharts] = useState<Record<string, ChartData>>({});
  const [chartState, setChartState] = useState<"idle" | "loading" | "error">("idle");
  const [topHeight, setTopHeight] = useState(0);
  const request = useRef(0);

  async function refresh(o = offset, force = false) {
    const id = ++request.current;
    setState(s => (s === "ready" ? "ready" : "loading"));
    // 30-min / 1-hr / daily: a longer download and scan, merged in when it lands.
    setHigherState("loading");
    if (o !== offset) setHigher(null);
    run({ data: { sessionOffset: o, refresh: force, group: "higher" } })
      .then(h => { if (id === request.current) { setHigher(h); setHigherState("ready"); } })
      .catch(() => { if (id === request.current) setHigherState("error"); });
    const day = [...(result?.sessions ?? [])].reverse()[o];
    setMessage(o >= 3 && day ? `Loading 1-minute bars for ${day} (an older session fetches its week once, about 20 s)…` : `${force ? "Downloading fresh" : "Loading"} 1-minute bars from Yahoo Finance…`);
    try {
      const r = await run({ data: { sessionOffset: o, refresh: force, group: "intraday" } });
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

  // Both groups, best score first (the higher group only when it is for the same session).
  const merged = useMemo(() => {
    const h = higher && result && higher.session === result.session ? higher : null;
    return { rows: [...(result?.rows ?? []), ...(h?.rows ?? [])].sort((a, b) => b.score - a.score), stocks: [...(result?.stocks ?? []), ...(h?.stocks ?? []).filter(s => !result?.stocks.some(x => x.symbol === s.symbol))] };
  }, [result, higher]);
  // Every filter but sector; the sector list (with counts) is built from these rows.
  const base = useMemo(() => merged.rows.filter(r =>
    (!tfs.length || tfs.includes(r.tf)) && (side === "ALL" || r.side === side) && (status === "ALL" || r.status === status) && r.score >= minScore && (shape === "all" || r.clean !== false) &&
    `${r.symbol} ${r.name} ${r.sector}`.toLowerCase().includes(q.toLowerCase())), [merged, tfs, side, status, minScore, shape, q]);
  const sectors = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of base) n.set(r.sector, (n.get(r.sector) ?? 0) + 1);
    if (sector !== "ALL" && !n.has(sector)) n.set(sector, 0);
    return [...n].sort((a, b) => a[0].localeCompare(b[0]));
  }, [base, sector]);
  const rows = useMemo(() => base.filter(r => sector === "ALL" || r.sector === sector).sort(ORDER[sort]), [base, sector, sort]);
  const selected = rows.find(r => r.id === selectedId) ?? rows[0] ?? null;
  const chartKey = selected ? `${selected.symbol}|${selected.tf}|${selected.session}` : null;

  useEffect(() => {
    if (!selected || !chartKey || charts[chartKey]) return;
    let live = true;
    setChartState("loading");
    runChart({ data: { symbol: selected.symbol, tf: selected.tf, session: selected.session } })
      .then(c => { if (live) { setCharts(m => ({ ...m, [chartKey]: c })); setChartState("idle"); } })
      .catch(() => live && setChartState("error"));
    return () => { live = false; };
  }, [selected, chartKey, charts, runChart]);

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
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName))) return;
      e.preventDefault(); stepRef.current(e.key === "ArrowDown" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const busy = state === "loading", all = merged.rows;
  const higherNote = higherState === "loading" ? "30-min, 1-hr and daily still scanning…" : higherState === "error" ? "30-min, 1-hr and daily could not load (Refresh to retry)" : "";
  const at = rows.findIndex(r => r.id === selected?.id);

  return (
    <div className="min-h-screen">
      <AppHeader page="/vcp" />
      <AppMain title="VCP">
        <Toolbar label="VCP controls">
          <ToolbarRow>
            <Field label="Session">
              <select aria-label="Session" className={selectClass} value={offset} onChange={e => { const o = Number(e.target.value); setOffset(o); setSelectedId(null); void refresh(o); }}>
                {[...(result?.sessions ?? [])].reverse().map((d, i) => <option key={d} value={i}>{i === 0 ? `${d} (latest)` : d}</option>)}
              </select>
            </Field>
            <Field label="Timeframe"><MultiSegmented value={tfs} options={VCP_TFS} label="Timeframe" render={tfLabel} onChange={v => { setTfs(v); setSelectedId(null); }} /></Field>
            <Field label="Side"><Seg value={side} options={SIDES} label="Side" render={v => (v === "ALL" ? "All" : v === "long" ? "Long" : "Short")} onChange={v => { setSide(v); setSelectedId(null); }} /></Field>
            <Field label="Status"><Seg value={status} options={STATUSES} label="Status" render={v => (v === "ALL" ? "All" : v === "breakout" ? "Triggered" : "Forming")} title={v => (v === "breakout" ? "Long breakouts and short breakdowns" : undefined)} onChange={v => { setStatus(v); setSelectedId(null); }} /></Field>
            <Field label="Shape"><Seg value={shape} options={SHAPES} label="Shape" render={v => (v === "clean" ? "Clean VCP" : "All (spec)")}
              title={v => (v === "clean" ? "Every pullback starts near the top of the base, each is smaller than the last, the last is more than a bar's noise" : "Everything the spec's rules R1–R10 accept, including ranges and rebounds")} onChange={v => { setShape(v); setSelectedId(null); }} /></Field>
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
            <Button size="sm" variant="outline" onClick={() => refresh(offset, true)} disabled={busy}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
            <div className="flex w-full flex-col gap-1 sm:ml-auto sm:w-auto sm:items-end"><Note>{busy && <LoaderCircle size={12} className="animate-spin" />}{message}</Note>{result && higherNote && <Note>{higherState === "loading" && <LoaderCircle size={12} className="animate-spin" />}{higherNote}</Note>}</div>
          </ToolbarRow>
        </Toolbar>

        {busy && !result ? (
          <div className="empty-state min-h-[50vh] rounded-lg border border-border bg-card"><LoaderCircle className="animate-spin" size={24} /><p>{message}</p><p>The whole stock list is fetched in batches and scanned on 1, 5 and 10 minutes; the first load can take a minute or two. 30-minute, 1-hour and daily patterns follow once their longer history is scanned.</p></div>
        ) : state === "error" && !result ? (
          <div className="empty-state min-h-[50vh] rounded-lg border border-border bg-card"><TriangleAlert size={24} /><p>{message}</p><Button variant="primary" onClick={() => refresh(offset, true)}>Try again</Button></div>
        ) : result && (
          <>
            <section aria-label="Summary" className="flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3 xl:flex-row xl:items-center">
              <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6 xl:flex xl:gap-x-8">
                <Stat label="Patterns (55+)" value={all.filter(r => r.score >= 55).length} />
                <Stat label="Textbook (85+)" value={all.filter(r => r.score >= 85).length} />
                <Stat label="Long / short" value={`${all.filter(r => r.side === "long" && r.score >= 55).length} / ${all.filter(r => r.side === "short" && r.score >= 55).length}`} />
                <Stat label="Triggered" value={all.filter(r => r.status === "breakout" && r.score >= 55).length} />
                <Stat label="Forming" value={all.filter(r => r.status === "forming" && r.score >= 55).length} />
                <Stat label="By timeframe (55+)" value={<span className="flex flex-wrap gap-x-2.5 text-xs font-normal">{VCP_TFS.map(t => <span key={t}><span className="text-muted-foreground">{tfLabel(t)}</span> {t >= 30 && higherState !== "ready" ? "…" : all.filter(r => r.tf === t && r.score >= 55).length}</span>)}</span>} />
              </div>
              <p className="text-xs text-muted-foreground xl:ml-auto xl:max-w-[360px] xl:text-right">
                Backtest of the 1/5/10-min rules (8 stocks, 16 sessions of 1-minute data): breakouts lost 0.34R a trade held to 15:15, stop at the last low. Whole list, 3–4 Dec, same exits: longs −0.12R, shorts −0.33R a trade. 30-min, 1-hr and daily are not backtested. A shape to review, not a signal on its own.
              </p>
            </section>

            <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
              <section aria-label="Patterns" style={topHeight ? ({ "--list-h": `${topHeight}px` } as React.CSSProperties) : undefined} className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card xl:h-[var(--list-h)] xl:self-start">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
                  <b className="flex items-center gap-1.5 text-sm font-semibold"><Layers size={14} />VCP patterns</b>
                  <Note>{rows.length} shown · <span className="text-positive">{rows.filter(r => r.side === "long").length} long</span> · <span className="text-failed">{rows.filter(r => r.side === "short").length} short</span></Note>
                </div>
                <div className="flex flex-col gap-2 border-b border-border p-3">
                  <SearchBox value={q} onChange={setQ} placeholder="Stock or sector" label="Search" className="w-full" />
                  <select aria-label="Sector" className={cn(selectClass, "w-full")} value={sector} onChange={e => { setSector(e.target.value); setSelectedId(null); }}>
                    <option value="ALL">All sectors ({base.length})</option>
                    {sectors.map(([name, count]) => <option key={name} value={name}>{name} ({count})</option>)}
                  </select>
                </div>
                <div ref={listRef} className="thin-scrollbar max-h-[480px] overflow-auto xl:max-h-none xl:min-h-0 xl:flex-1">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 z-10 bg-muted text-muted-foreground"><tr>{["Stock", "Score", "Status"].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                    <tbody>
                      {!rows.length && <tr><td colSpan={3} className="px-3 py-10 text-center text-muted-foreground">{all.length ? "Nothing matches these filters. Try “All scores”." : "No VCP patterns on this session."}</td></tr>}
                      {rows.map(r => {
                        const on = r.id === selected?.id;
                        return (
                          <tr key={r.id} data-row={r.id} onClick={() => setSelectedId(r.id)} aria-selected={on} className={cn("cursor-pointer border-t border-border hover:bg-accent", on && "bg-primary/5")}>
                            <td className="px-3 py-2"><b className="font-mono font-semibold">{r.symbol}</b><span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground"><DirBadge dir={r.side === "long" ? "LONG" : "SHORT"} />{tfLabel(r.tf)} · {r.contractions.length} contractions{r.clean === false && <span className="text-watch" title={r.notClean ?? undefined}>· not clean</span>}</span></td>
                            <td className={td}><b className="font-medium">{r.score}</b><span className="block text-[11px] text-muted-foreground">{scoreBand(r.score).label}</span></td>
                            <td className={td}>{r.status === "breakout" ? <><Pill tone={r.side === "long" ? "positive" : "failed"}>{r.side === "long" ? "BO" : "BD"} {r.breakoutTime && boWhen(r.tf, r.breakoutTime)}</Pill>{r.breakoutVolX != null && <span className="mt-0.5 block text-[11px] text-muted-foreground">vol {r.breakoutVolX}×</span>}</> : <Pill tone="watch">Forming</Pill>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="mt-auto border-t border-border px-3 py-2 text-[11px] text-muted-foreground">Best 3 non-overlapping patterns per stock and timeframe. Daily patterns: triggered in the last 5 sessions, or still forming. BD = breakdown (short). Scores under 55 barely pass the rules and are hidden by default. ↑ ↓ move through the list.</p>
              </section>

              <Detail row={selected} stocks={merged.stocks} chart={chartKey ? charts[chartKey] : undefined} chartState={chartState} onTopHeight={setTopHeight}
                nav={{ at, total: rows.length, onStep: by => stepRef.current(by) }} />
            </div>
          </>
        )}
      </AppMain>
      <AppFooter>
        Bars: Yahoo Finance (.NS tickers). 1, 5 and 10-minute: the Base scanner's 1-minute downloads; 30-minute and 1-hour: 59 days of 5-minute bars (the Base breakouts download); daily: the Base scanner's daily bars. Yahoo's intraday data can miss minutes and prints, so a pattern can differ slightly from another vendor's chart. Detection follows "VCP Scanner Spec" v1.0 (rules R1–R10 and its score). Shorts are this app's addition: the same rules on the chart turned upside down (shrinking rallies after a decline, then a close below the low the last rally started from); the spec covers 1, 5 and 10 minutes only, so 30-minute, 1-hour and daily use this app's settings for the swing sizes and windows (src/lib/vcp/higher.ts). Best move after the breakout and close vs pivot look ahead: review only. Not trading advice.
      </AppFooter>
    </div>
  );
}

function Detail({ row, stocks, chart, chartState, nav, onTopHeight }: {
  row: VcpRow | null; stocks: VcpResult["stocks"]; chart: ChartData | undefined; chartState: "idle" | "loading" | "error";
  nav: { at: number; total: number; onStep: (by: number) => void }; onTopHeight: (px: number) => void;
}) {
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = topRef.current; if (!el) return;
    const ro = new ResizeObserver(() => onTopHeight(el.offsetHeight)); ro.observe(el);
    return () => ro.disconnect();
  }, [onTopHeight, row?.id]);
  if (!row) return <section className="rounded-lg border border-border bg-card"><div className="empty-state"><Layers size={20} /><p>Pick a pattern to see its review chart.</p></div></section>;
  const stock = stocks.find(s => s.symbol === row.symbol), band = scoreBand(row.score);
  const first = row.contractions[0]!, last = row.contractions.at(-1)!, short = row.side === "short";
  const on = row.tf === 375 ? "on" : "at", trig = short ? "Breakdown" : "Breakout";
  return (
    <div className="min-w-0 space-y-3">
      <div ref={topRef} className="space-y-3">
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2"><b className="font-mono text-lg font-semibold">{row.symbol}</b><span className="text-[10px] text-muted-foreground">NSE</span><DirBadge dir={short ? "SHORT" : "LONG"} /></div>
            <p className="truncate text-xs text-muted-foreground">{row.name} · {row.sector}</p>
          </div>
          {stock && <div className="ml-auto text-right"><b className="block font-mono text-lg font-semibold tabular-nums">{money(stock.price)}</b><span className={cn("text-xs", upDown(stock.changePct))}>{signed(stock.changePct)} on {row.session}</span></div>}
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
            <span><b className="font-medium text-foreground">{row.symbol} · {tfLabel(row.tf)} · {short ? "short" : "long"} VCP · score {row.score}/100 · {row.status === "breakout" ? trig.toLowerCase() : "forming"}</b></span>
            <span className="ml-auto">contractions {row.contractions.map(c => `${c.depthPct}%`).join(" → ")} · vol dry-up {row.volDryUp}{row.maxAfterBreakoutPct != null ? ` · after ${short ? "BD max −" : "BO max +"}${row.maxAfterBreakoutPct}%` : ""} · close {signed(row.closeVsPivotPct)} vs {short ? "breakdown level" : "pivot"}</span>
          </div>
          {chart ? <VcpChart data={chart} row={row} /> : (
            <div className="empty-state h-[380px] xl:h-[520px]">{chartState === "error" ? <p>Could not load this chart from Yahoo Finance.</p> : <><LoaderCircle className="animate-spin" size={18} /><p>Loading chart…</p></>}</div>
          )}
          <VcpLegend />
        </section>
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <Panel title={short ? "Contractions (rallies)" : "Contractions"} aside={`${row.contractions.length} · swing set ${row.swingSet}`}>
          <ul className="space-y-2 px-3 py-2.5 text-xs">
            {row.contractions.map((c, k) => (
              <li key={k} className="flex items-start gap-2">
                <b className="w-7 shrink-0 font-mono text-[#2563eb]">C{k + 1}</b>
                <span><b className="font-medium">{c.depthPct}% {short ? "rally" : "deep"}{c.tentative ? " (still forming)" : ""}</b><span className="block text-[11px] text-muted-foreground">{short
                  ? <>{money(c.low)} {on} {when(row.tf, c.lowTime)} → {money(c.high)} {on} {when(row.tf, c.highTime)}</>
                  : <>{money(c.high)} {on} {when(row.tf, c.highTime)} → {money(c.low)} {on} {when(row.tf, c.lowTime)}</>}</span></span>
              </li>
            ))}
          </ul>
          <Points items={[
            { text: `Last ${short ? "rally" : "contraction"} is ${Math.round((last.depthPct / first.depthPct) * 100)}% of the first (must be 60% or less).` },
            ...(row.clean == null ? [] : [{ text: row.clean ? `Clean VCP: every ${short ? "rally" : "pullback"} starts near the ${short ? "bottom" : "top"} of the base and is smaller than the one before.` : `Not a clean VCP: ${row.notClean}.`, ok: row.clean }]),
          ]} />
        </Panel>
        <Panel title="Levels" aside={row.status === "breakout" ? <Pill tone={short ? "failed" : "positive"}>{trig} {row.breakoutTime && when(row.tf, row.breakoutTime)}</Pill> : <Pill tone="watch">Forming</Pill>}>
          <Metrics items={short ? [
            ["Base low", money(row.baseHigh)],
            ["Base start", when(row.tf, row.start)],
            ["Breakdown level (trigger)", money(row.pivot)],
            ["Last rally high (stop)", money(row.lastLow), "text-failed"],
            ["Risk, trigger to stop", `${((row.lastLow / row.pivot - 1) * 100).toFixed(2)}%`],
            ["Breakdown volume", row.breakoutVolX != null ? `${row.breakoutVolX}× the base` : "–"],
          ] : [
            ["Base high (H0)", money(row.baseHigh)],
            ["Base start", when(row.tf, row.start)],
            ["Pivot (trigger)", money(row.pivot)],
            ["Last low (invalidation)", money(row.lastLow), "text-failed"],
            ["Risk, pivot to last low", `${((1 - row.lastLow / row.pivot) * 100).toFixed(2)}%`],
            ["Breakout volume", row.breakoutVolX != null ? `${row.breakoutVolX}× the base` : "–"],
          ]} />
          <Points items={[short
            ? (row.status === "breakout"
              ? { text: `Broke down ${on} ${row.breakoutTime && when(row.tf, row.breakoutTime)}: the first close below ${money(row.pivot)}.` }
              : { text: `Watch: alert on a ${tfLabel(row.tf)} close below ${money(row.pivot)}; the pattern fails above ${money(row.lastLow)}.` })
            : (row.status === "breakout"
              ? { text: `Broke out ${on} ${row.breakoutTime && when(row.tf, row.breakoutTime)}: the first close above ${money(row.pivot)}.` }
              : { text: `Watch: alert on a ${tfLabel(row.tf)} close above ${money(row.pivot)}; the pattern fails below ${money(row.lastLow)}.` })]} />
        </Panel>
        <Panel title="Score" aside={<Pill tone={row.score >= 85 ? "positive" : row.score >= 70 ? "watch" : "neutral"}>{row.score}/100 · {band.label}</Pill>}>
          <Metrics items={[
            [short ? "Prior decline" : "Prior advance", `${row.priorAdvancePct}%`],
            ["Volume dry-up", `${row.volDryUp} (below 1 = drying up)`],
            [short ? "Best move after BD (review)" : "Best move after BO (review)", row.maxAfterBreakoutPct != null ? `${short ? "−" : "+"}${row.maxAfterBreakoutPct}%` : "–", "text-positive"],
            [short ? "Close vs breakdown (review)" : "Close vs pivot (review)", signed(row.closeVsPivotPct), upDown(short ? -row.closeVsPivotPct : row.closeVsPivotPct)],
          ]} />
          <Points items={[{ text: band.note }]} />
        </Panel>
      </div>
    </div>
  );
}
