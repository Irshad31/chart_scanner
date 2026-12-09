// VCP on 30-minute, 1-hour and daily charts. The spec ("VCP Scanner Spec" v1.0) covers 1, 5
// and 10 minutes only; these run the same unchanged scanVCP (rules R1–R10 and the score) with
// settings for the longer bars. The settings below are this app's choice, not the spec's:
// swing strengths and ZigZag multiples like the 5/10-minute ones, a 3× noise first contraction,
// and longer windows for where a base may start and when it must complete.
// Input bars may be 5-minute (for 30m and 1h) or daily (stamped 09:15 IST); scanVCP buckets them.
import { scanVCP, type Bar, type TfResult } from "./vcp.ts";
import { scanVCPShort } from "./short.ts";

export type HigherTf = 30 | 60 | 375; // 375 minutes = one NSE session, i.e. daily bars
export const HIGHER_TFS: readonly HigherTf[] = [30, 60, 375];

/** winSessions: how far back a base may start; focusSessions: the breakout (or, if forming, the last low)
 *  must fall within this many sessions before the target day; dataSessions: history fed in (trend warm-up). */
export const HIGHER: Record<HigherTf, { pivotN: number[]; zz: number[]; noiseMult: number; minBars: number; winSessions: number; focusSessions: number; dataSessions: number }> = {
  30: { pivotN: [2, 3, 4], zz: [2, 3, 5], noiseMult: 3, minBars: 6, winSessions: 5, focusSessions: 0, dataSessions: 8 },
  60: { pivotN: [1, 2, 3], zz: [2, 3], noiseMult: 3, minBars: 5, winSessions: 10, focusSessions: 0, dataSessions: 14 },
  375: { pivotN: [2, 3, 5], zz: [2, 3, 5], noiseMult: 3, minBars: 10, winSessions: 120, focusSessions: 4, dataSessions: 250 },
};

// IST calendar day as a day number (no date strings: this runs on ~4,000 bars per stock).
const dayNo = (ts: number) => Math.floor((ts + 19800) / 86400);
const at915 = (day: number) => day * 86400 - 19800 + 33300;
const dayNoOf = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86400000;

/** Scan one higher timeframe for the target session, long or short (./short.ts). `bars` ascending; returns null without enough history. */
export function scanHigher(bars: Bar[], tf: HigherTf, target: string, side: "long" | "short" = "long"): TfResult | null {
  const H = HIGHER[tf], t = dayNoOf(target), days: number[] = [];
  for (const b of bars) { const d = dayNo(b[0]); if (d !== days.at(-1)) days.push(d); }
  const k = days.indexOf(t);
  if (k < H.focusSessions + 2) return null;
  const from = days[Math.max(0, k - H.dataSessions)]!, input = bars.filter(b => { const d = dayNo(b[0]); return d >= from && d <= t; });
  return (side === "short" ? scanVCPShort : scanVCP)(input, {
    tfs: [tf], winStart: at915(days[Math.max(0, k - H.winSessions)]!), focusStart: at915(days[k - H.focusSessions]!),
    pivotN: { [tf]: H.pivotN }, zz: { [tf]: H.zz }, noiseMult: { [tf]: H.noiseMult }, minBars: { [tf]: H.minBars }, clean: true,
  })[0] ?? null;
}
