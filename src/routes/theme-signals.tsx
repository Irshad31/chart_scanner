import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { Check, ChevronRight, LoaderCircle, Minus, Newspaper, RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppFooter, AppHeader, AppMain } from "@/components/AppShell";
import { Field, Note, Progress, SearchBox, Segmented as Seg, Toolbar, ToolbarRow } from "@/components/controls";
import { DataMenu, useDataSource } from "@/components/DataSource";
import { listSectors, loadSectorStats } from "@/lib/sector-charts/sector.functions";
import { loadThemeSignals } from "@/lib/theme-signals/theme.functions";
import { RULES, type Clue, type StockSignal, type ThemeSignal } from "@/lib/theme-signals/signals";
import { cn } from "@/lib/utils";

const MINS = [3, 5, 8] as const;
const search = z.object({
  min: z.number().int().min(1).max(20).optional().catch(undefined),
  running: z.enum(["show", "hide"]).optional().catch(undefined),
  open: z.string().max(120).optional().catch(undefined),
});
type Search = z.infer<typeof search>;

export const Route = createFileRoute("/theme-signals")({
  validateSearch: search,
  loader: () => listSectors(),
  head: () => ({ meta: [{ title: "Theme signals · NSE Sector Charts" }, { name: "description", content: "Themes showing the early clues of a move: improving earnings, stocks near highs, rising volume and more stocks joining in." }] }),
  component: ThemeSignals,
});

const BATCH = 40, PARALLEL = 2;
const pct = (v: number | null | undefined, d = 1) => (v == null ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null ? "text-muted-foreground" : v >= 0 ? "text-positive" : "text-failed");
const quarterText = (q: string) => new Date(`${q}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
const dateText = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const share = (n: number) => `${Math.round(n * 100)}%`;

// What each clue checks, for header tooltips and the legend.
const RULE_TEXT = {
  earnings: `Stocks whose latest quarter grew sales and net profit ${RULES.growth}%+ year on year (a loss turning into a profit counts). Passes when ${share(RULES.earnPass)}+ of the stocks that reported are improving and the share is higher than the quarter before.`,
  nearHighs: `Stocks within ${RULES.nearDown}% of their 52-week high that have gained ${RULES.nearMaxGain3m}% or less in 3 months. Passes at ${share(RULES.nearPass)}+ of the theme.`,
  volume: `Stocks whose average volume over the last 5 sessions is ${RULES.volX}× or more their 1-year average, while the price moved ${RULES.volFlat}% or less. Passes at ${share(RULES.volPass)}+ of the theme.`,
  joining: `Stocks up over the last 5 sessions. Passes when ${share(RULES.upPass)}+ are up and the theme's median 5-session return beats the index.`,
} as const;

