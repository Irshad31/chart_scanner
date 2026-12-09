import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { cachedCandles, loadAll } from "@/lib/base-scanner/scan.functions";
import { scannerStocks } from "@/lib/base-scanner/stocks";
import type { Candle, RawStock } from "@/lib/base-scanner/types";
import { fetchBars } from "@/lib/base-scanner/yahoo";
import { minuteBars, minuteSession } from "@/lib/vcp/vcp.functions";
import { DAILY, scanStage2, stageSeries, type Bar, type TfResult } from "./stage2";
import { INTRADAY_TFS, STAGE2_TFS, type Stage2Bar, type Stage2Chart, type Stage2Result, type Stage2Row, type Stage2Stock, type Stage2Tf } from "./types";

// Service wrapper (spec Section 3.2) over the existing data layer.
// - 1, 5 and 30 min: the same Yahoo 1-minute bars as the VCP page (one download feeds both). Per stock and
//   target session: bars = the target day, the previous session and two more (base lookback and MA warm-up),
//   winStart = previous session 09:15 IST, focusStart = target day 09:15 IST. Older sessions fetch that
//   week's 1-minute bars once.
// - 1 day: the Base scanner's daily bars (~270 sessions) up to the target session, DAILY settings; turns
//   from the last 60 sessions, events that complete (or are still open) in the last 5.

const IST = 19800, NEED = 3; // sessions before the target
const D_WIN = 60, D_FOCUS = 5; // daily: turns from the last 60 sessions, completing in the last 5
const D_CHART = 200; // daily chart: last 200 sessions
const toTs = (date: string) => Date.parse(`${date.replace(" ", "T")}:00+05:30`) / 1000;
const toBars = (c: Candle[]): Bar[] => c.map(b => [toTs(b.date), b.open, b.high, b.low, b.close, b.volume]);
const istDate = (ts: number) => new Date((ts + IST) * 1000).toISOString().slice(0, 16).replace("T", " ");
const at915 = (d: string) => Date.parse(`${d}T09:15:00+05:30`) / 1000;
const dayOf = (c: Candle) => c.date.slice(0, 10);
const sym = z.string().trim().min(1).max(60).regex(/^[A-Z0-9.&^-]+$/);

/** The target day and up to NEED sessions before it. */
function window(s: RawStock, session: string) {
  const days = [...new Set(s.candles.map(dayOf))], k = days.indexOf(session);
  if (k < 1) return null;
  const keep = new Set(days.slice(Math.max(0, k - NEED), k + 1));
  return { days, k, candles: s.candles.filter(b => keep.has(dayOf(b))) };
}

/** Daily times carry no clock time worth showing: "12/04 09:15" -> "12/04". */
const dayOnly = (t: string) => t.slice(0, 5);
const dayOnlyMaybe = (t: string | null) => (t == null ? null : dayOnly(t));

/** The daily scan of one stock up to the target session, relabelled tf 375 with date-only times. */
function scanDaily(candles: Candle[], session: string): TfResult | null {
  const c = candles.filter(b => dayOf(b) <= session);
  const days = c.map(dayOf), k = days.length - 1;
  if (k < 30) return null;
  const r = scanStage2(toBars(c), { ...DAILY, winStart: at915(days[Math.max(0, k - D_WIN)]!), focusStart: at915(days[Math.max(0, k - D_FOCUS + 1)]!) })[0]!;
  return {
    ...r, tf: 375,
    current: { ...r.current, time: dayOnly(r.current.time) },
    timeline: r.timeline.map(t => ({ ...t, from: dayOnly(t.from), to: dayOnly(t.to) })),
    top: r.top.map(e => ({ ...e, turnTime: dayOnly(e.turnTime), baseStart: dayOnly(e.baseStart), priceBreakTime: dayOnlyMaybe(e.priceBreakTime), breakoutTime: dayOnlyMaybe(e.breakoutTime), failedTime: dayOnlyMaybe(e.failedTime) })),
  };
}

// Daily bars barely move intraday: keep the last download 30 minutes unless the page asks for fresh data.
let daily: { at: number; bySymbol: Map<string, Candle[]> } | null = null;
async function dailyBars(refresh: boolean) {
  if (!refresh && daily && Date.now() - daily.at < 30 * 60_000) return daily;
  const d1 = await loadAll("1d", refresh);
  daily = { at: d1.at, bySymbol: new Map(d1.stocks.map(s => [s.symbol, s.candles])) };
  return daily;
}

const scans = new Map<string, Stage2Result>();
// The same scan asked for while one runs (two tabs, a quick Refresh) waits for the first instead of downloading again.
const running = new Map<string, Promise<Stage2Result>>();

export const runStage2 = createServerFn({ method: "GET" })
  .inputValidator((input: { sessionOffset?: number; refresh?: boolean } | undefined) =>
    z.object({ sessionOffset: z.number().int().min(0).max(5).default(0), refresh: z.boolean().default(false) }).default({}).parse(input))
  .handler(({ data }): Promise<Stage2Result> => {
    const k = `${data.sessionOffset}|${data.refresh}`, busy = running.get(k) ?? (data.refresh ? running.get(`${data.sessionOffset}|false`) : undefined);
    if (busy) return busy;
    const job = scanSession(data.sessionOffset, data.refresh).finally(() => running.delete(k));
    running.set(k, job);
    return job;
  });

