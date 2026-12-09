// Short VCP: the mirror image of the long pattern. A downtrend, then a base of rallies that
// shrink (each smaller than the last, highs holding), then a breakdown: the first close below
// the low the last rally started from.
//
// Not in the spec (it covers longs only). Built without touching the spec's rules: prices are
// turned upside down (p -> 1/p), the unchanged scanVCP runs on that series, and the result is
// mapped back. Under 1/p a rally becomes a pullback and a downtrend an uptrend, and every rule
// (R1–R10) and score term works on percentages and ratios, so it reads the same either way up.
// Prices are then read back from the real bars, so levels are exact, not rounded reciprocals.
import { aggregate, DEFAULTS, scanVCP, type Bar, type Candidate, type ScanConfig, type TfResult } from "./vcp.ts";

/** Same fields as a long candidate, read for a short:
 *  baseHigh = the base LOW (where the base starts), pivot = breakdown level (the low the last rally started from),
 *  lastLow = the stop (the last rally's high), contractions = rallies (high/low are their high and low; depthPct = (high − low) / high),
 *  priorAdvancePct = the prior DECLINE, maxAfterBreakoutPct = the best move DOWN after the breakdown (positive = in the short's favour),
 *  closeVsPivotPct = close vs the breakdown level (negative = in the short's favour). */
export type ShortCandidate = Candidate;

const r2 = (x: number) => +x.toFixed(2);

export function scanVCPShort(raw: Bar[], cfg: ScanConfig): TfResult[] {
  const flipped = raw.map(b => [b[0], 1 / b[1], 1 / b[3], 1 / b[2], 1 / b[4], b[5]] as Bar);
  const full = { ...DEFAULTS, ...cfg };
  return scanVCP(flipped, cfg).map(r => {
    if (!r.top.length) return r;
    // Bucketing commutes with 1/p (the max of 1/low is 1/min low), so a flipped bar's time is the real bar's time.
    const B = aggregate(raw, r.tf, full), at = new Map(B.map(b => [b[0], b]));
    const bar = (ts: number) => at.get(ts)!;
    return { ...r, top: r.top.map(k => mapBack(k, B, bar)) };
  });
}

// The clean-VCP reasons (vcp.ts cleanWhy) as they read on the real, unflipped chart.
const SHORT_WHY: Record<string, string> = {
  "a later high is above the base high (a range, not a base)": "a later low is below the base low (a range, not a base)",
  "a pullback starts in the lower half of the base (a rebound, not a base)": "a rally starts in the upper half of the base (a pullback, not a base)",
  "a pullback is not smaller than the one before": "a rally is not smaller than the one before",
  "the last pullback is smaller than a typical bar (the stop sits in noise)": "the last rally is smaller than a typical bar (the stop sits in noise)",
};

function mapBack(k: Candidate, B: Bar[], bar: (ts: number) => Bar): Candidate {
  // In the flipped series a contraction runs from a high (= the rally's real low) to a low (= its real high).
  const contractions = k.contractions.map(c => ({
    ...c,
    high: r2(bar(c.lowTs)[2]), highTime: c.lowTime, highTs: c.lowTs,
    low: r2(bar(c.highTs)[3]), lowTime: c.highTime, lowTs: c.highTs,
  }));
  const last = k.contractions.at(-1)!;
  const pivot = bar(last.highTs)[3], stop = bar(last.lowTs)[2], baseLow = bar(k.startTs)[3];
  let maxAfter: number | null = null;
  if (k.breakoutTs != null) { let lo = Infinity; for (const b of B) if (b[0] >= k.breakoutTs) lo = Math.min(lo, b[3]); maxAfter = r2((1 - lo / pivot) * 100); }
  return {
    ...k,
    baseHigh: r2(baseLow), pivot: r2(pivot), lastLow: r2(stop), contractions,
    priorAdvancePct: r2((1 - 1 / (1 + k.priorAdvancePct / 100)) * 100),
    maxAfterBreakoutPct: maxAfter,
    closeVsPivotPct: r2((B[B.length - 1]![4] / pivot - 1) * 100),
    ...(k.notClean ? { notClean: SHORT_WHY[k.notClean] ?? k.notClean } : {}),
  };
}
