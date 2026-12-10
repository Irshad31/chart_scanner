// Market breadth from NSE daily bhavcopies: advances/declines, % of stocks above their
// 21/50/200-day simple moving averages and 50-day EMA, new 52-week highs/lows and big moves, day by day.
import type { DayCols, SegmentKey } from "./nse-files";

/** First day shown; the year of history before it feeds the 200 DMA, the 50 EMA and the 52-week window. */
export const DISPLAY_FROM = "2019-01-01";
const WINDOW_52W = 250; // sessions in a 52-week high/low
const MIN_HISTORY = 120; // a stock needs this many sessions of data before its highs/lows count (new listings would flood "new highs")
const BIG_MOVE = 4; // %
const SPLIT_GAP = 0.02; // NSE's previous close differs from the last close by more than this → corporate action
const MAS = [["d21", 21], ["d50", 50], ["d200", 200]] as const;
const EMA_LEN = 50, EMA_K = 2 / (EMA_LEN + 1); // seeded with the 50-day SMA, then the standard EMA
export type MaKey = "d21" | "d50" | "d200" | "e50";

export type SegmentRow = { key: SegmentKey | "rest"; label: string; stocks: number; adv: number; dec: number; p50: number | null; p50e: number | null; p200: number | null; newHighs: number; newLows: number };
export type Breadth = {
  dates: string[];
  adv: number[]; dec: number[]; unch: number[]; up4: number[]; dn4: number[];
  newHighs: number[]; newLows: number[];
  adLine: number[]; // running total of advances − declines over the dates shown
  above: Record<MaKey, Array<number | null>>; // % of stocks with enough history
  aboveCount: Record<MaKey, number[]>;
  segments: SegmentRow[];
};

/**
 * `days` oldest first. `universe`: symbols to count. `segments`: symbol → segment for the
 * table (stocks in the universe but in no segment go to "Rest of NSE").
 */
