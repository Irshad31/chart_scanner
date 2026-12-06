import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { cachedCandles, loadAll } from "@/lib/base-scanner/scan.functions";
import { scannerStocks } from "@/lib/base-scanner/stocks";
import type { Candle, RawStock } from "@/lib/base-scanner/types";
import { fetchBars, fetchUniverse } from "@/lib/base-scanner/yahoo";
import { stocksVersion } from "@/lib/stock-list";
import { scanVCP, type Bar } from "@/lib/vcp/vcp";
import { bucketBars } from "@/lib/bars/buckets";
import { scanBases, type PresetName } from "./bases";
import type { BaseChart, BaseRow, BaseScanResult, VcpMatch } from "./types";

// Service wrapper (spec Section 3.2) over the existing data layer. Data choices agreed with the
// owner: Yahoo 5-minute bars (about 39 sessions; the scanner only builds 5 and 30-minute buckets,
// which 5-minute input gives exactly), NIFTY SMALLCAP 100 (^CNXSC) as the RS benchmark, no
// circuit-band data (the scanner's band heuristic is used), daily bars for the liquidity filter.

const IST = 19800, LOOKBACK = 59, CACHE_MS = 5 * 60 * 1000;
const PRESETS: PresetName[] = ["swing_30m", "intraday_5m"];
const LIQ: Record<PresetName, { minPrice: number; minTurnoverCr: number }> = { swing_30m: { minPrice: 20, minTurnoverCr: 2 }, intraday_5m: { minPrice: 20, minTurnoverCr: 5 } };
const toTs = (date: string) => Date.parse(`${date.replace(" ", "T")}:00+05:30`) / 1000;
const toBars = (c: Candle[]): Bar[] => c.map(b => [toTs(b.date), b.open, b.high, b.low, b.close, b.volume]);
const istDate = (ts: number) => new Date((ts + IST) * 1000).toISOString().slice(0, 16).replace("T", " ");
const at915 = (d: string) => Date.parse(`${d}T09:15:00+05:30`) / 1000;
const dayOf = (c: Candle) => c.date.slice(0, 10);

// 5-minute bars with a long history (the Base scanner's own 5-min download covers ~11 sessions).
type Long = { at: number; version: number; stocks: RawStock[]; bench: Candle[] };
let long: Long | null = null;
/** Yahoo 5-minute bars for the whole list, ~59 days back (shared with the VCP page's 30-min and 1-hr scans). */
export async function loadLong(force = false): Promise<Long> {
  if (!force && long && long.version === stocksVersion() && Date.now() - long.at < CACHE_MS) return long;
  const [stocks, bench] = await Promise.all([fetchUniverse(scannerStocks(), "5m", LOOKBACK), fetchBars("^CNXSC", "5m", LOOKBACK).catch(() => [] as Candle[])]);
  if (!stocks.length) throw new Error("Yahoo Finance data is temporarily unavailable");
  long = { at: Date.now(), version: stocksVersion(), stocks, bench };
  return long;
}
/** One stock's 5-minute bars from the long download, if it is recent (no download otherwise). */
export function cachedLong(symbol: string) {
  return long && Date.now() - long.at < 2 * CACHE_MS ? long.stocks.find(s => s.symbol === symbol)?.candles : undefined;
}
const scans = new Map<string, BaseScanResult>();

