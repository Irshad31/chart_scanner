// Yahoo Finance bars for NSE stocks and indices (server-side only).
import type { Candle, RawStock, StockSource, Timeframe } from "./types";

type YahooResponse = { chart?: { result?: Array<{ timestamp?: number[]; indicators?: { quote?: Array<{ open?: Array<number | null>; high?: Array<number | null>; low?: Array<number | null>; close?: Array<number | null>; volume?: Array<number | null> }> } }> } };

// Yahoo has no 10-min, 2-hr or 4-hr interval: those are built from 5-min and
// 1-hr bars, each bucket anchored at the 9:15 open (2-hr: 9:15, 11:15, 13:15, 15:15).
/** The base scanner's timeframes plus 2- and 15-min (used by Volume spikes). */
export type FetchTf = Timeframe | "2m" | "15m";
const SOURCE: Record<FetchTf, { interval: string; bucket?: number }> = {
  "1m": { interval: "1m" }, "5m": { interval: "5m" }, "10m": { interval: "5m", bucket: 10 }, "2m": { interval: "2m" }, "15m": { interval: "15m" },
  "30m": { interval: "30m" }, "1h": { interval: "60m" }, "2h": { interval: "60m", bucket: 120 }, "4h": { interval: "60m", bucket: 240 },
  "1d": { interval: "1d" }, "1wk": { interval: "1wk" },
};
// How far back to fetch (calendar days). Yahoo's limits: 1-min 30 days (7 per
// request), 5- and 30-min 60 days, 1-hr 730 days.
// 1-min ≈ 3–4 sessions, 5-min ≈ 10, 10-min ≈ 20, 30-min ≈ 40 (≈520 bars),
// 1-hr ≈ 120 (≈840 bars), 2-hr ≈ 1 year (≈980 bars), 4-hr ≈ 2 years (≈980 bars),
// daily ≈ 13 months (≈270 bars), weekly ≈ 5 years (≈260 bars).
const LOOKBACK_DAYS: Record<FetchTf, number> = { "1m": 6, "5m": 16, "10m": 30, "2m": 10, "15m": 16, "30m": 58, "1h": 180, "2h": 365, "4h": 720, "1d": 400, "1wk": 1830 };
const BATCH_SIZE = 25;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const SESSION_OPEN = 9 * 60 + 15, SESSION_CLOSE = 15 * 60 + 30;
const round2 = (n: number) => Math.round(n * 100) / 100;
const label = (unix: number) => new Date(unix * 1000 + IST_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ");
const minutesOfDay = (date: string) => Number(date.slice(11, 13)) * 60 + Number(date.slice(14, 16));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
function monday(date: string) { const d = new Date(`${date}T00:00:00Z`), dow = (d.getUTCDay() + 6) % 7; return new Date(d.getTime() - dow * 86400000).toISOString().slice(0, 10); }

// "RELIANCE" → "RELIANCE.NS"; indices ("^NSEI") and suffixed tickers are kept.
export const yahooTicker = (symbol: string) => (symbol.startsWith("^") || symbol.includes(".") ? symbol : `${symbol}.NS`);

// Merge bars into fixed-length buckets inside each session, labelled with the bucket's start.
function aggregate(c: Candle[], minutes: number): Candle[] {
  const out: Candle[] = [];
  for (const b of c) {
    const m = minutesOfDay(b.date), start = SESSION_OPEN + Math.floor((m - SESSION_OPEN) / minutes) * minutes;
    const date = `${b.date.slice(0, 10)} ${hhmm(start)}`, last = out.at(-1);
    if (last && last.date === date) { last.high = Math.max(last.high, b.high); last.low = Math.min(last.low, b.low); last.close = b.close; last.volume += b.volume; }
    else out.push({ ...b, date });
  }
  return out;
}

/** `lookbackDays` overrides the default history for the timeframe (Yahoo keeps 5-min bars ~60 days back). */
/** endSec: end of the window (UTC seconds), default now; e.g. a past week of 1-minute bars (Yahoo keeps those ~30 days, 7 days a request). */
export async function fetchBars(symbol: string, timeframe: FetchTf, lookbackDays = LOOKBACK_DAYS[timeframe], endSec?: number): Promise<Candle[]> {
  const { interval, bucket } = SOURCE[timeframe], daily = interval === "1d" || interval === "1wk";
  const now = endSec ?? Math.floor(Date.now() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker(symbol))}?period1=${now - lookbackDays * 86400}&period2=${now}&interval=${interval}&includePrePost=false`;
  const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!response.ok) throw new Error(`${symbol}: Yahoo Finance returned ${response.status}`);
  const result = ((await response.json()) as YahooResponse).chart?.result?.[0], quote = result?.indicators?.quote?.[0];
  if (!result?.timestamp || !quote) throw new Error(`${symbol}: no ${timeframe} history`);
  const bars = new Map<string, Candle>();
  result.timestamp.forEach((t, i) => {
    const open = quote.open?.[i], high = quote.high?.[i], low = quote.low?.[i], close = quote.close?.[i], volume = quote.volume?.[i] ?? 0;
    if (open == null || high == null || low == null || close == null) return;
    let date = label(t);
    if (daily) {
      // One bar per day (week), labelled at the 9:15 open. Yahoo repeats the
      // live bar with the current time; the later copy is the fresher one.
      const d = interval === "1wk" ? monday(date.slice(0, 10)) : date.slice(0, 10);
      date = `${d} 09:15`;
    } else {
      // Regular session only; Yahoo sometimes repeats the live bar with the same label.
      const m = minutesOfDay(date);
      if (m < SESSION_OPEN || m >= SESSION_CLOSE || bars.has(date)) return;
    }
    bars.set(date, { date, open: round2(open), high: round2(high), low: round2(low), close: round2(close), volume });
  });
  const candles = [...bars.values()].sort((a, b) => a.date.localeCompare(b.date));
  return bucket ? aggregate(candles, bucket) : candles;
}

// Fewer bars are acceptable on weekly charts (a young stock has few weeks).
const MIN_BARS: Partial<Record<FetchTf, number>> = { "1wk": 60 };

// Fetch in batches of 25 so Yahoo does not rate-limit a ~550-stock list.
/** minBars: drop stocks with fewer bars (default 75, weekly 60; Volume spikes needs only 21). */
export async function fetchUniverse(sources: StockSource[], timeframe: FetchTf, lookbackDays = LOOKBACK_DAYS[timeframe], endSec?: number, minBars?: number): Promise<RawStock[]> {
  const out: RawStock[] = [], min = minBars ?? MIN_BARS[timeframe] ?? 75;
  for (let i = 0; i < sources.length; i += BATCH_SIZE) {
    const batch = await Promise.allSettled(sources.slice(i, i + BATCH_SIZE).map(async s => ({ ...s, candles: await fetchBars(s.symbol, timeframe, lookbackDays, endSec) })));
    for (const r of batch) if (r.status === "fulfilled" && r.value.candles.length >= min) out.push(r.value);
  }
  return out;
}