export function computeBreadth(days: DayCols[], universe: Set<string>, segments: Map<string, SegmentKey>, segmentLabels: Array<{ key: SegmentKey; label: string }>): Breadth {
  const first = days.findIndex(d => d.date >= DISPLAY_FROM), T = days.length, start = first < 0 ? T : first, N = T - start, lastDi = T - 1;
  const zeros = () => new Array<number>(N).fill(0);
  const adv = zeros(), dec = zeros(), unch = zeros(), up4 = zeros(), dn4 = zeros(), newHighs = zeros(), newLows = zeros();

  // ---- pass 1: advances/declines and big moves straight from each day; count rows per symbol
  const count = new Map<string, number>(), seen = new Map<string, number>(); // seen: last day counted (one row per stock per day)
  days.forEach((d, di) => {
    const j = di - start;
    for (let i = 0; i < d.sym.length; i++) {
      const sym = d.sym[i]!;
      if (!universe.has(sym) || seen.get(sym) === di) continue;
      seen.set(sym, di);
      count.set(sym, (count.get(sym) ?? 0) + 1);
      if (j < 0) continue;
      const c = d.c[i]!, p = d.p[i]!, chg = (c / p - 1) * 100;
      if (c > p) adv[j]!++; else if (c < p) dec[j]!++; else unch[j]!++;
      if (chg >= BIG_MOVE) up4[j]!++; else if (chg <= -BIG_MOVE) dn4[j]!++;
    }
  });

  // ---- pass 2: per-symbol series in typed arrays (one entry per traded day)
  type S = { n: number; di: Int32Array; h: Float32Array; l: Float32Array; c: Float32Array; raw: Float32Array; p: Float32Array };
  const bySym = new Map<string, S>();
  for (const [sym, n] of count) bySym.set(sym, { n: 0, di: new Int32Array(n), h: new Float32Array(n), l: new Float32Array(n), c: new Float32Array(n), raw: new Float32Array(n), p: new Float32Array(n) });
  days.forEach((d, di) => {
    for (let i = 0; i < d.sym.length; i++) {
      const s = bySym.get(d.sym[i]!);
      if (!s || (s.n > 0 && s.di[s.n - 1] === di)) continue; // first series seen for a day wins
      const k = s.n++;
      s.di[k] = di; s.h[k] = d.h[i]!; s.l[k] = d.l[i]!; s.c[k] = d.c[i]!; s.raw[k] = d.c[i]!; s.p[k] = d.p[i]!;
    }
  });

  const ab = { d21: zeros(), d50: zeros(), d200: zeros(), e50: zeros() }, el = { d21: zeros(), d50: zeros(), d200: zeros(), e50: zeros() };
  const segKeys = [...segmentLabels.map(s => s.key), "rest" as const];
  const seg = new Map(segKeys.map(k => [k, { stocks: 0, adv: 0, dec: 0, ab50: 0, el50: 0, ab50e: 0, el50e: 0, ab200: 0, el200: 0, newHighs: 0, newLows: 0 }]));
  let pre = new Float64Array(0), qMax = new Int32Array(0), qMin = new Int32Array(0);

  for (const [sym, s] of bySym) {
    const n = s.n;
    if (!n) continue;
    // Back-adjust for splits/bonuses: NSE's previous close is adjusted on the ex-date.
    let f = 1;
    for (let k = n - 1; k >= 1; k--) {
      const ratio = s.p[k]! / s.raw[k - 1]!;
      if (ratio > 0 && Math.abs(ratio - 1) > SPLIT_GAP) f *= ratio;
      if (f !== 1) { s.c[k - 1]! *= f; s.h[k - 1]! *= f; s.l[k - 1]! *= f; }
    }
    if (pre.length < n + 1) { pre = new Float64Array(n + 1); qMax = new Int32Array(n); qMin = new Int32Array(n); }
    for (let k = 0; k < n; k++) pre[k + 1] = pre[k]! + s.c[k]!;
    // sliding 52-week max high / min low over the previous sessions (monotonic deques of positions)
    let hMax = 0, tMax = 0, hMin = 0, tMin = 0;
    const firstDi = s.di[0]!, sg = seg.get(segments.get(sym) ?? "rest");
    let ema = 0;
    for (let k = 0; k < n; k++) {
      const di = s.di[k]!;
      if (k + 1 === EMA_LEN) ema = pre[EMA_LEN]! / EMA_LEN; else if (k >= EMA_LEN) ema += EMA_K * (s.c[k]! - ema);
      while (hMax < tMax && s.di[qMax[hMax]!]! < di - WINDOW_52W) hMax++;
      while (hMin < tMin && s.di[qMin[hMin]!]! < di - WINDOW_52W) hMin++;
      if (di >= start) {
        const j = di - start, isLast = di === lastDi;
        for (const [key, len] of MAS) {
          if (k + 1 < len) continue;
          const above = s.c[k]! > (pre[k + 1]! - pre[k + 1 - len]!) / len;
          el[key][j]!++; if (above) ab[key][j]!++;
          if (isLast && sg) { if (key === "d50") { sg.el50++; if (above) sg.ab50++; } else if (key === "d200") { sg.el200++; if (above) sg.ab200++; } }
        }
        if (k + 1 >= EMA_LEN) {
          const above = s.c[k]! > ema;
          el.e50[j]!++; if (above) ab.e50[j]!++;
          if (isLast && sg) { sg.el50e++; if (above) sg.ab50e++; }
        }
        let nh = false, nl = false;
        if (di - firstDi >= MIN_HISTORY && hMax < tMax) {
          nh = s.h[k]! > s.h[qMax[hMax]!]!;
          nl = s.l[k]! < s.l[qMin[hMin]!]!;
          if (nh) newHighs[j]!++;
          if (nl) newLows[j]!++;
        }
        if (isLast && sg) { const c = s.raw[k]!, p = s.p[k]!; sg.stocks++; if (c > p) sg.adv++; else if (c < p) sg.dec++; if (nh) sg.newHighs++; if (nl) sg.newLows++; }
      }
      while (tMax > hMax && s.h[qMax[tMax - 1]!]! <= s.h[k]!) tMax--;
      qMax[tMax++] = k;
      while (tMin > hMin && s.l[qMin[tMin - 1]!]! >= s.l[k]!) tMin--;
      qMin[tMin++] = k;
    }
  }

  let run = 0;
  const adLine = adv.map((a, j) => (run += a - dec[j]!));
  const pctOf = (a: number[], e: number[]) => a.map((x, j) => (e[j] ? Math.round((x / e[j]!) * 1000) / 10 : null));
  const pct1 = (a: number, e: number) => (e ? Math.round((a / e) * 1000) / 10 : null);
  const labels = new Map<string, string>([...segmentLabels.map(s => [s.key, s.label] as const), ["rest", "Rest of NSE"]]);
  return {
    dates: days.slice(start).map(d => d.date),
    adv, dec, unch, up4, dn4, newHighs, newLows, adLine,
    above: { d21: pctOf(ab.d21, el.d21), d50: pctOf(ab.d50, el.d50), d200: pctOf(ab.d200, el.d200), e50: pctOf(ab.e50, el.e50) },
    aboveCount: ab,
    segments: segKeys.map(k => { const x = seg.get(k)!; return { key: k, label: labels.get(k)!, stocks: x.stocks, adv: x.adv, dec: x.dec, p50: pct1(x.ab50, x.el50), p50e: pct1(x.ab50e, x.el50e), p200: pct1(x.ab200, x.el200), newHighs: x.newHighs, newLows: x.newLows }; }).filter(x => x.stocks > 0),
  };
}
