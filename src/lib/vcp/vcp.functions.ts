import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { cachedCandles, loadAll } from "@/lib/base-scanner/scan.functions";
import { scannerStocks } from "@/lib/base-scanner/stocks";
import type { Candle, RawStock } from "@/lib/base-scanner/types";
import { fetchBars, fetchUniverse } from "@/lib/base-scanner/yahoo";
import { cachedLong, loadLong } from "@/lib/breakout/bases.functions";
import { VCP_SIDES, type VcpBar, type VcpChart, type VcpResult, type VcpRow, type VcpSide, type VcpTf } from "./types";
import { aggregate, scanVCP, type Bar } from "./vcp";
import { HIGHER, scanHigher, type HigherTf } from "./higher";
import { scanVCPShort } from "./short";

// Service wrapper (spec Section 3.2) over the existing data layer. Every scan runs twice: long
// (the spec) and short (the same pattern upside down, ./short.ts). Two scan groups, so the
// quick one shows first:
// - intraday (1/5/10 min, the spec): the Base scanner's Yahoo 1-minute downloads (about 4–5
//   sessions). Per stock and target session: bars = target day + the previous session (base
//   window) + one more (trend warm-up), winStart = previous session 09:15 IST, focusStart =
//   target day 09:15 IST.
// - higher (30 min, 1 hr, daily; this app's settings in ./higher.ts): the Base breakouts page's
//   59-day 5-minute download for 30/60, and the Base scanner's daily bars (~270 sessions).

const IST = 19800;
const toTs = (date: string) => Date.parse(`${date.replace(" ", "T")}:00+05:30`) / 1000;
const toBars = (c: Candle[]): Bar[] => c.map(b => [toTs(b.date), b.open, b.high, b.low, b.close, b.volume]);
const istDate = (ts: number) => new Date((ts + IST) * 1000).toISOString().slice(0, 16).replace("T", " ");
const at915 = (d: string) => Date.parse(`${d}T09:15:00+05:30`) / 1000;
const dayOf = (c: Candle) => c.date.slice(0, 10);
const sym = z.string().trim().min(1).max(60).regex(/^[A-Z0-9.&^-]+$/);

type Group = "intraday" | "higher";
// Scans take a few seconds (higher: tens of seconds) over the whole list: keep the last one per download, group and session.
const scans = new Map<string, VcpResult>();

/** A row id unique within one scan (the page keys rows and selection by it). Two candidates can share a base start,
 *  e.g. an unclean pattern and the clean one kept beside it, so the id also has the last contraction's times, and a
 *  counter if two still match. */
function rowIds() {
  const seen = new Map<string, number>();
  return (symbol: string, side: VcpSide, tf: number, c: { startTs: number; contractions: Array<{ highTs: number; lowTs: number }> }) => {
    const last = c.contractions.at(-1), key = `${symbol}|${side}|${tf}|${c.startTs}|${last?.highTs ?? 0}-${last?.lowTs ?? 0}`;
    const n = (seen.get(key) ?? 0) + 1; seen.set(key, n);
    return n === 1 ? key : `${key}#${n}`;
  };
}

function quote(s: RawStock, session: string, prevDay: string | undefined) {
  const today = s.candles.filter(b => dayOf(b) === session), prev = s.candles.filter(b => dayOf(b) === prevDay);
  return today.length && prev.length ? { symbol: s.symbol, price: today.at(-1)!.close, changePct: Number(((today.at(-1)!.close / prev.at(-1)!.close - 1) * 100).toFixed(2)) } : null;
}
const lastDate = (list: RawStock[], session: string) => list.reduce((a, s) => { const l = s.candles.filter(b => dayOf(b) === session).at(-1)?.date ?? ""; return l > a ? l : a; }, "");

export const runVcp = createServerFn({ method: "GET" })
  .inputValidator((input: { sessionOffset?: number; refresh?: boolean; group?: Group } | undefined) =>
    z.object({ sessionOffset: z.number().int().min(0).max(5).default(0), refresh: z.boolean().default(false), group: z.enum(["intraday", "higher"]).default("intraday") }).default({}).parse(input))
  .handler(async ({ data }): Promise<VcpResult> => data.group === "higher" ? scanHigherGroup(data.sessionOffset, data.refresh) : scanIntraday(data.sessionOffset, data.refresh));

