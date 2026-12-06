import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { BoxSelect, ChevronLeft, ChevronRight, LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppFooter, AppHeader, AppMain } from "@/components/AppShell";
import { Field, Note, SearchBox, Segmented as Seg, Stat, Toolbar, ToolbarRow, selectClass } from "@/components/controls";
import { FilterIcon, Metrics, Panel, Pill, Points, td, th, upDown } from "@/components/base-scanner/common";
import { BaseBreakChart, BaseBreakLegend } from "@/components/breakout/BaseBreakChart";
import { money, signed, tradingWindow } from "@/lib/base-scanner/display";
import { loadBaseChart, loadVcpMatch, runBaseScan } from "@/lib/breakout/bases.functions";
import { PRESET_LABEL, STATE_TONE, scoreBand, type BaseChart as ChartData, type BaseRow, type BaseScanResult, type PresetName, type VcpMatch } from "@/lib/breakout/types";
import { cn } from "@/lib/utils";

// Base breakouts: tight, quiet bases under a ceiling, tracked WATCH → ARMED → TRIGGERED →
// CONFIRMED / FAILED, as in "Breakout Base Scanner Spec". Detection: src/lib/breakout/bases.ts
// (a port of the spec's base-breakout.js). Bars: Yahoo 5-minute bars (about 39 sessions).

export const Route = createFileRoute("/bases")({
  head: () => ({ meta: [{ title: "Base breakouts · NSE Sector Charts" }, { name: "description", content: "Tight, quiet bases under a ceiling on 30-minute and 5-minute NSE charts, tracked through to a confirmed or failed breakout." }] }),
  component: BasesPage,
});

const PRESETS = ["ALL", "swing_30m", "intraday_5m"] as const;
const VIEWS = ["TRIGGERED", "SETUP", "ALL"] as const;
const MIN_SCORES = [0, 55, 70, 85] as const;
const TRIGGERED = new Set(["TRIGGERED", "CONFIRMED", "UNCONFIRMED", "FAILED"]);
const MIN = 60 * 1000;