function ThemeSignals() {
  const sectors = Route.useLoaderData();
  const s = Route.useSearch();
  const navigate = useNavigate({ from: "/theme-signals" });
  const set = useCallback((patch: Partial<Search>) => void navigate({ search: prev => ({ ...prev, ...patch }), replace: true, resetScroll: false }), [navigate]);
  const runStats = useServerFn(loadSectorStats), runThemes = useServerFn(loadThemeSignals);
  const [source, setSource] = useDataSource();
  const min = s.min ?? 3, showRunning = (s.running ?? "show") === "show";
  const [q, setQ] = useState("");

  // ---- data: warm the daily 1Y cache in batches (progress bar), then one call for every theme
  const [themes, setThemes] = useState<ThemeSignal[]>([]);
  const [state, setState] = useState<{ phase: "loading" | "working" | "ready" | "error"; done: number; total: number; error?: string; index: string; asOf: string | null; history: boolean; missing: number }>({ phase: "loading", done: 0, total: 0, index: "Nifty 500", asOf: null, history: true, missing: 0 });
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
      // Every theme with 1+ stocks; the minimum is applied here, so changing it needs no reload.
      const r = await runThemes({ data: { exchange: "NSE", source, minStocks: 1 } });
      if (id === gen.current) { setThemes(r.themes); setState(st => ({ ...st, phase: "ready", index: r.index, asOf: r.asOf, history: r.history, missing: r.missing })); }
    } catch (e) {
      if (id === gen.current) setState(st => ({ ...st, phase: "error", error: e instanceof Error ? e.message : "Could not load the themes" }));
    }
  }, [symbols, runStats, runThemes, source]);
  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return themes.filter(t => t.stocks >= min && (!ql || t.theme.toLowerCase().includes(ql) || t.members.some(m => m.symbol.toLowerCase() === ql)));
  }, [themes, min, q]);
  const early = shown.filter(t => !t.running), running = shown.filter(t => t.running);
  const busy = state.phase === "loading" || state.phase === "working";
  const toggle = (theme: string) => set({ open: s.open === theme ? undefined : theme });

  return (
    <div className="min-h-screen">
      <AppHeader page="/theme-signals" />

      <AppMain title="Theme signals">
        <Toolbar label="Filters">
          <ToolbarRow>
            <Field label="Search" className="w-full sm:w-auto"><SearchBox value={q} onChange={setQ} placeholder="Theme, or a stock symbol" label="Search themes" className="sm:w-56" /></Field>
            <Field label="Stocks per theme, at least"><Seg value={MINS.includes(min as (typeof MINS)[number]) ? (min as (typeof MINS)[number]) : null} options={MINS} label="Minimum stocks per theme" render={v => `${v}+`} onChange={v => set({ min: v === 3 ? undefined : v })} /></Field>
            <Field label="Themes that already ran"><Seg value={showRunning ? "show" : "hide"} options={["show", "hide"] as const} label="Themes that already ran" render={v => (v === "show" ? "Show" : "Hide")} onChange={v => set({ running: v === "show" ? undefined : v })} /></Field>
            <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
              <DataMenu source={source} onSource={setSource} />
              <Button size="sm" variant="ghost" onClick={() => void load()} disabled={busy}><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Refresh</Button>
            </div>
          </ToolbarRow>
        </Toolbar>

        {/* Summary */}
        <section aria-label="Summary" className="flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3 xl:flex-row xl:items-center">
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 lg:grid-cols-4 xl:flex xl:gap-x-8">
            <Kpi label="3 or 4 clues" value={early.filter(t => t.score >= 3).length} sub="worth a close look" className="text-positive" />
            <Kpi label="2 clues" value={early.filter(t => t.score === 2).length} sub="building" className="text-primary" />
            <Kpi label="Already running" value={running.length} sub={`3M ${RULES.running}+ pts over ${state.index}`} className="text-watch" />
            <Kpi label="Themes checked" value={shown.length} sub={`${min}+ stocks each`} />
          </div>
          <Note className="whitespace-normal xl:ml-auto xl:max-w-[440px] xl:justify-end xl:text-right">
            {state.phase === "loading" && <><LoaderCircle size={12} className="animate-spin" />Loading daily data · {state.done} of {state.total}</>}
            {state.phase === "working" && <><LoaderCircle size={12} className="animate-spin" />Checking the clues…</>}
            {state.phase === "error" && <span className="flex items-center gap-1 text-failed"><TriangleAlert size={12} />{state.error}</span>}
            {state.phase === "ready" && <>Daily data{state.asOf ? ` to ${dateText(state.asOf)}` : ""}{state.missing > 0 ? ` · ${state.missing} stocks without data` : ""} · ranked by clues passed. A watchlist, not buy signals.</>}
          </Note>
        </section>
        {busy && <Progress done={state.done} total={state.total} />}
        {state.phase === "ready" && !state.history && (
          <p className="flex items-start gap-2 rounded-lg border border-watch/40 bg-watch/10 px-4 py-2.5 text-xs text-foreground">
            <TriangleAlert size={14} className="mt-0.5 shrink-0 text-watch" />
            <span>The earnings clue needs quarterly history, which comes from Screener. Run <b>Sync from Screener</b> (top right) once; until then it shows only the latest quarter and doesn't pass.</span>
          </p>
        )}

        <ThemeTable label="Themes before a move" rows={early} index={state.index} open={s.open} onToggle={toggle} busy={busy}
          empty={q ? `No theme matches “${q}”.` : "No themes to show yet."} />

        {showRunning && running.length > 0 && <>
          <div className="flex flex-col gap-0.5 px-1 pt-2">
            <h2 className="text-sm font-semibold">Already running</h2>
            <p className="text-xs text-muted-foreground">These themes have beaten {state.index} by {RULES.running}+ points over 3 months. The early clues matter less once a move is under way.</p>
          </div>
          <ThemeTable label="Themes already running" rows={running} index={state.index} open={s.open} onToggle={toggle} busy={false} empty="" />
        </>}

        <section aria-label="How the clues are checked" className="grid gap-3 rounded-lg border border-border bg-card px-4 py-3 text-xs text-muted-foreground sm:grid-cols-2 xl:grid-cols-5">
          <Legend n={1} title="Earnings improving">{RULE_TEXT.earnings}</Legend>
          <Legend n={2} title="Near highs, small gain">{RULE_TEXT.nearHighs}</Legend>
          <Legend n={3} title="Volume before price">{RULE_TEXT.volume}</Legend>
          <Legend n={4} title="Joining in">{RULE_TEXT.joining}</Legend>
          <Legend n={5} title="Trigger">Policy news, a commodity move, a big order: none of this shows in price data. “Check the news” marks themes moving while median sales growth is under {RULES.newsSales}%, so the move isn't coming from earnings.</Legend>
        </section>
      </AppMain>
      <AppFooter>Bars: {source === "zerodha" ? "Zerodha (Kite Connect)" : "Yahoo Finance (.NS tickers)"}. Quarterly sales and net profit: Screener, saved at each sync. Data can be delayed. Not financial advice.</AppFooter>
    </div>
  );
}