export const runBaseScan = createServerFn({ method: "GET" })
  .inputValidator((input: { sessionOffset?: number; refresh?: boolean } | undefined) =>
    z.object({ sessionOffset: z.number().int().min(0).max(9).default(0), refresh: z.boolean().default(false) }).default({}).parse(input))
  .handler(async ({ data }): Promise<BaseScanResult> => {
    const [L, d1] = await Promise.all([loadLong(data.refresh), loadAll("1d", data.refresh)]);
    const sessions = [...new Set(L.stocks.flatMap(s => s.candles.map(dayOf)))].sort().slice(7); // the swing preset looks 7 sessions back
    const session = sessions[Math.max(0, sessions.length - 1 - data.sessionOffset)] ?? "";
    const key = `${L.at}|${session}`, hit = scans.get(key);
    if (hit) return hit;
    const daily = new Map(d1.stocks.map(s => [s.symbol, s.candles]));
    const benchAll = toBars(L.bench);
    const rows: BaseRow[] = [], stocks: BaseScanResult["stocks"] = [], skipped: Record<PresetName, number> = { swing_30m: 0, intraday_5m: 0 };
    let scanned = 0;
    for (const s of L.stocks) {
      const days = [...new Set(s.candles.map(dayOf))], k = days.indexOf(session);
      if (k < 1) continue;
      const from = days[Math.max(0, k - 22)]!;
      const bars = toBars(s.candles.filter(b => { const d = dayOf(b); return d >= from && d <= session; }));
      const bench = benchAll.filter(b => { const d = istDate(b[0]).slice(0, 10); return d >= from && d <= session; });
      // Liquidity pre-filter from daily data, as of the day before the session.
      const prior = (daily.get(s.symbol) ?? []).filter(b => dayOf(b) < session).slice(-20);
      const price = prior.at(-1)?.close ?? 0, turnoverCr = prior.length ? prior.reduce((a, b) => a + b.close * b.volume, 0) / prior.length / 1e7 : 0;
      let any = false;
      for (const preset of PRESETS) {
        if (price < LIQ[preset].minPrice || turnoverCr < LIQ[preset].minTurnoverCr) { skipped[preset]++; continue; }
        any = true;
        const evalStart = at915(days[Math.max(0, k - (preset === "swing_30m" ? 7 : 0))]!);
        const r = scanBases(bars, { preset, evalStart, benchmark: bench.length ? bench : null });
        for (const st of r.setups.concat(r.open ? [r.open] : [])) {
          const isOpen = st === r.open, today = st.events.some(e => istDate(Date.parse(e.iso) / 1000).startsWith(session));
          if (!isOpen && !today) continue;
          rows.push({ ...st, key: `${s.symbol}|${preset}|${st.base.startIso}`, symbol: s.symbol, name: s.name, sector: s.sector, preset, open: isOpen });
        }
      }
      if (any) scanned++;
      const todayBars = s.candles.filter(b => dayOf(b) === session), prev = s.candles.filter(b => dayOf(b) === days[k - 1]);
      if (todayBars.length && prev.length) stocks.push({ symbol: s.symbol, price: todayBars.at(-1)!.close, changePct: Number(((todayBars.at(-1)!.close / prev.at(-1)!.close - 1) * 100).toFixed(2)) });
    }
    const asOf = L.stocks.reduce((a, s) => { const l = s.candles.filter(b => dayOf(b) === session).at(-1)?.date ?? ""; return l > a ? l : a; }, "");
    const warnings = [
      ...(L.bench.length ? [] : ["NIFTY SMALLCAP 100 bars unavailable: relative strength is left out of the score"]),
      "No circuit-band data: a locked bar counts as uc_locked when it sits on a 2/5/10/20% band (the spec's heuristic)",
      "Yahoo's 09:15 five-minute bar carries no volume, so the 5-min preset cannot trigger on the first bar of the day",
    ];
    const order = { TRIGGERED: 0, CONFIRMED: 0, UNCONFIRMED: 1, FAILED: 2, ARMED: 3, WATCH: 4, INVALID: 5 } as const;
    rows.sort((a, b) => order[a.state ?? "INVALID"] - order[b.state ?? "INVALID"] || (b.score ?? -1) - (a.score ?? -1));
    const result: BaseScanResult = { session, sessions, asOf, rows, stocks, scanned, skipped, requested: scannerStocks().length, warnings, generatedAt: new Date().toISOString() };
    for (const k2 of scans.keys()) if (!k2.startsWith(`${L.at}|`)) scans.delete(k2);
    scans.set(key, result);
    return result;
  });

/** One stock's chart at the preset's timeframe: the session and the 7 before (30-min) or the one before (5-min). */
export const loadBaseChart = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; preset: PresetName; session: string }) =>
    z.object({ symbol: z.string().trim().min(1).max(60).regex(/^[A-Z0-9.&^-]+$/), preset: z.enum(["swing_30m", "intraday_5m"]), session: z.string().max(10) }).parse(input))
  .handler(async ({ data }): Promise<BaseChart> => {
    const candles = cachedLong(data.symbol) ?? (await fetchBars(data.symbol, "5m", LOOKBACK));
    const days = [...new Set(candles.map(dayOf))], k = Math.max(days.indexOf(data.session), 0), back = data.preset === "swing_30m" ? 7 : 1;
    const keep = new Set(days.slice(Math.max(0, k - back), k + 1)), tf = data.preset === "swing_30m" ? 30 : 5;
    const bars = bucketBars(toBars(candles.filter(b => keep.has(dayOf(b)))), tf, { tzOffsetSec: IST, sessionStartSec: 33300, sessionEndSec: 55800 })
      .map(b => ({ date: istDate(b.ts), ts: b.ts, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }));
    return { symbol: data.symbol, preset: data.preset, session: data.session, bars };
  });

/** VCP cross-check (spec 3.2 step 6): the VCP candidate whose pivot is within 0.5% of the base high and whose span overlaps the base. Needs 1-minute bars (Yahoo: the last ~5 sessions). */
export const loadVcpMatch = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; session: string; baseHigh: number; startIso: string; endIso: string }) =>
    z.object({ symbol: z.string().trim().min(1).max(60).regex(/^[A-Z0-9.&^-]+$/), session: z.string().max(10), baseHigh: z.number(), startIso: z.string().max(30), endIso: z.string().max(30) }).parse(input))
  .handler(async ({ data }): Promise<VcpMatch> => {
    const candles = cachedCandles("1m", data.symbol) ?? (await fetchBars(data.symbol, "1m").catch(() => [] as Candle[]));
    const days = [...new Set(candles.map(dayOf))], k = days.indexOf(data.session);
    if (k < 2) return { candidate: null, note: "No 1-minute bars for this session and the two before it (Yahoo keeps about 5 sessions), so the VCP check cannot run." };
    const keep = new Set(days.slice(k - 2, k + 1));
    const res = scanVCP(toBars(candles.filter(b => keep.has(dayOf(b)))), { winStart: at915(days[k - 1]!), focusStart: at915(data.session) });
    const s0 = Date.parse(data.startIso) / 1000, s1 = Date.parse(data.endIso) / 1000;
    for (const r of res) for (const c of r.top) {
      const end = c.breakoutTs ?? c.contractions.at(-1)!.lowTs;
      if (Math.abs(c.pivot / data.baseHigh - 1) <= 0.005 && c.startTs <= s1 + 3600 && end >= s0) return { candidate: { ...c, tf: r.tf }, note: "" };
    }
    return { candidate: null, note: "No VCP on 1, 5 or 10 minutes with its pivot within 0.5% of the base high and overlapping the base." };
  });
