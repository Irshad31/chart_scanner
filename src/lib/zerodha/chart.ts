// Charts from Zerodha candles (server-side only), built the same way as Yahoo's.
import { buildChart, type RawBar } from "@/lib/sector-charts/market-data";
import { isIntraday, type Exchange, type Period, type StockChart, type Timeframe } from "@/lib/sector-charts/types";
import { kiteCandles, kiteInstrument } from "./kite";

const IST_OFFSET_S = 5.5 * 3600;
const istDay = (t: number) => new Date((t + IST_OFFSET_S) * 1000).toISOString().slice(0, 10);

// 52-week high/low from daily candles. Intraday charts fetch a year of daily
// candles once per stock and reuse them for 6 hours.
const yearCache = new Map<string, { at: number; hi: number | null; lo: number | null }>();
function range52(daily: RawBar[]) {
  const last = daily.slice(-250);
  return last.length ? { hi: Math.max(...last.map(b => b.h)), lo: Math.min(...last.map(b => b.l)) } : { hi: null, lo: null };
}
async function yearRange(token: string) {
  const hit = yearCache.get(token);
  if (hit && Date.now() - hit.at < 6 * 3600 * 1000) return hit;
  const r = { at: Date.now(), ...range52(await kiteCandles(token, "1d", 370)) };
  yearCache.set(token, r);
  return r;
}

export async function fetchZerodhaChart(symbol: string, exchange: Exchange, timeframe: Timeframe, period: Period): Promise<StockChart> {
  const inst = await kiteInstrument(symbol, exchange);
  const candles = await kiteCandles(inst.token, timeframe);
  if (!candles.length) throw new Error(`Zerodha has no ${timeframe} candles for ${inst.exchange}:${inst.symbol}`);
  const intraday = isIntraday(timeframe);
  const { hi, lo } = intraday ? await yearRange(inst.token).catch(() => ({ hi: null, lo: null })) : range52(candles);
  const lastDay = istDay(candles.at(-1)!.t), today = intraday ? candles.filter(b => istDay(b.t) === lastDay) : [candles.at(-1)!];
  return buildChart(symbol, `${inst.exchange}:${inst.symbol}`, inst.exchange, timeframe, period, candles, {
    price: candles.at(-1)!.c, previousClose: null, chartPreviousClose: null, // previous close comes from the candles
    dayHigh: Math.max(...today.map(b => b.h)), dayLow: Math.min(...today.map(b => b.l)),
    high52: hi, low52: lo, volume: null, asOf: candles.at(-1)!.t, source: "Zerodha",
  });
}