async function scanSession(sessionOffset: number, refresh: boolean): Promise<Stage2Result> {
  const [{ sessions, session, m1 }, d1] = await Promise.all([minuteSession(sessionOffset, refresh, NEED), dailyBars(refresh)]);
  const key = `${m1.at}|${d1.at}|${session}`, hit = scans.get(key);
  if (hit) return hit;
  const rows: Stage2Row[] = [], stocks: Stage2Stock[] = [];
  let scanned = 0;
  for (const [i, s] of m1.stocks.entries()) {
    if (i % 20 === 19) await new Promise(r => setTimeout(r, 0)); // let other requests run in between
    const w = window(s, session);
    if (!w || !w.candles.length) continue;
    scanned++;
    const res = scanStage2(toBars(w.candles), { winStart: at915(w.days[w.k - 1]!), focusStart: at915(session), tfs: [...INTRADAY_TFS] });
    const d = d1.bySymbol.get(s.symbol), dr = d?.length ? scanDaily(d, session) : null;
    if (dr) res.push(dr);
    for (const r of res) for (const e of r.top) rows.push({ ...e, id: `${s.symbol}|${r.tf}|${e.turnTs}`, symbol: s.symbol, name: s.name, sector: s.sector, tf: r.tf as Stage2Tf, session });
    const today = s.candles.filter(b => dayOf(b) === session), prev = s.candles.filter(b => dayOf(b) === w.days[w.k - 1]);
    const by = (tf: Stage2Tf) => res.find(r => r.tf === tf);
    if (today.length && prev.length) stocks.push({
      symbol: s.symbol, name: s.name, sector: s.sector, price: today.at(-1)!.close,
      changePct: Number(((today.at(-1)!.close / prev.at(-1)!.close - 1) * 100).toFixed(2)),
      stage: Object.fromEntries(STAGE2_TFS.map(tf => [tf, by(tf)?.current.stage ?? 0])) as Stage2Stock["stage"],
      timeline: Object.fromEntries(STAGE2_TFS.map(tf => [tf, by(tf)?.timeline ?? []])) as Stage2Stock["timeline"],
    });
  }
  const asOf = m1.stocks.reduce((a, s) => { const l = s.candles.filter(b => dayOf(b) === session).at(-1)?.date ?? ""; return l > a ? l : a; }, "");
  const result: Stage2Result = { session, sessions, asOf, rows: rows.sort((a, b) => b.score - a.score), stocks, scanned, requested: scannerStocks().length, generatedAt: new Date().toISOString() };
  scans.set(key, result);
  if (scans.size > 8) scans.delete(scans.keys().next().value!);
  return result;
}

const bar = (b: Bar, ma: ReadonlyArray<number | null | undefined>, st: readonly number[], i: number, lb: number, date: string): Stage2Bar => {
  const m = ma[i] ?? null, m0 = i >= lb ? ma[i - lb] ?? null : null;
  return { date, ts: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5], ma: m != null ? +m.toFixed(2) : null, rising: m != null && m0 != null ? m > m0 : null, stage: st[i] as Stage2Bar["stage"] };
};

/** One stock's review chart, with the MA, its slope and the stage per bar, computed on the same history the
 *  scan used so the stages match: 1 and 5 min = the target session and the one before; 30 min = the four
 *  sessions the scan reads; 1 day = the last 200 sessions. */
export const loadStage2Chart = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; tf: number; session: string }) =>
    z.object({ symbol: sym, tf: z.union([z.literal(1), z.literal(5), z.literal(30), z.literal(375)]), session: z.string().max(10) }).parse(input))
  .handler(async ({ data }): Promise<Stage2Chart> => {
    const empty = { symbol: data.symbol, tf: data.tf, session: data.session, bars: [] };
    if (data.tf === 375) {
      const all = daily?.bySymbol.get(data.symbol) ?? cachedCandles("1d", data.symbol) ?? (await fetchBars(data.symbol, "1d"));
      const c = all.filter(b => dayOf(b) <= data.session);
      if (!c.length) return empty;
      const { B, ma, st, slopeLb } = stageSeries(toBars(c), 1, DAILY);
      return { ...empty, bars: B.slice(-D_CHART).map((b, j) => { const i = B.length - Math.min(D_CHART, B.length) + j; return bar(b, ma, st, i, slopeLb, istDate(b[0]).slice(0, 10)); }) };
    }
    const candles = await minuteBars(data.symbol, data.session, NEED);
    const w = window({ symbol: data.symbol, name: "", sector: "", candles } as RawStock, data.session);
    if (!w) return empty;
    const { B, ma, st, slopeLb } = stageSeries(toBars(w.candles), data.tf);
    const from = data.tf === 30 ? 0 : at915(w.days[w.k - 1]!);
    const bars: Stage2Bar[] = [];
    B.forEach((b, i) => { if (b[0] >= from) bars.push(bar(b, ma, st, i, slopeLb, istDate(b[0]))); });
    return { ...empty, bars };
  });
