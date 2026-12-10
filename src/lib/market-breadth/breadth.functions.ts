import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { computeBreadth, type Breadth } from "./breadth";
import { downloadBhav, markHolidays, listedEquities, missingDays, readBhavDays, segmentMembers, SEGMENTS, weekdaysBack, type DayCols } from "./nse-files";

// Shown from 1 Jan 2019 (DISPLAY_FROM) with a year of history before it (200 DMA, 50 EMA warm-up, 52-week window).
const DATA_FROM = Date.UTC(2018, 0, 1);
const calendarDays = () => Math.ceil((Date.now() + 5.5 * 3600_000 - DATA_FROM) / 86_400_000);
export const UNIVERSES = ["all", "main", "sme"] as const;
export type Universe = (typeof UNIVERSES)[number];
export const BREADTH_BENCH = { "50": { symbol: "^NSEI", name: "Nifty 50" }, "500": { symbol: "^CRSLDX", name: "Nifty 500" } } as const;

/** Days still to download (none once the cache is warm; one a day after that). */
export const breadthPlan = createServerFn({ method: "GET" }).handler(async () => {
  const all = weekdaysBack(calendarDays());
  return { missing: await missingDays(all), total: all.length };
});

/** Downloads up to 25 days of bhavcopy (the page calls this in batches for a progress bar). */
export const fetchBhavDays = createServerFn({ method: "POST" })
  .inputValidator((input: { days: string[] }) => z.object({ days: z.array(z.string().regex(/^\d{8}$/)).min(1).max(25) }).parse(input))
  .handler(async ({ data }) => {
    const res = { ok: 0, holiday: 0, pending: 0, failed: 0 }, absent: string[] = [];
    let next = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < data.days.length) { const d = data.days[next++]!, r = await downloadBhav(d); if (r === "absent") absent.push(d); else res[r]++; }
    }));
    // refused days are holidays only if NSE is not blocking us right now; otherwise retried next time
    if (await markHolidays(absent)) res.holiday += absent.length; else res.failed += absent.length;
    return res;
  });

// Benchmark index daily closes for the whole window since 2019 (Yahoo Finance, 10-year range), by IST date; kept 10 minutes.
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const idxCache = new Map<string, { at: number; closes: Map<string, number> }>();
async function indexCloses(symbol: string) {
  const hit = idxCache.get(symbol);
  if (hit && Date.now() - hit.at < 600_000) return hit.closes;
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=10y&interval=1d`, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`Yahoo ${res.status}`);
    const r = ((await res.json()) as { chart?: { result?: Array<{ timestamp?: number[]; indicators?: { quote?: Array<{ close?: Array<number | null> }> } }> } }).chart?.result?.[0];
    const t = r?.timestamp ?? [], c = r?.indicators?.quote?.[0]?.close ?? [], IST = 5.5 * 3600, closes = new Map<string, number>();
    t.forEach((s, i) => { const v = c[i]; if (v != null) closes.set(new Date((s + IST) * 1000).toISOString().slice(0, 10), v); });
    idxCache.set(symbol, { at: Date.now(), closes });
    return closes;
  } finally { clearTimeout(timer); }
}

// Parsed days stay in memory between requests; re-read when new days arrive.
let memo: { key: string; days: DayCols[]; results: Map<string, Breadth> } | null = null;
async function loadDays() {
  const all = weekdaysBack(calendarDays()), missing = new Set(await missingDays(all)), have = all.filter(d => !missing.has(d));
  const key = `${have.length}|${have.at(-1)}`;
  if (memo?.key !== key) memo = { key, days: await readBhavDays(have), results: new Map() };
  return memo;
}

export type BreadthResult = Breadth & {
  universe: Universe; sizes: Record<Universe, number>; traded: number; asOf: string | null;
  bench: { name: string; closes: Array<number | null> };
  sessions: number; // trading days on disk (history behind the moving averages)
};

export const loadBreadth = createServerFn({ method: "POST" })
  .inputValidator((input: { universe?: string; bench?: string }) =>
    z.object({ universe: z.enum(UNIVERSES).default("all"), bench: z.enum(["50", "500"]).default("500") }).parse(input))
  .handler(async ({ data }): Promise<BreadthResult> => {
    const [m, listed, segments] = await Promise.all([loadDays(), listedEquities(), segmentMembers()]);
    const days = m.days;
    if (days.length < 30) throw new Error("Not enough NSE bhavcopy history on disk yet. Refresh to download it.");
    const sizes = { all: listed.length, main: listed.filter(s => s.board === "main").length, sme: listed.filter(s => s.board === "sme").length };
    const universe = new Set(listed.filter(s => data.universe === "all" || s.board === data.universe).map(s => s.symbol));
    // same days + universe → same numbers: computed once per new bhavcopy
    const rkey = `${data.universe}|${listed.length}|${segments.size}`;
    let b = m.results.get(rkey);
    if (!b) { b = computeBreadth(days, universe, data.universe === "sme" ? new Map() : segments, SEGMENTS.map(s => ({ key: s.key, label: s.label }))); m.results.set(rkey, b); }
    // benchmark closes on the same dates (blank where the index has no bar)
    const bm = BREADTH_BENCH[data.bench];
    let closes: Array<number | null> = b.dates.map(() => null);
    try {
      const byDay = await indexCloses(bm.symbol);
      closes = b.dates.map(d => byDay.get(d) ?? null);
    } catch { /* index line left empty */ }
    const last = b.dates.length - 1;
    return { ...b, universe: data.universe, sizes, traded: last >= 0 ? b.adv[last]! + b.dec[last]! + b.unch[last]! : 0, asOf: b.dates.at(-1) ?? null, bench: { name: bm.name, closes }, sessions: days.length };
  });