function ThemeTable({ label, rows, index, open, onToggle, busy, empty }: {
  label: string; rows: ThemeSignal[]; index: string; open: string | undefined; onToggle: (theme: string) => void; busy: boolean; empty: string;
}) {
  const idx = index === "Nifty 500" ? "N500" : index;
  return (
    <section aria-label={label} className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="thin-scrollbar overflow-x-auto">
        <table className="w-full min-w-[980px] text-xs">
          <thead className="bg-muted text-[11px] text-muted-foreground [&_th]:whitespace-nowrap [&_th]:px-3 [&_th]:py-2">
            <tr>
              <th className="sticky left-0 z-10 bg-muted">Theme</th>
              <th title="Clues 1–4 passed">Clues</th>
              <th title={RULE_TEXT.earnings}>1 · Earnings improving</th>
              <th title={RULE_TEXT.nearHighs}>2 · Near highs, small gain</th>
              <th title={RULE_TEXT.volume}>3 · Volume before price</th>
              <th title={RULE_TEXT.joining}>4 · Joining in (1W)</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(t => {
              const isOpen = open === t.theme;
              return (
                <Fragment key={t.theme}>
                  <tr onClick={() => onToggle(t.theme)} aria-expanded={isOpen} className="group cursor-pointer border-t border-border align-top hover:bg-accent">
                    <td className="sticky left-0 z-10 bg-card px-3 py-2.5 group-hover:bg-accent">
                      <div className="flex items-start gap-1.5">
                        <ChevronRight size={14} className={cn("mt-px shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-90")} />
                        <div className="min-w-0">
                          <div className="max-w-[170px] truncate font-medium sm:max-w-[240px]" title={t.theme}>{t.theme}</div>
                          <div className="text-[11px] text-muted-foreground">{t.stocks} stocks</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5"><Score n={t.score} /></td>
                    <td className="px-3 py-2.5"><EarningsCell t={t} /></td>
                    <td className="px-3 py-2.5"><ClueCell c={t.nearHighs} need={RULES.nearPass}>{t.nearHighs.medianDown == null ? "–" : <>median {t.nearHighs.medianDown < 0.05 ? "at high" : `−${t.nearHighs.medianDown.toFixed(1)}%`} · 3M {pct(t.nearHighs.median3m, 0)}</>}</ClueCell></td>
                    <td className="px-3 py-2.5"><ClueCell c={t.volume} need={RULES.volPass}>median {t.volume.medianVolX == null ? "–" : `${t.volume.medianVolX.toFixed(2)}×`} the 1Y average</ClueCell></td>
                    <td className="px-3 py-2.5"><ClueCell c={t.joining} need={RULES.upPass} unit="up">median <span className={tone(t.joining.median1w)}>{pct(t.joining.median1w)}</span> vs {idx} <span className={tone(t.joining.index1w)}>{pct(t.joining.index1w)}</span></ClueCell></td>
                    <td className="px-3 py-2.5"><Notes t={t} idx={idx} /></td>
                  </tr>
                  {isOpen && <tr className="border-t border-border bg-muted/40"><td colSpan={7} className="p-0"><Members t={t} /></td></tr>}
                </Fragment>
              );
            })}
            {!rows.length && empty && (
              <tr><td colSpan={7} className="px-3 py-10 text-center text-muted-foreground">
                {busy ? <span className="inline-flex items-center gap-2"><LoaderCircle size={14} className="animate-spin" />Working out the clues…</span> : empty}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Four dots, one per data clue, filled when it passes. */
function Score({ n }: { n: number }) {
  return (
    <span className="flex items-center gap-2" title={`${n} of 4 clues`}>
      <span className="flex gap-1">{[0, 1, 2, 3].map(i => <i key={i} className={cn("block size-2 rounded-full", i < n ? (n >= 3 ? "bg-positive" : "bg-primary") : "bg-border")} />)}</span>
      <b className="font-mono">{n}</b>
    </span>
  );
}

/** Pass mark, count, a bar with a tick at the pass line, and a detail line. */
function ClueCell({ c, need, unit, children }: { c: Clue; need: number; unit?: string; children: ReactNode }) {
  const f = c.of ? c.hit / c.of : 0;
  return (
    <div className="flex min-w-[150px] flex-col gap-1">
      <span className="flex items-center gap-1.5">
        {c.pass ? <Check size={13} className="shrink-0 text-positive" aria-label="Passes" /> : <Minus size={13} className="shrink-0 text-muted-foreground/60" aria-label="Doesn't pass" />}
        <b className={cn("font-mono", c.pass && "text-positive")}>{c.hit}/{c.of}</b>
        <span className="text-muted-foreground">{unit ? `${unit} · ` : ""}{c.of ? share(f) : "–"}</span>
      </span>
      <span className="relative h-1 w-full max-w-[140px] rounded-full bg-muted">
        <i className={cn("absolute inset-y-0 left-0 rounded-full", c.pass ? "bg-positive" : "bg-primary/50")} style={{ width: `${f * 100}%` }} />
        <i className="absolute -inset-y-0.5 w-px bg-foreground/40" style={{ left: `${need * 100}%` }} title={`Passes at ${share(need)}`} />
      </span>
      <span className="whitespace-nowrap text-[11px] text-muted-foreground">{children}</span>
    </div>
  );
}

function EarningsCell({ t }: { t: ThemeSignal }) {
  const e = t.earnings;
  if (!e.history) return <ClueCell c={e} need={RULES.earnPass}>latest quarter only · sync for history</ClueCell>;
  return (
    <ClueCell c={e} need={RULES.earnPass}>
      <span title="Improving stocks of those that reported, for each of the last 4 quarters">
        {e.byQuarter.map((x, i) => (
          <Fragment key={x.q}>
            {i > 0 && <span className="text-muted-foreground/60"> → </span>}
            <span className={cn(x.q === e.quarter && "font-semibold text-foreground")}>{x.hit}/{x.of}</span>
          </Fragment>
        ))}
        {e.quarter && <span> · {quarterText(e.quarter)}</span>}
      </span>
    </ClueCell>
  );
}

function Notes({ t, idx }: { t: ThemeSignal; idx: string }) {
  const lag = [t.joining.lag1m && "1M", t.joining.lag3m && "3M"].filter(Boolean).join(" & ");
  return (
    <div className="flex max-w-[220px] flex-wrap gap-1">
      {t.checkNews && <Chip className="bg-watch/15 text-watch" title={`Moving while median sales growth is under ${RULES.newsSales}%: probably news-driven. Check what set it off before trusting it.`}><Newspaper size={11} />Check the news</Chip>}
      {lag && <Chip className="bg-muted text-muted-foreground" title={`The theme's median stock lagged ${idx} over ${lag}`}>Lagged {idx} {lag}</Chip>}
      {t.rs3m != null && <Chip className={cn("bg-muted", tone(t.rs3m))} title={`Equal-weight 3-month return ${pct(t.r3m)} minus ${idx}'s`}>3M vs {idx} {pct(t.rs3m, 0)}</Chip>}
    </div>
  );
}

function Chip({ children, className, title }: { children: ReactNode; className?: string; title?: string }) {
  return <span title={title} className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium", className)}>{children}</span>;
}

/** The theme's stocks with the figures behind each clue; cells that meet a clue are green. */
function Members({ t }: { t: ThemeSignal }) {
  const list = [...t.members].sort((a, b) => (b.r1w ?? -Infinity) - (a.r1w ?? -Infinity) || a.symbol.localeCompare(b.symbol));
  const growth = (v: number | null) => <span className={cn(v != null && v >= RULES.growth ? "text-positive" : v != null && v < 0 ? "text-failed" : "")}>{pct(v, 0)}</span>;
  const good = (on: boolean) => (on ? "bg-positive/10 text-positive" : "");
  return (
    <div className="flex flex-col gap-2 px-3 py-3 sm:pl-9">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-muted-foreground">{t.stocks} stocks, sorted by 1-week return. Green cells meet a clue.</span>
        <Link to="/sector-charts" search={{ sector: t.theme, tf: "1d", period: "1Y" }} className="text-xs font-medium text-primary hover:underline">Open charts for {t.theme}</Link>
      </div>
      <table className="w-full min-w-[760px] text-xs">
        <thead className="text-[11px] text-muted-foreground [&_th]:whitespace-nowrap [&_th]:px-2 [&_th]:py-1 [&_th]:font-medium">
          <tr>
            <th>Stock</th><th className="text-right">Sales YoY</th><th className="text-right">Profit YoY</th><th>Last 4 quarters</th>
            <th className="text-right">From 52W high</th><th className="text-right">3M</th><th className="text-right">Volume ×</th><th className="text-right">1W</th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {list.map((m: StockSignal) => (
            <tr key={m.symbol} className="border-t border-border/60">
              <td className="px-2 py-1.5 font-sans"><b className="font-mono">{m.symbol}</b> <span className="text-[11px] text-muted-foreground">{m.name}</span></td>
              <td className="px-2 py-1.5 text-right">{growth(m.salesYoY)}</td>
              <td className="px-2 py-1.5 text-right">{growth(m.patYoY)}</td>
              <td className="px-2 py-1.5"><QuarterDots m={m} /></td>
              <td className={cn("px-2 py-1.5 text-right", good(m.near))}>{m.down == null ? "–" : m.down < 0.05 ? "at high" : `−${m.down.toFixed(1)}%`}</td>
              <td className={cn("px-2 py-1.5 text-right", tone(m.r3m))}>{pct(m.r3m)}</td>
              <td className={cn("px-2 py-1.5 text-right", good(m.volume))}>{m.volX == null ? "–" : `${m.volX.toFixed(2)}×`}</td>
              <td className={cn("px-2 py-1.5 text-right", tone(m.r1w))}>{pct(m.r1w)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One square per recent quarter: green = improving, grey = not, faint = no figure. */
function QuarterDots({ m }: { m: StockSignal }) {
  const last = m.quarterly.slice(-4);
  if (!last.length) return <span className="font-sans text-[11px] text-muted-foreground">–</span>;
  return (
    <span className="flex gap-1">
      {last.map(x => (
        <i key={x.q} title={`${quarterText(x.q)}: sales ${pct(x.salesYoY, 0)}, profit ${pct(x.patYoY, 0)}`}
          className={cn("block size-2.5 rounded-sm", x.improving ? "bg-positive" : x.improving === false ? "bg-muted-foreground/30" : "bg-border")} />
      ))}
    </span>
  );
}

function Legend({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="font-medium text-foreground">{n} · {title}</span>
      <span>{children}</span>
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
