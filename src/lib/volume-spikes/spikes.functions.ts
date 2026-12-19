// Volume spikes scan: download the scanner's stock list on one timeframe, flag
// each stock's latest finished candle(s) traded at a multiple of the 20-candle average.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getStocks, stocksVersion } from "@/lib/stock-list";
import { scannerStocks } from "@/lib/base-scanner/stocks";
import { fetchBars, fetchUniverse } from "@/lib/base-scanner/yahoo";
import type { Candle, RawStock } from "@/lib/base-scanner/types";
import { VOL_TIMEFRAMES, avgBefore, findSpike, finishedEnd, type Spike, type VolTf } from "./detect";

// Enough history for the 20-candle window, "last N" and 10 sessions of the same time slot.
// Daily needs ≥ 75 bars: fetchUniverse drops shorter histories.
const LOOKBACK: Record<VolTf, number> = { "15m": 16, "30m": 16, "1h": 30, "1d": 120 };
const CACHE_MS = 60 * 1000;
const CHART_BARS = 120;

type Cached = { at: number; stocks: RawStock[] };
const cache = new Map<VolTf, Cached>();
let cacheVersion = stocksVersion();

async function load(tf: VolTf, force: boolean): Promise<Cached> {
  if (cacheVersion !== stocksVersion()) { cache.clear(); cacheVersion = stocksVersion(); }
  const hit = cache.get(tf);
  if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit;
  const stocks = await fetchUniverse(scannerStocks(), tf, LOOKBACK[tf]);
  if (!stocks.length) throw new Error("Yahoo Finance data is temporarily unavailable");
  const fresh = { at: Date.now(), stocks };
  for (const [k, c] of cache) if (Date.now() - c.at > 5 * CACHE_MS) cache.delete(k);
  if (cacheVersion === stocksVersion()) cache.set(tf, fresh);
  return fresh;
}

export type SpikeRow = Spike & { symbol: string; name: string; sector: string; marketCapCr: number | null; pe: number | null };
export type SpikeScan = { timeframe: VolTf; rows: SpikeRow[]; scanned: number; requested: number; asOf: string };

const timeframe = z.enum(VOL_TIMEFRAMES).default("15m");

export const scanSpikes = createServerFn({ method: "GET" })
  .inputValidator((input: { timeframe?: VolTf; multiple?: number; lastN?: number; refresh?: boolean } | undefined) =>
    z.object({ timeframe, multiple: z.number().min(1.5).max(20).default(3), lastN: z.number().int().min(1).max(20).default(1), refresh: z.boolean().default(false) }).default({}).parse(input))
  .handler(async ({ data }): Promise<SpikeScan> => {
    const { stocks } = await load(data.timeframe, data.refresh);
    const info = new Map(getStocks().map(s => [s.symbol, s.info]));
    const nowMs = Date.now();
    let asOf = "";
    const rows: SpikeRow[] = [];
    for (const s of stocks) {
      const end = finishedEnd(s.candles, data.timeframe, nowMs);
      const last = s.candles[end - 1]?.date ?? "";
      if (last > asOf) asOf = last;
      const spike = findSpike(s.candles, data.timeframe, { multiple: data.multiple, lastN: data.lastN, nowMs });
      if (!spike) continue;
      const i = info.get(s.symbol);
      rows.push({ ...spike, symbol: s.symbol, name: s.name, sector: s.sector, marketCapCr: i?.marketCapCr ?? null, pe: i?.pe ?? null });
    }
    rows.sort((a, b) => b.ratio - a.ratio);
    return { timeframe: data.timeframe, rows, scanned: stocks.length, requested: scannerStocks().length, asOf };
  });

export type SpikeChart = { symbol: string; timeframe: VolTf; bars: Array<Candle & { avg: number | null }>; spikeDate: string | null };

export const loadSpikeChart = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; timeframe: VolTf; date?: string }) =>
    z.object({ symbol: z.string().trim().min(1).max(60).regex(/^[A-Z0-9.&^-]+$/), timeframe, date: z.string().max(16).optional() }).parse(input))
  .handler(async ({ data }): Promise<SpikeChart> => {
    const hit = cache.get(data.timeframe);
    const cached = hit && Date.now() - hit.at < 5 * CACHE_MS ? hit.stocks.find(s => s.symbol === data.symbol)?.candles : undefined;
    const candles = cached ?? (await fetchBars(data.symbol, data.timeframe, LOOKBACK[data.timeframe]));
    const from = Math.max(0, candles.length - CHART_BARS);
    const bars = candles.slice(from).map((b, k) => ({ ...b, avg: avgBefore(candles, from + k) }));
    return { symbol: data.symbol, timeframe: data.timeframe, bars, spikeDate: data.date ?? null };
  });
