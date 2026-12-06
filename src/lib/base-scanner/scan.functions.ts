import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { stocksVersion } from "@/lib/stock-list";
import { scannerStocks } from "./stocks";
import { chartData, scan } from "./engine";
import { fetchBars, fetchUniverse } from "./yahoo";
import { TIMEFRAMES, type Candle, type RawStock, type Timeframe } from "./types";

// Keep the last download per timeframe for a minute so switching sessions or
// opening a chart does not re-download ~550 stocks. A new stock list (Screener
// sync) empties it.
const CACHE_MS = 60 * 1000;
type Cached = { at: number; stocks: RawStock[]; nifty: Candle[]; bank: Candle[] };
const cache = new Map<Timeframe, Cached>();
let cacheVersion = stocksVersion();
export async function loadAll(timeframe: Timeframe, force = false) {
  if (cacheVersion !== stocksVersion()) { cache.clear(); cacheVersion = stocksVersion(); }
  const hit = cache.get(timeframe);
  if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit;
  const [stocks, nifty, bank] = await Promise.all([
    fetchUniverse(scannerStocks(), timeframe),
    fetchBars("^NSEI", timeframe).catch(() => [] as Candle[]),
    fetchBars("^NSEBANK", timeframe).catch(() => [] as Candle[]),
  ]);
  if (!stocks.length) throw new Error("Yahoo Finance data is temporarily unavailable");
  const fresh = { at: Date.now(), stocks, nifty, bank };
  // Drop downloads too old to serve charts from, so flicking through nine
  // timeframes does not keep every one of them in memory.
  for (const [tf, c] of cache) if (Date.now() - c.at > 5 * CACHE_MS) cache.delete(tf);
  if (cacheVersion === stocksVersion()) cache.set(timeframe, fresh); // not if the list changed mid-download
  return fresh;
}
/** A stock's bars from a recent download (up to 5 minutes old), if there is one. */
export function cachedCandles(timeframe: Timeframe, symbol: string) {
  const hit = cache.get(timeframe);
  return hit && Date.now() - hit.at < 5 * CACHE_MS ? hit.stocks.find(s => s.symbol === symbol)?.candles : undefined;
}
const timeframe = z.enum(TIMEFRAMES).default("5m");

export const scanMarket = createServerFn({ method: "GET" })
  .inputValidator((input: { timeframe?: Timeframe; sessionOffset?: number; refresh?: boolean } | undefined) =>
    z.object({ timeframe, sessionOffset: z.number().int().min(0).max(9).default(0), refresh: z.boolean().default(false) }).default({}).parse(input))
  .handler(async ({ data }) => {
    const { stocks, nifty, bank } = await loadAll(data.timeframe, data.refresh);
    return scan({ stocks, nifty, bankNifty: bank, timeframe: data.timeframe, sessionOffset: data.sessionOffset, requested: scannerStocks().length });
  });

export const loadChart = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; timeframe: Timeframe; session: string }) =>
    z.object({ symbol: z.string().trim().min(1).max(60).regex(/^[A-Z0-9.&^-]+$/), timeframe, session: z.string().max(10) }).parse(input))
  .handler(async ({ data }) => {
    return chartData(data.symbol, data.timeframe, cachedCandles(data.timeframe, data.symbol) ?? (await fetchBars(data.symbol, data.timeframe)), data.session);
  });
