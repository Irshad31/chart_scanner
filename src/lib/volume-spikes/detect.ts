// Volume spikes: a finished candle whose volume is a multiple of the average of
// the 20 candles before it. Pure functions on candles ("YYYY-MM-DD HH:MM", IST).
// Type-only imports, so `node --test` can run this file directly.
import type { Candle } from "../base-scanner/types.ts";

export const VOL_TIMEFRAMES = ["1m", "2m", "5m", "15m", "30m", "1h", "1d"] as const;
export type VolTf = (typeof VOL_TIMEFRAMES)[number];
export const VOL_TF_LABEL: Record<VolTf, string> = { "1m": "1m", "2m": "2m", "5m": "5m", "15m": "15m", "30m": "30m", "1h": "1h", "1d": "1D" };
export const WINDOW = 20;

const MINUTES: Record<Exclude<VolTf, "1d">, number> = { "1m": 1, "2m": 2, "5m": 5, "15m": 15, "30m": 30, "1h": 60 };
const ist = (date: string) => Date.parse(`${date.replace(" ", "T")}:00+05:30`);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * Only candles that start on the timeframe's grid (9:15 + k × its minutes). Yahoo appends a
 * "live" point stamped with the current time (e.g. 11:48 on 1h), usually with no volume;
 * it is not a real candle and would otherwise read as the latest one.
 */
export function onGrid(c: Candle[], tf: VolTf): Candle[] {
  if (tf === "1d") return c;
  const step = MINUTES[tf];
  return c.filter(b => (Number(b.date.slice(11, 13)) * 60 + Number(b.date.slice(14, 16)) - 555) % step === 0);
}

/** Mean of the `window` nearest non-zero volumes before `i` (Yahoo's 9:15 bar has none); null if too few or 0. */
export function avgBefore(c: Candle[], i: number, window = WINDOW): number | null {
  const vols: number[] = [];
  for (let j = i - 1; j >= 0 && vols.length < window; j--) if (c[j]!.volume > 0) vols.push(c[j]!.volume);
  if (vols.length < window) return null;
  const m = mean(vols);
  return m > 0 ? m : null;
}

/** Volume ÷ mean volume at the same time of day on up to `sessions` earlier dates; null if none. */
export function slotRatio(c: Candle[], i: number, sessions = 10): number | null {
  const bar = c[i];
  if (!bar) return null;
  const day = bar.date.slice(0, 10), slot = bar.date.slice(11);
  const past: number[] = [];
  for (let j = i - 1; j >= 0 && past.length < sessions; j--) {
    const b = c[j]!;
    if (b.date.slice(0, 10) !== day && b.date.slice(11) === slot && b.volume > 0) past.push(b.volume);
  }
  if (!past.length) return null;
  const m = mean(past);
  return m > 0 ? bar.volume / m : null;
}

/** When a candle is complete (epoch ms). A bar never runs past the 15:30 close. */
function endMs(date: string, tf: VolTf) {
  const close = ist(`${date.slice(0, 10)} 15:30`);
  return tf === "1d" ? close : Math.min(ist(date) + MINUTES[tf] * 60_000, close);
}

/** Number of finished candles: the live one at the end, if any, is left out. */
export function finishedEnd(c: Candle[], tf: VolTf, nowMs: number): number {
  let n = c.length;
  while (n > 0 && endMs(c[n - 1]!.date, tf) > nowMs) n--;
  return n;
}

/** live: the candle was still forming (its volume so far; it can only grow). */
export type Spike = { index: number; date: string; live: boolean; ratio: number; slotRatio: number | null; volume: number; avg: number; close: number; changePct: number; up: boolean };

/**
 * The most recent of the last `lastN` finished candles whose volume ≥ multiple × the 20-candle average.
 * includeLive: count the forming candle too (as one of the last N). Its volume so far can only
 * grow, so a hit is real; a spike still building is missed until it gets there.
 */
export function findSpike(c: Candle[], tf: VolTf, opts: { multiple: number; lastN: number; nowMs: number; includeLive?: boolean }): Spike | null {
  const done = finishedEnd(c, tf, opts.nowMs), end = opts.includeLive ? c.length : done;
  for (let i = end - 1; i >= Math.max(0, end - opts.lastN); i--) {
    const b = c[i]!;
    if (!(b.volume > 0)) continue;
    const avg = avgBefore(c, i);
    if (avg == null || b.volume / avg < opts.multiple) continue;
    const prev = c[i - 1]?.close ?? b.open;
    return {
      index: i, date: b.date, live: i >= done, ratio: b.volume / avg, slotRatio: tf === "1d" ? null : slotRatio(c, i), volume: b.volume, avg,
      close: b.close, changePct: prev ? ((b.close - prev) / prev) * 100 : 0, up: b.close >= b.open,
    };
  }
  return null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-18 10:15" → "18 Dec 10:15" (intraday) or "18 Dec" (daily). */
export function spikeTime(date: string, daily: boolean) {
  const d = `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1] ?? ""}`;
  return daily ? d : `${d} ${date.slice(11, 16)}`;
}
