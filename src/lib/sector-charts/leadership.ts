// Leadership score (0–100): ranks the stocks of one sector by current "leader"
// traits, from daily candles plus Screener fundamentals. A checklist, not a
// forecast: a 2024–26 backtest found no reliable edge in predicting which stock
// outperforms its sector next.
//
// Every number below is a setting (LeadershipParams); the defaults are the
// original rules: RS 30 · Near 52W high 15 · Trend 15 · Accumulation 15 · Earnings 15 · Not overextended 10.
import { relativeStrength, type Bar } from "./types";
import type { StockInfo } from "@/lib/stock-types";
import type { RsStrong } from "./rs-strength";

export const LEADERSHIP_PARTS = [
  { k: "rs", label: "Relative strength", short: "RS", color: "#2563eb" },
  { k: "high", label: "Near 52W high", short: "Near high", color: "#0891b2" },
  { k: "trend", label: "Trend", short: "Trend", color: "#16a34a" },
  { k: "acc", label: "Accumulation", short: "Accumulation", color: "#7c3aed" },
  { k: "earn", label: "Earnings", short: "Earnings", color: "#d97706" },
  { k: "ext", label: "Not overextended", short: "Extension", color: "#64748b" },
] as const;
export type LeadershipPart = (typeof LEADERSHIP_PARTS)[number]["k"];

/** Everything the user can tune in Leadership settings. */
export type LeadershipParams = {
  /** Points per part; scaled so the total is always 100. */
  weights: Record<LeadershipPart, number>;
  /** Weighted return mix, % per period (scaled to 100%). */
  rsPeriods: { w1: number; m1: number; m3: number; m6: number };
  /** % of the RS points from rank among sector peers (the rest from beating the index). */
  rsPeerShare: number;
  /** Near 52W high: full points within this % of the high, zero beyond highZero %. */
  highFull: number;
  highZero: number;
  /** Accumulation: a heavy day has volume ≥ accVolX × its average; counted over accDays. */
  accVolX: number;
  accDays: number;
  /** Earnings: full points at this % quarterly sales / PAT growth. */
  earnFull: number;
  /** Not overextended: full points up to extOk % above the 50 EMA, zero at extZero %. */
  extOk: number;
  extZero: number;
  /** Tier cut-offs. */
  strong: number;
  average: number;
};

export const DEFAULT_LEADERSHIP_PARAMS: LeadershipParams = {
  weights: { rs: 30, high: 15, trend: 15, acc: 15, earn: 15, ext: 10 },
  rsPeriods: { w1: 10, m1: 20, m3: 30, m6: 40 },
  rsPeerShare: 67,
  highFull: 5, highZero: 35,
  accVolX: 1.5, accDays: 50,
  earnFull: 40,
  extOk: 10, extZero: 30,
  strong: 70, average: 50,
};

