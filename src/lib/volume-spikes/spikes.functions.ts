// Volume spikes scan: download the scanner's stock list on one timeframe, flag
// each stock's latest finished candle(s) traded at a multiple of the 20-candle average.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getStocks, stocksVersion } from "@/lib/stock-list";
import { scannerStocks } from "@/lib/base-scanner/stocks";
import { fetchBars, fetchUniverse } from "@/lib/base-scanner/yahoo";
import type { Candle, RawStock } from "@/lib/base-scanner/types";
import { VOL_TIMEFRAMES, WINDOW, avgBefore, onGrid, type VolTf } from "./detect";
import { buildScan, type SpikeRow } from "./rows";

export type { SpikeRow };

// Enough history for the 20-candle window, "last N" and 10 sessions of the same time slot.
// Stocks need only WINDOW + 1 bars, so recent listings (e.g. 40 trading days old) are scanned too.
// 1-min: Yahoo serves at most 7 days a request.
const LOOKBACK: Record<VolTf, number> = { "1m": 6, "2m": 10, "5m": 16, "15m": 16, "30m": 16, "1h": 30, "1d": 150 };
const CACHE_MS = 60 * 1000;
const CHART_BARS = 120;

// at: when the download started, so a candle still forming then counts as unfinished.
type Cached = { at: number; stocks: RawStock[] };
const cache = new Map<VolTf, Cached>();
let cacheVersion = stocksVersion();

async function load(tf: VolTf, force: boolean): Promise<Cached> {
  if (cacheVersion !== stocksVersion()) { cache.clear(); cacheVersion = stocksVersion(); }
  const hit = cache.get(tf);
  if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit;
  const started = Date.now();
  const stocks = await fetchUniverse(scannerStocks(), tf, LOOKBACK[tf], undefined, WINDOW + 1);
  if (!stocks.length) throw new Error("Yahoo Finance data is temporarily unavailable");
  const fresh = { at: started, stocks };
  for (const [k, c] of cache) if (Date.now() - c.at > 5 * CACHE_MS) cache.delete(k);
  if (cacheVersion === stocksVersion()) cache.set(tf, fresh);
  return fresh;
}

export type SpikeScan = { timeframe: VolTf; rows: SpikeRow[]; scanned: number; requested: number; asOf: string; asOfLive: boolean };

const timeframe = z.enum(VOL_TIMEFRAMES).default("15m");

export const scanSpikes = createServerFn({ method: "GET" })
  .inputValidator((input: { timeframe?: VolTf; multiple?: number; lastN?: number; refresh?: boolean } | undefined) =>
    z.object({ timeframe, multiple: z.number().min(1.5).max(20).default(3), lastN: z.number().int().min(1).max(20).default(1), refresh: z.boolean().default(false) }).default({}).parse(input))
  .handler(async ({ data }): Promise<SpikeScan> => {
    const { stocks, at } = await load(data.timeframe, data.refresh);
    const info = new Map(getStocks().map(x => [x.symbol, x.info]));
    const { rows, asOf, asOfLive } = buildScan(stocks, data.timeframe, { multiple: data.multiple, lastN: data.lastN, downloadedAt: at }, info);
    return { timeframe: data.timeframe, rows, scanned: stocks.length, requested: scannerStocks().length, asOf, asOfLive };
  });

export type SpikeChart = { symbol: string; timeframe: VolTf; bars: Array<Candle & { avg: number | null }>; spikeDate: string | null };

export const loadSpikeChart = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; timeframe: VolTf; date?: string }) =>
    z.object({ symbol: z.string().trim().min(1).max(60).regex(/^[A-Z0-9.&^-]+$/), timeframe, date: z.string().max(16).optional() }).parse(input))
  .handler(async ({ data }): Promise<SpikeChart> => {
    const hit = cache.get(data.timeframe);
    const cached = hit && Date.now() - hit.at < 5 * CACHE_MS ? hit.stocks.find(s => s.symbol === data.symbol)?.candles : undefined;
    const candles = onGrid(cached ?? (await fetchBars(data.symbol, data.timeframe, LOOKBACK[data.timeframe])), data.timeframe);
    const from = Math.max(0, candles.length - CHART_BARS);
    const bars = candles.slice(from).map((b, k) => ({ ...b, avg: avgBefore(candles, from + k) }));
    return { symbol: data.symbol, timeframe: data.timeframe, bars, spikeDate: data.date ?? null };
  });