// The last 6 trading days can be picked. The Base scanner's 1-minute download covers ~5 sessions, and a
// target day needs the two before it, so for the older days that week's 1-minute bars are fetched once
// (Yahoo keeps 1-minute data ~30 days and serves 7 days a request) and kept.
const SESSIONS = 6;
type Week = { at: number; stocks: RawStock[] };
const weeks = new Map<string, Week>();
async function loadWeek(date: string, force: boolean): Promise<Week> {
  const hit = weeks.get(date);
  if (!force && hit) return hit;
  const stocks = (await fetchUniverse(scannerStocks(), "1m", 7, at915(date) + 7 * 3600)) // window ends 16:15 IST on the date
    .map(s => ({ ...s, candles: s.candles.filter(b => dayOf(b) <= date) })) // Yahoo may append today's bars
    .filter(s => s.candles.length);
  const week = { at: Date.now(), stocks };
  weeks.set(date, week);
  if (weeks.size > SESSIONS) weeks.delete(weeks.keys().next().value!);
  return week;
}

/** The last 6 trading days, the one picked (offset 0 = latest) and 1-minute bars for the whole list with at least
 *  `need` sessions before it: the latest download if it reaches back far enough, else that week's (shared with Stage 2). */
export async function minuteSession(offset: number, refresh: boolean, need = 2) {
  const [latest, d1] = await Promise.all([loadAll("1m", refresh), loadAll("1d", refresh)]);
  const minuteDays = [...new Set(latest.stocks.flatMap(s => s.candles.map(dayOf)))].sort();
  const tradingDays = [...new Set([...minuteDays, ...d1.stocks.flatMap(s => s.candles.slice(-SESSIONS - 2).map(dayOf))])].sort();
  const sessions = tradingDays.slice(-SESSIONS);
  const session = sessions[Math.max(0, sessions.length - 1 - offset)] ?? "";
  const m1: { at: number; stocks: RawStock[] } = minuteDays.indexOf(session) >= need ? latest : await loadWeek(session, refresh);
  return { sessions, session, m1 };
}

async function scanIntraday(offset: number, refresh: boolean): Promise<VcpResult> {
  const { sessions, session, m1 } = await minuteSession(offset, refresh);
  const key = `intraday|${m1.at}|${session}`, hit = scans.get(key);
  if (hit) return hit;
  const rows: VcpRow[] = [], stocks: VcpResult["stocks"] = [], rowId = rowIds();
  let scanned = 0;
  for (const s of m1.stocks) {
    const days = [...new Set(s.candles.map(dayOf))], k = days.indexOf(session);
    if (k < 2) continue;
    const keep = new Set(days.slice(k - 2, k + 1)), bars = toBars(s.candles.filter(b => keep.has(dayOf(b))));
    if (!bars.length) continue;
    scanned++;
    const q = quote(s, session, days[k - 1]);
    if (q) stocks.push(q);
    for (const side of VCP_SIDES)
      for (const r of (side === "short" ? scanVCPShort : scanVCP)(bars, { winStart: at915(days[k - 1]!), focusStart: at915(session), clean: true }))
        for (const c of r.top) rows.push({ ...c, id: rowId(s.symbol, side, r.tf, c), side, symbol: s.symbol, name: s.name, sector: s.sector, tf: r.tf as VcpTf, session });
  }
  return remember(key, `intraday|${m1.at}|`, { session, sessions, asOf: lastDate(m1.stocks, session), rows: rows.sort((a, b) => b.score - a.score), stocks, scanned, requested: scannerStocks().length, generatedAt: new Date().toISOString() });
}

async function scanHigherGroup(offset: number, refresh: boolean): Promise<VcpResult> {
  const [L, d1] = await Promise.all([loadLong(refresh), loadAll("1d", refresh)]);
  // Same session list as the intraday group (the latest few days), so one Session choice drives both.
  const all = [...new Set(L.stocks.flatMap(s => s.candles.map(dayOf)))].sort();
  const sessions = all.slice(Math.max(HIGHER[30].focusSessions, HIGHER[60].focusSessions) + 2);
  const session = sessions[Math.max(0, sessions.length - 1 - offset)] ?? "";
  const key = `higher|${L.at}|${d1.at}|${session}`, hit = scans.get(key) ?? running.get(key);
  if (hit) return hit;
  const job = higherScan(L, d1, sessions, session, key).finally(() => running.delete(key));
  running.set(key, job);
  return job;
}

// The same scan asked for twice while it runs (two tabs, a quick Refresh) waits for the first.
const running = new Map<string, Promise<VcpResult>>();