/** Fill in missing / invalid values with the defaults (e.g. older saved settings). */
export function normalizeLeadershipParams(p: Partial<LeadershipParams> | undefined): LeadershipParams {
  const d = DEFAULT_LEADERSHIP_PARAMS, n = (v: unknown, def: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
  const w = p?.weights, r = p?.rsPeriods;
  const out: LeadershipParams = {
    weights: { rs: n(w?.rs, d.weights.rs, 0, 100), high: n(w?.high, d.weights.high, 0, 100), trend: n(w?.trend, d.weights.trend, 0, 100), acc: n(w?.acc, d.weights.acc, 0, 100), earn: n(w?.earn, d.weights.earn, 0, 100), ext: n(w?.ext, d.weights.ext, 0, 100) },
    rsPeriods: { w1: n(r?.w1, d.rsPeriods.w1, 0, 100), m1: n(r?.m1, d.rsPeriods.m1, 0, 100), m3: n(r?.m3, d.rsPeriods.m3, 0, 100), m6: n(r?.m6, d.rsPeriods.m6, 0, 100) },
    rsPeerShare: n(p?.rsPeerShare, d.rsPeerShare, 0, 100),
    highFull: n(p?.highFull, d.highFull, 0, 50), highZero: n(p?.highZero, d.highZero, 1, 90),
    accVolX: n(p?.accVolX, d.accVolX, 1, 5), accDays: Math.round(n(p?.accDays, d.accDays, 10, 120)),
    earnFull: n(p?.earnFull, d.earnFull, 1, 500),
    extOk: n(p?.extOk, d.extOk, 0, 50), extZero: n(p?.extZero, d.extZero, 1, 100),
    strong: n(p?.strong, d.strong, 1, 100), average: n(p?.average, d.average, 0, 100),
  };
  if (Object.values(out.weights).every(v => v === 0)) out.weights = { ...d.weights };
  if (Object.values(out.rsPeriods).every(v => v === 0)) out.rsPeriods = { ...d.rsPeriods };
  if (out.highZero <= out.highFull) out.highZero = out.highFull + 1;
  if (out.extZero <= out.extOk) out.extZero = out.extOk + 1;
  if (out.average > out.strong) out.average = out.strong;
  return out;
}

export type Leadership = {
  symbol: string;
  score: number; // 0–100
  rank: number; // 1 = best in the sector
  tier: "Strong" | "Average" | "Weak";
  parts: Record<LeadershipPart, number>; // points earned per part
  max: Record<LeadershipPart, number>; // points available per part (sum 100)
  rsVsIndex: number; // weighted RS vs the index, %
  rsBy: Record<RsSpan, number | null>; // plain RS vs the index over 1W / 1M / 3M of daily closes, % (null = not enough history)
  rsHighs?: string[]; // days (YYYY-MM-DD, IST) the RS line (stock ÷ benchmark) made a new 52-week high: the blue dots on daily charts
  rsStrong?: RsStrong[]; // periods the RS line was strong (above its rising 50-day average): green zones on daily charts
  good: string[]; // plain-language reasons for
  bad: string[]; // and against
};
export type LeadershipInput = { symbol: string; bars: Bar[]; price: number; high52: number | null; info?: StockInfo | undefined };

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(0)}%`;
const ret = (c: number[], n: number) => (c.length > n ? (c.at(-1)! / c.at(-1 - n)! - 1) * 100 : null);

/** Trading days in each span of the 1W / 1M / 3M RS line on the chart cards. */
export const RS_SPANS = { w1: 5, m1: 21, m3: 63 } as const;
export type RsSpan = keyof typeof RS_SPANS;
const RS_KEYS = Object.keys(RS_SPANS) as RsSpan[];

/** RS vs the index over each span, from daily closes (oldest first). */
export function rsBySpans(closes: number[], indexCloses: number[]): Record<RsSpan, number | null> {
  return Object.fromEntries(RS_KEYS.map(k => [k, relativeStrength(ret(closes, RS_SPANS[k]), ret(indexCloses, RS_SPANS[k]))])) as Record<RsSpan, number | null>;
}

/** Weighted return over 1W / 1M / 3M / 6M (mix from the settings). Missing periods
 *  (recent listings) borrow the nearest one available. */
export function weightedReturn(closes: number[], mix: LeadershipParams["rsPeriods"] = DEFAULT_LEADERSHIP_PARAMS.rsPeriods) {
  const r = [ret(closes, 5), ret(closes, 21), ret(closes, 63), ret(closes, 126)];
  const pick = (i: number, order: number[]) => r[i] ?? order.map(j => r[j]).find(v => v != null) ?? 0;
  const tot = mix.w1 + mix.m1 + mix.m3 + mix.m6 || 1;
  return (mix.w1 * pick(0, [1, 2, 3]) + mix.m1 * pick(1, [2, 0, 3]) + mix.m3 * pick(2, [1, 3, 0]) + mix.m6 * pick(3, [2, 1, 0])) / tot;
}

/** Scores every stock of one sector; `indexCloses` are the benchmark's daily closes. */
export function scoreLeadership(stocks: LeadershipInput[], indexCloses: number[], params?: Partial<LeadershipParams>): Leadership[] {
  const P = normalizeLeadershipParams(params);
  const wSum = Object.values(P.weights).reduce((a, v) => a + v, 0);
  const max = Object.fromEntries(LEADERSHIP_PARTS.map(p => [p.k, (P.weights[p.k] / wSum) * 100])) as Record<LeadershipPart, number>;
  const idxW = weightedReturn(indexCloses, P.rsPeriods);  const feats = stocks.filter(s => s.bars.length >= 2).map(s => {
    const b = s.bars, last = b.at(-1)!, w = weightedReturn(b.map(x => x.c), P.rsPeriods);
    // heavy-volume up / down days and up/down volume over the last accDays days
    let accDays = 0, distDays = 0, upV = 0, dnV = 0;
    for (let i = Math.max(1, b.length - P.accDays); i < b.length; i++) {
      const prev = b.slice(Math.max(0, i - P.accDays), i), avg = prev.reduce((t, y) => t + y.v, 0) / prev.length;
      const up = b[i]!.c > b[i - 1]!.c, dn = b[i]!.c < b[i - 1]!.c;
      if (up) upV += b[i]!.v; if (dn) dnV += b[i]!.v;
      if (prev.length >= 20 && b[i]!.v >= P.accVolX * avg) { if (up) accDays++; else if (dn) distDays++; }
    }
    const ago = b.length > 10 ? b.at(-11)! : null;
    return {
      s, w, rsIdx: ((1 + w / 100) / (1 + idxW / 100) - 1) * 100, short: b.length < 63,
      off: s.high52 ? Math.max(0, (1 - s.price / s.high52) * 100) : null,
      e21: last.e21, e50: last.e50,
      e21Up: ago?.e21 != null && last.e21 != null && last.e21 > ago.e21, e50Up: ago?.e50 != null && last.e50 != null && last.e50 > ago.e50,
      ext: last.e50 ? (s.price / last.e50 - 1) * 100 : null,
      accDays, distDays, ud: dnV ? upV / dnV : null,
    };
  });
  const byW = [...feats].sort((a, b) => a.w - b.w);
  const peerShare = P.rsPeerShare / 100;
  // Near-high curve: 1 at highFull, ~0.53 a third of the way to highZero, 0 at highZero (the original shape).
  const knee = P.highFull + (P.highZero - P.highFull) / 3, kneeV = 8 / 15;
  const highFrac = (off: number) => off <= P.highFull ? 1 : off <= knee ? 1 - (1 - kneeV) * (off - P.highFull) / (knee - P.highFull) : off <= P.highZero ? kneeV * (1 - (off - knee) / (P.highZero - knee)) : 0;

  const out = feats.map(f => {
    const peer = feats.length > 1 ? byW.indexOf(f) / (feats.length - 1) : 1;
    const off = f.off ?? 100, sales = f.s.info?.salesQtrVarPct ?? null, pat = f.s.info?.profitQtrVarPct ?? null;
    // each part as a 0–1 fraction, then × its points
    const frac: Record<LeadershipPart, number> = {
      rs: peerShare * peer + (1 - peerShare) * clamp((f.rsIdx + 20) / 40),
      high: highFrac(off),
      trend: ((f.e21 != null && f.s.price > f.e21 ? 5 : 0) + (f.e21 != null && f.e50 != null && f.e21 > f.e50 ? 5 : 0) + (f.e50Up ? 3 : 0) + (f.e21Up ? 2 : 0)) / 15,
      acc: (0.6 * (f.ud == null ? 0.5 : clamp((f.ud - 0.8) / 0.8))) + 0.4 * clamp((f.accDays - f.distDays + 2) / 6),
      earn: 0.5 * (sales == null ? 0.5 : clamp(sales / P.earnFull)) + 0.5 * (pat == null ? 0.5 : clamp(pat / P.earnFull)),
      ext: f.ext == null ? 0.5 : f.ext < 0 ? 0.6 : f.ext <= P.extOk ? 1 : f.ext <= P.extZero ? 1 - (f.ext - P.extOk) / (P.extZero - P.extOk) : 0,
    };
    const parts = Object.fromEntries(LEADERSHIP_PARTS.map(p => [p.k, Math.round(Math.max(0, frac[p.k]) * max[p.k] * 10) / 10])) as Record<LeadershipPart, number>;
    const good: string[] = [], bad: string[] = [];
    if (f.rsIdx > 10) good.push(`beats the index by ${pct(f.rsIdx)}`); else if (f.rsIdx < -5) bad.push(`lags the index by ${pct(f.rsIdx)}`);
    if (off <= 10) good.push(off < 0.5 ? "at its 52W high" : `${off.toFixed(0)}% from 52W high`); else if (off > 25) bad.push(`${off.toFixed(0)}% below 52W high`);
    if (frac.trend >= 13 / 15) good.push("strong uptrend (price > 21 > 50 EMA, rising)"); else if (frac.trend <= 5 / 15) bad.push("below its EMAs / downtrend");
    if (f.accDays - f.distDays >= 3) good.push(`${f.accDays} big buying days vs ${f.distDays} selling`); else if (f.distDays > f.accDays) bad.push(`${f.distDays} big selling days vs ${f.accDays} buying`);
    if (sales != null && pat != null && sales >= 30 && pat >= 30) good.push(`sales ${pct(sales)}, PAT ${pct(pat)}`);
    else if ((sales != null && sales < 0) || (pat != null && pat < 0)) bad.push(`weak results (sales ${sales == null ? "–" : pct(sales)}, PAT ${pat == null ? "–" : pct(pat)})`);
    if (f.ext != null && f.ext > P.extOk + (P.extZero - P.extOk) * 0.75) bad.push(`stretched ${f.ext.toFixed(0)}% above 50 EMA`);
    if (f.short) bad.push("short history (listed recently)");
    const score = Math.round(Object.values(parts).reduce((a, v) => a + v, 0));
    const tier: Leadership["tier"] = score >= P.strong ? "Strong" : score >= P.average ? "Average" : "Weak";
    const rsBy = rsBySpans(f.s.bars.map(x => x.c), indexCloses);
    return { symbol: f.s.symbol, score, rank: 0, tier, parts, max, rsVsIndex: Math.round(f.rsIdx * 100) / 100, rsBy, good, bad };
  });
  out.sort((a, b) => b.score - a.score).forEach((x, i) => (x.rank = i + 1));
  return out;
}