function BasesPage() {
  const run = useServerFn(runBaseScan), runChart = useServerFn(loadBaseChart), runVcp = useServerFn(loadVcpMatch);
  const [result, setResult] = useState<BaseScanResult | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("Loading 5-minute bars from Yahoo Finance…");
  const [offset, setOffset] = useState(0);
  const [preset, setPreset] = useState<(typeof PRESETS)[number]>("ALL");
  const [view, setView] = useState<(typeof VIEWS)[number]>("TRIGGERED");
  const [minScore, setMinScore] = useState<number>(0);
  const [q, setQ] = useState("");
  const [auto, setAuto] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [charts, setCharts] = useState<Record<string, ChartData>>({});
  const [chartState, setChartState] = useState<"idle" | "loading" | "error">("idle");
  const [vcp, setVcp] = useState<Record<string, VcpMatch | "loading">>({});
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [topHeight, setTopHeight] = useState(0);
  const lastStates = useRef<Map<string, string> | null>(null);
  const request = useRef(0);

  async function refresh(o = offset, force = false) {
    const id = ++request.current;
    setState(s => (s === "ready" ? "ready" : "loading"));
    setMessage(`${force ? "Downloading fresh" : "Loading"} 5-minute bars from Yahoo Finance…`);
    try {
      const r = await run({ data: { sessionOffset: o, refresh: force } });
      if (id !== request.current) return;
      // What changed since the last scan of the same session (live mode: alert-style highlight).
      const now = new Map(r.rows.map(x => [x.key, x.state ?? ""]));
      if (lastStates.current && result?.session === r.session) setChanged(new Set([...now].filter(([k, s]) => lastStates.current!.get(k) !== s).map(([k]) => k)));
      else setChanged(new Set());
      lastStates.current = now;
      setResult(r); setState("ready"); setCharts({});
      setMessage(`${r.scanned}/${r.requested} stocks · 5-minute bars to ${r.asOf.slice(11)} IST on ${r.session}`);
    } catch (e) {
      if (id !== request.current) return;
      setState("error"); setMessage(e instanceof Error ? e.message : "Yahoo Finance is unavailable");
    }
  }
  useEffect(() => { void refresh(0); /* first load */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Live mode (spec 3.3): re-scan on new 5-minute bars during market hours, latest session only.
  const refreshRef = useRef(refresh); refreshRef.current = refresh;
  useEffect(() => {
    const t = setInterval(() => { if (auto && offset === 0 && tradingWindow().open) void refreshRef.current(0, true); }, 5 * MIN);
    return () => clearInterval(t);
  }, [auto, offset]);

  const rows = useMemo(() => (result?.rows ?? []).filter(r =>
    (preset === "ALL" || r.preset === preset) &&
    (view === "ALL" || (view === "TRIGGERED" ? TRIGGERED.has(r.state ?? "") : r.state === "WATCH" || r.state === "ARMED")) &&
    (r.score == null || r.score >= minScore) &&
    `${r.symbol} ${r.name} ${r.sector}`.toLowerCase().includes(q.toLowerCase())), [result, preset, view, minScore, q]);
  const selected = rows.find(r => r.key === selectedKey) ?? rows[0] ?? null;
  const chartKey = selected && result ? `${selected.symbol}|${selected.preset}|${result.session}` : null;

  useEffect(() => {
    if (!selected || !result || !chartKey || charts[chartKey]) return;
    let live = true;
    setChartState("loading");
    runChart({ data: { symbol: selected.symbol, preset: selected.preset, session: result.session } })
      .then(c => { if (live) { setCharts(m => ({ ...m, [chartKey]: c })); setChartState("idle"); } })
      .catch(() => live && setChartState("error"));
    return () => { live = false; };
  }, [selected, chartKey, result, charts, runChart]);

  const checkVcp = (r: BaseRow) => {
    if (!result || r.base.high == null) return;
    setVcp(m => ({ ...m, [r.key]: "loading" }));
    runVcp({ data: { symbol: r.symbol, session: result.session, baseHigh: r.base.high, startIso: r.base.startIso, endIso: r.base.endIso } })
      .then(v => setVcp(m => ({ ...m, [r.key]: v })))
      .catch(() => setVcp(m => ({ ...m, [r.key]: { candidate: null, note: "Could not load 1-minute bars from Yahoo Finance." } })));
  };

  // ↑ / ↓ and Prev / Next move through the list; only the list box scrolls.
  const listRef = useRef<HTMLDivElement>(null);
  const stepRef = useRef<(by: number) => void>(() => {});
  stepRef.current = (by: number) => {
    if (!rows.length) return;
    const at = rows.findIndex(r => r.key === selected?.key);
    const next = rows[at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + by))]!;
    setSelectedKey(next.key);
    requestAnimationFrame(() => {
      const box = listRef.current, row = box?.querySelector<HTMLElement>(`[data-row="${CSS.escape(next.key)}"]`);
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

  const busy = state === "loading", all = result?.rows ?? [];
  const count = (st: string[]) => all.filter(r => st.includes(r.state ?? "")).length;
  const at = rows.findIndex(r => r.key === selected?.key);

  return (
    <div className="min-h-screen">
      <AppHeader page="/bases" />
      <AppMain title="Base breakouts">
        <Toolbar label="Base breakout controls">
          <ToolbarRow>
            <Field label="Session">
              <select aria-label="Session" className={selectClass} value={offset} onChange={e => { const o = Number(e.target.value); setOffset(o); setSelectedKey(null); lastStates.current = null; void refresh(o); }}>
                {[...(result?.sessions ?? [])].reverse().slice(0, 10).map((d, i) => <option key={d} value={i}>{i === 0 ? `${d} (latest)` : d}</option>)}
              </select>
            </Field>
            <Field label="Preset"><Seg value={preset} options={PRESETS} label="Preset" render={v => (v === "ALL" ? "Both" : PRESET_LABEL[v as PresetName])} onChange={v => { setPreset(v); setSelectedKey(null); }} /></Field>
            <Field label="Show"><Seg value={view} options={VIEWS} label="Show" render={v => (v === "TRIGGERED" ? "Triggered" : v === "SETUP" ? "Watch & armed" : "All (incl. invalid)")} onChange={v => { setView(v); setSelectedKey(null); }} /></Field>
            <Field label="Score">
              <select aria-label="Minimum score" className={selectClass} value={minScore} onChange={e => { setMinScore(Number(e.target.value)); setSelectedKey(null); }}>
                {MIN_SCORES.map(s => <option key={s} value={s}>{s ? `${s}+` : "All scores"}</option>)}
              </select>
            </Field>
            <div className="flex h-8 items-center gap-3">
              <Button size="sm" variant="outline" onClick={() => refresh(offset, true)} disabled={busy}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Re-scan every 5 minutes during market hours"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />Auto</label>
            </div>
            <div className="flex w-full flex-col gap-1 sm:ml-auto sm:w-auto sm:items-end"><Note>{busy && <LoaderCircle size={12} className="animate-spin" />}{message}</Note></div>
          </ToolbarRow>
        </Toolbar>

        {busy && !result ? (
          <div className="empty-state min-h-[50vh] rounded-lg border border-border bg-card"><LoaderCircle className="animate-spin" size={24} /><p>{message}</p><p>About 40 sessions of 5-minute bars are fetched for the whole list in batches; the first load can take a minute or two.</p></div>
        ) : state === "error" && !result ? (
          <div className="empty-state min-h-[50vh] rounded-lg border border-border bg-card"><TriangleAlert size={24} /><p>{message}</p><Button variant="primary" onClick={() => refresh(offset, true)}>Try again</Button></div>
        ) : result && (
          <>
            <section aria-label="Summary" className="flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3 xl:flex-row xl:items-center">
              <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6 xl:flex xl:gap-x-8">
                <Stat label="Armed" value={count(["ARMED"])} />
                <Stat label="Watch" value={count(["WATCH"])} />
                <Stat label="Triggered" value={count(["TRIGGERED", "CONFIRMED", "UNCONFIRMED", "FAILED"])} />
                <Stat label="Confirmed" value={count(["CONFIRMED"])} className="text-positive" />
                <Stat label="Failed" value={count(["FAILED"])} className="text-failed" />
                <Stat label="Changed since last scan" value={changed.size} />
              </div>
              <p className="text-xs text-muted-foreground xl:ml-auto xl:max-w-[380px] xl:text-right">
                Backtest on this list (39 sessions): 3–5% of bases triggered; 5-min triggers rose 0.8–1.6% at best and fell 0.7–1.4% at worst over the next 2 hours, about even. Treat TRIGGERED as worth a look and CONFIRMED as the signal.
              </p>
            </section>

            <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
              <section aria-label="Setups" style={topHeight ? ({ "--list-h": `${topHeight}px` } as React.CSSProperties) : undefined} className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card xl:h-[var(--list-h)] xl:self-start">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
                  <b className="flex items-center gap-1.5 text-sm font-semibold"><BoxSelect size={14} />Bases</b>
                  <Note>{rows.length} shown</Note>
                </div>
                <div className="border-b border-border p-3"><SearchBox value={q} onChange={setQ} placeholder="Stock or sector" label="Search" className="w-full" /></div>
                <div ref={listRef} className="thin-scrollbar max-h-[480px] overflow-auto xl:max-h-none xl:min-h-0 xl:flex-1">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 z-10 bg-muted text-muted-foreground"><tr>{["Stock", "State", "Score"].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                    <tbody>
                      {!rows.length && <tr><td colSpan={3} className="px-3 py-10 text-center text-muted-foreground">{all.length ? "Nothing matches these filters." : "No bases on this session."}</td></tr>}
                      {rows.map(r => {
                        const on = r.key === selected?.key;
                        return (
                          <tr key={r.key} data-row={r.key} onClick={() => setSelectedKey(r.key)} aria-selected={on} className={cn("cursor-pointer border-t border-border hover:bg-accent", on && "bg-primary/5")}>
                            <td className="px-3 py-2"><b className="flex items-center gap-1.5 font-mono font-semibold">{r.symbol}{changed.has(r.key) && <i className="block size-1.5 rounded-full bg-primary" title="Changed since the last scan" />}</b><span className="mt-0.5 block text-[11px] text-muted-foreground">{PRESET_LABEL[r.preset]} · type {r.setupType ?? "–"}</span></td>
                            <td className={td}>{r.state && <Pill tone={STATE_TONE[r.state]}>{r.state.toLowerCase()}</Pill>}{r.trigger && <span className="mt-0.5 block text-[11px] text-muted-foreground">{r.trigger.time.slice(6)} · RVOL {r.trigger.rvol}</span>}</td>
                            <td className={td}>{r.score != null ? <><b className="font-medium">{r.score}</b><span className="block text-[11px] text-muted-foreground">{scoreBand(r.score).label}</span></> : "–"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="mt-auto border-t border-border px-3 py-2 text-[11px] text-muted-foreground">One setup per stock and preset at a time. A blue dot marks a state that changed since the last scan. ↑ ↓ move through the list.</p>
              </section>

              <Detail row={selected} result={result} chart={chartKey ? charts[chartKey] : undefined} chartState={chartState} vcp={selected ? vcp[selected.key] : undefined} onVcp={checkVcp} onTopHeight={setTopHeight}
                nav={{ at, total: rows.length, onStep: by => stepRef.current(by) }} />
            </div>
          </>
        )}
      </AppMain>
      <AppFooter>
        Bars: Yahoo Finance 5-minute bars (.NS tickers), about 40 sessions; 30-minute bars are built from them, aligned to 09:15. Benchmark: NIFTY SMALLCAP 100. {result?.warnings.join(". ")}. Liquidity filter: price ₹20+ and ₹2 cr (30-min) / ₹5 cr (5-min) average daily turnover. Detection follows "Breakout Base Scanner Spec" v1.0 (rules B1–B9, T1–T3, its state machine and score). The review figures look ahead: review only. Not trading advice.
      </AppFooter>
    </div>
  );
}

function Detail({ row, result, chart, chartState, vcp, onVcp, nav, onTopHeight }: {
  row: BaseRow | null; result: BaseScanResult; chart: ChartData | undefined; chartState: "idle" | "loading" | "error";
  vcp: VcpMatch | "loading" | undefined; onVcp: (r: BaseRow) => void;
  nav: { at: number; total: number; onStep: (by: number) => void }; onTopHeight: (px: number) => void;
}) {
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = topRef.current; if (!el) return;
    const ro = new ResizeObserver(() => onTopHeight(el.offsetHeight)); ro.observe(el);
    return () => ro.disconnect();
  }, [onTopHeight, row?.key]);
  if (!row) return <section className="rounded-lg border border-border bg-card"><div className="empty-state"><BoxSelect size={20} /><p>Pick a base to see its review chart.</p></div></section>;
  const stock = result.stocks.find(s => s.symbol === row.symbol), b = row.base, t = row.trigger;
  const parts = row.scoreParts ? (Object.entries(row.scoreParts) as Array<[string, number | null]>) : [];
  const PART_MAX: Record<string, number> = { tightness: 15, contraction: 10, dryUp: 15, touches: 10, triggerVol: 15, clv: 10, notExtended: 10, rs: 10, setupFlags: 5 };
  const PART_LABEL: Record<string, string> = { tightness: "Tightness", contraction: "Narrowing", dryUp: "Volume dry-up", touches: "Ceiling touches", triggerVol: "Trigger volume", clv: "Close location", notExtended: "Not extended", rs: "Relative strength", setupFlags: "Shakeout or early lift", wickPenalty: "Upper-wick penalty" };
  return (
    <div className="min-w-0 space-y-3">
      <div ref={topRef} className="space-y-3">
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2"><b className="font-mono text-lg font-semibold">{row.symbol}</b><span className="text-[10px] text-muted-foreground">NSE</span></div>
            <p className="truncate text-xs text-muted-foreground">{row.name} · {row.sector}</p>
          </div>
          {stock && <div className="ml-auto text-right"><b className="block font-mono text-lg font-semibold tabular-nums">{money(stock.price)}</b><span className={cn("text-xs", upDown(stock.changePct))}>{signed(stock.changePct)} on the session</span></div>}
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
            <span><b className="font-medium text-foreground">{row.symbol} · {PRESET_LABEL[row.preset]} · type {row.setupType ?? "–"} · {row.state?.toLowerCase()}{row.score != null ? ` · score ${row.score}/100` : ""}</b></span>
            <span className="ml-auto">base {b.start} – {b.end} · {b.rangePct}% · {b.touches} touches · RVOL {b.meanRvol}</span>
          </div>
          {chart ? <BaseBreakChart data={chart} row={row} /> : (
            <div className="empty-state h-[380px] xl:h-[520px]">{chartState === "error" ? <p>Could not load this chart from Yahoo Finance.</p> : <><LoaderCircle className="animate-spin" size={18} /><p>Loading chart…</p></>}</div>
          )}
          <BaseBreakLegend />
        </section>
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <Panel title="Base" aside={`type ${row.setupType ?? "–"} · ${b.bars} bars`}>
          <Metrics items={[
            ["Range (bodies)", `${money(b.low ?? 0)} – ${money(b.high ?? 0)}`],
            ["Width", `${b.rangePct}%`],
            ["Narrowing (last ÷ first third)", `${b.contraction}`],
            ["Mean RVOL", `${b.meanRvol} (dry below 0.5)`],
            ["Ceiling touches", `${b.touches}`],
            ["EMA 9–21 gap / ATR percentile", `${b.emaGapPct}% · ${b.atrPctile}`],
          ]} />
          <Points items={[{ text: row.setupType === "A" ? "Type A: a reversal base after a decline." : row.setupType === "B" ? "Type B: a continuation base after an advance." : "Type U: neither rule matched (or not enough history)." }]} />
        </Panel>
        <Panel title="State" aside={row.state && <Pill tone={STATE_TONE[row.state]}>{row.state.toLowerCase()}{row.open ? " · running" : ""}</Pill>}>
          <ul className="space-y-1.5 px-3 py-2.5 text-xs">
            {row.events.map((e, i) => <li key={i} className="flex gap-2"><span className="w-20 shrink-0 font-mono text-muted-foreground">{e.time}</span><span><b className="font-medium">{e.state.toLowerCase()}</b>{e.reason && <span className="text-muted-foreground"> · {e.reason.replace(/_/g, " ")}</span>}</span></li>)}
          </ul>
          {t && <Metrics items={[
            ["Trigger", `${t.kind.replace("_", " ")} · close ${money(t.close ?? 0)}`],
            ["RVOL / CLV", `${t.rvol} · ${t.clv}`],
            ["Upper wick", `${t.upperWickPct}% of the bar`],
            ["Extension", `${t.extensionPct}%`],
            ["RS vs smallcap index", row.rsVsBenchmarkPts != null ? `${signed(row.rsVsBenchmarkPts, " pts")}` : "–"],
            ["Flags", row.flags ? Object.entries(row.flags).filter(([, v]) => v).map(([k]) => k).join(", ") || "none" : "–"],
          ]} />}
          {row.review && <Points items={[{ text: `Review only (looks ahead): peak ${signed(row.review.peakAfterTriggerPct ?? 0)} above the base high, last close ${signed(row.review.lastCloseVsBaseHighPct ?? 0)} vs it.` }]} />}
        </Panel>
        <Panel title="Score" aside={row.score != null ? <Pill tone={row.score >= 85 ? "positive" : row.score >= 70 ? "watch" : "neutral"}>{row.score}/100 · {scoreBand(row.score).label}</Pill> : "computed at the trigger"}>
          {parts.length ? (
            <div className="space-y-2 px-3 py-2.5">
              {parts.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[1fr_70px_38px] items-center gap-2 text-[11px] text-muted-foreground">
                  <span>{PART_LABEL[k] ?? k}</span>
                  {k === "wickPenalty" ? <span /> : <div className="h-1.5 overflow-hidden rounded-full bg-muted"><i className="block h-full rounded-full bg-primary" style={{ width: `${((v ?? 0) / (PART_MAX[k] ?? 10)) * 100}%` }} /></div>}
                  <b className={cn("text-right font-mono font-medium text-foreground", (v ?? 0) < 0 && "text-failed")}>{v}</b>
                </div>
              ))}
            </div>
          ) : <p className="px-3 py-2.5 text-xs text-muted-foreground">The score is computed when the base triggers.</p>}
          {row.score != null && <Points items={[{ text: scoreBand(row.score).note }]} />}
          <div className="border-t border-border px-3 py-2.5 text-xs">
            <b className="font-medium">VCP cross-check</b>
            {vcp === undefined ? <Button size="sm" variant="outline" className="ml-2" onClick={() => onVcp(row)}>Check</Button>
              : vcp === "loading" ? <span className="ml-2 text-muted-foreground"><LoaderCircle size={12} className="inline animate-spin" /> checking 1-minute bars…</span>
              : vcp.candidate ? <span className="mt-1 flex items-start gap-2"><FilterIcon state="pass" /><span>VCP on {vcp.candidate.tf}-min, score {vcp.candidate.score}: {vcp.candidate.contractions.map(c => `${c.depthPct}%`).join(" → ")}, pivot {money(vcp.candidate.pivot)}. Two independent confirmations.</span></span>
              : <span className="mt-1 flex items-start gap-2"><FilterIcon state="na" /><span className="text-muted-foreground">{vcp.note}{row.setupType === "A" ? " A Type A base never matches: the VCP scanner needs an uptrend." : ""}</span></span>}
          </div>
        </Panel>
      </div>
    </div>
  );
}
