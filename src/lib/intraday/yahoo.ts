// Yahoo Finance 5-minute bars for NSE stocks and indices (server-side only).
import type { Candle, RawStock, StockSource, Timeframe } from "./types";
import { searchIndianTickers } from "@/lib/yahoo-lookup";

type YahooResponse = { chart?: { result?: Array<{ timestamp?: number[]; indicators?: { quote?: Array<{ open?: Array<number | null>; high?: Array<number | null>; low?: Array<number | null>; close?: Array<number | null>; volume?: Array<number | null> }> } }> } };

// How far back to fetch. Yahoo serves 1-minute bars for the last 30 days (at
// most 7 days per request) and 5-minute bars for the last 60 days.
// 1-min: 6 calendar days ≈ 3–4 sessions (≈1,300 bars). 5-min: 16 days ≈ 10
// sessions, enough for the previous week's high/low.
const LOOKBACK_DAYS: Record<Timeframe, number> = { "1m": 6, "5m": 16 };
const BATCH_SIZE = 25;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const SESSION_OPEN = 9 * 60 + 15, SESSION_CLOSE = 15 * 60 + 30;
const round2 = (n: number) => Math.round(n * 100) / 100;
const label = (unix: number) => new Date(unix * 1000 + IST_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ");
const minutesOfDay = (date: string) => Number(date.slice(11, 13)) * 60 + Number(date.slice(14, 16));

// "RELIANCE" → "RELIANCE.NS"; indices ("^NSEI") and suffixed tickers are kept.
export const yahooTicker = (symbol: string) => (symbol.startsWith("^") || symbol.includes(".") ? symbol : `${symbol}.NS`);

// Symbol → the Yahoo ticker that worked when "SYMBOL.NS" did not.
const resolvedTicker = new Map<string, string>();
const isMissing = (e: unknown) => e instanceof Error && /returned 404|no \S+ history/.test(e.message);

// NSE first; if Yahoo has no NSE data for the stock, try its BSE (".BO") ticker,
// then whatever Yahoo's search lists for it (e.g. NSE SME stocks are "SYMBOL-SM.NS").
// Rate limits (429) and other server errors do not trigger the fallback.
export async function fetchBars(symbol: string, timeframe: Timeframe): Promise<Candle[]> {
  const ticker = resolvedTicker.get(symbol) ?? yahooTicker(symbol);
  let first: unknown;
  try {
    return await fetchTickerBars(ticker, symbol, timeframe);
  } catch (e) {
    if (!isMissing(e) || resolvedTicker.has(symbol) || !ticker.endsWith(".NS") || symbol.includes(".")) throw e;
    first = e;
  }
  const tried = new Set([ticker]);
  const attempt = async (t: string) => {
    if (tried.has(t)) return null;
    tried.add(t);
    try {
      const bars = await fetchTickerBars(t, symbol, timeframe);
      resolvedTicker.set(symbol, t);
      return bars;
    } catch (e) {
      if (!isMissing(e)) throw e;
      return null;
    }
  };
  const bse = await attempt(`${symbol}.BO`);
  if (bse) return bse;
  for (const t of await searchIndianTickers(symbol, "NSE")) {
    const hit = await attempt(t);
    if (hit) return hit;
  }
  throw first;
}

async function fetchTickerBars(ticker: string, symbol: string, timeframe: Timeframe): Promise<Candle[]> {
  const now = Math.floor(Date.now() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=${now - LOOKBACK_DAYS[timeframe] * 86400}&period2=${now}&interval=${timeframe}&includePrePost=false`;
  const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!response.ok) throw new Error(`${symbol}: Yahoo Finance returned ${response.status}`);
  const result = ((await response.json()) as YahooResponse).chart?.result?.[0], quote = result?.indicators?.quote?.[0];
  if (!result?.timestamp || !quote) throw new Error(`${symbol}: no ${timeframe} history`);
  const seen = new Set<string>();
  return result.timestamp.flatMap((t, i) => {
    const open = quote.open?.[i], high = quote.high?.[i], low = quote.low?.[i], close = quote.close?.[i], volume = quote.volume?.[i] ?? 0;
    if (open == null || high == null || low == null || close == null) return [];
    const date = label(t), m = minutesOfDay(date);
    // Regular session only; Yahoo sometimes repeats the live bar with the same label.
    if (m < SESSION_OPEN || m >= SESSION_CLOSE || seen.has(date)) return [];
    seen.add(date);
    return [{ date, open: round2(open), high: round2(high), low: round2(low), close: round2(close), volume }];
  });
}

// Fetch in batches of 25 so Yahoo does not rate-limit a ~550-stock list.
export async function fetchUniverse(sources: StockSource[], timeframe: Timeframe): Promise<RawStock[]> {
  const out: RawStock[] = [];
  for (let i = 0; i < sources.length; i += BATCH_SIZE) {
    const batch = await Promise.allSettled(sources.slice(i, i + BATCH_SIZE).map(async s => ({ ...s, candles: await fetchBars(s.symbol, timeframe) })));
    for (const r of batch) if (r.status === "fulfilled" && r.value.candles.length >= 75) out.push(r.value);
  }
  return out;
}