async function higherScan(L: Awaited<ReturnType<typeof loadLong>>, d1: Awaited<ReturnType<typeof loadAll>>, sessions: string[], session: string, key: string): Promise<VcpResult> {
  const daily = new Map(d1.stocks.map(s => [s.symbol, s.candles]));
  const rows: VcpRow[] = [], stocks: VcpResult["stocks"] = [], rowId = rowIds();
  let scanned = 0;
  const push = (s: RawStock, tf: HigherTf, run: (side: VcpSide) => ReturnType<typeof scanHigher>) => {
    for (const side of VCP_SIDES) for (const c of run(side)?.top ?? []) rows.push({ ...c, id: rowId(s.symbol, side, tf, c), side, symbol: s.symbol, name: s.name, sector: s.sector, tf, session });
  };
  for (const [i, s] of L.stocks.entries()) {
    if (i % 10 === 9) await new Promise(r => setTimeout(r, 0)); // a few seconds of work: let other requests (the 1/5/10-min scan) run in between
    const days = [...new Set(s.candles.map(dayOf))], k = days.indexOf(session);
    if (k < 2) continue;
    scanned++;
    const q = quote(s, session, days[k - 1]);
    if (q) stocks.push(q);
    const from = days[Math.max(0, k - Math.max(HIGHER[30].dataSessions, HIGHER[60].dataSessions))]!; // only the history the 30/60-min scans use
    const bars = toBars(s.candles.filter(b => { const d = dayOf(b); return d >= from && d <= session; }));
    push(s, 30, side => scanHigher(bars, 30, session, side));
    push(s, 60, side => scanHigher(bars, 60, session, side));
    const d = daily.get(s.symbol);
    if (d?.length) { const db = toBars(d.filter(b => dayOf(b) <= session)); push(s, 375, side => scanHigher(db, 375, session, side)); }
  }
  return remember(key, `higher|${L.at}|${d1.at}|`, { session, sessions, asOf: lastDate(L.stocks, session), rows: rows.sort((a, b) => b.score - a.score), stocks, scanned, requested: scannerStocks().length, generatedAt: new Date().toISOString() });
}

function remember(key: string, prefix: string, result: VcpResult) {
  const group = prefix.split("|")[0]!;
  for (const k of scans.keys()) if (k.startsWith(`${group}|`) && !k.startsWith(prefix)) scans.delete(k);
  scans.set(key, result);
  return result;
}

const CHART_SESSIONS: Record<VcpTf, number> = { 1: 2, 5: 2, 10: 2, 30: 10, 60: 20, 375: 200 };

/** One stock's chart: 1/5/10 min = the target session and the one before; 30 min = 10 sessions; 1 hr = 20; daily = 200 days. */
export const loadVcpChart = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; tf: number; session: string }) =>
    z.object({ symbol: sym, tf: z.union([z.literal(1), z.literal(5), z.literal(10), z.literal(30), z.literal(60), z.literal(375)]), session: z.string().max(10) }).parse(input))
  .handler(async ({ data }): Promise<VcpChart> => {
    const tf = data.tf as VcpTf;
    const candles = tf <= 10 ? await minuteBars(data.symbol, data.session)
      : tf === 375 ? cachedCandles("1d", data.symbol) ?? (await fetchBars(data.symbol, "1d"))
      : cachedLong(data.symbol) ?? (await fetchBars(data.symbol, "5m", 59));
    const days = [...new Set(candles.map(dayOf))], k = Math.max(days.indexOf(data.session), 0);
    const keepDays = new Set(days.slice(Math.max(0, k - CHART_SESSIONS[tf] + 1), k + 1));
    const src = toBars(candles.filter(b => keepDays.has(dayOf(b))));
    const bars: VcpBar[] = (tf === 375 ? src : aggregate(src, tf)).map(b => ({ date: istDate(b[0]), ts: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }));
    return { symbol: data.symbol, tf, session: data.session, bars };
  });

/** One stock's 1-minute bars covering the session and `need` sessions before it: the latest download, a fetched week, or a fresh week from Yahoo. */
export async function minuteBars(symbol: string, session: string, need = 1): Promise<Candle[]> {
  const latest = cachedCandles("1m", symbol) ?? (await fetchBars(symbol, "1m"));
  if ([...new Set(latest.map(dayOf))].indexOf(session) >= need) return latest;
  const week = weeks.get(session)?.stocks.find(s => s.symbol === symbol)?.candles;
  if (week) return week;
  return (await fetchBars(symbol, "1m", 7, at915(session) + 7 * 3600)).filter(b => dayOf(b) <= session);
}
