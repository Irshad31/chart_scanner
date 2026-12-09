/**
 * VCP (Volatility Contraction Pattern) intraday scanner: a TypeScript port of the reference
 * implementation in "VCP Scanner Spec" (Appendix A, vcp.js). Pure function, no I/O.
 * Input: 1-minute OHLCV bars. Output: ranked VCP candidates per timeframe (1, 5, 10 min).
 * Bar format: [tsUtcSeconds (bar OPEN time), open, high, low, close, volume].
 *
 * Rules R1–R10, the score and the defaults are kept exactly as the spec writes them (its
 * regression results depend on them). Additions, which change no result: each candidate and
 * contraction also carries UTC timestamps (the spec allows ISO/epoch times alongside the
 * display strings) so the page can draw it.
 *
 * This app's addition, off by default (so the spec's output is unchanged): `clean: true` also
 * checks each candidate against a stricter, textbook VCP shape (see cleanWhy) and marks it
 * `clean`, with `notClean` saying why not. The best clean candidates are kept even when a
 * higher-scoring unclean one overlaps them.
 */
import { bucketBars, type Bar } from "../bars/buckets.ts";
export type { Bar };

export const DEFAULTS = {
  tfs: [1, 5, 10],                          // timeframes in minutes (built from 1m bars)
  sessionStartSec: 9 * 3600 + 15 * 60,      // 09:15 local session open (seconds of day)
  tzOffsetSec: 19800,                       // IST = UTC+05:30
  pivotN: { 1: [3, 5, 8, 12], 5: [2, 3, 4], 10: [1, 2, 3] } as Record<number, number[]>,   // fractal pivot strengths
  zz: { 1: [3, 5, 8], 5: [2, 3, 5], 10: [2, 3] } as Record<number, number[]>,             // zigzag thresholds (x noise)
  noiseMult: { 1: 4, 5: 3, 10: 3 } as Record<number, number>,  // first contraction must be >= noiseMult * median bar range
  minFirstDepth: 0.004,                     // ...and >= 0.4%
  minBars: { 1: 15, 5: 6, 10: 5 } as Record<number, number>,   // min bars from base high to last low
  maxLastToFirst: 0.6,                      // last contraction <= 60% of first
  pivotPosition: 0.5,                       // pivot must be in upper half of the base
  undercutTol: 0.002,                       // lows may undercut first low by <= 0.2%
  baseHighTol: [0.002, 0.005, 0.3] as [number, number, number], // [min, max, fraction of first depth] a later high may exceed base high
  requireUptrend: true, trendEma: 20,       // EMA(trendEma) rising and base high above it
  topN: 3,
  clean: false,                             // this app: mark candidates that pass the clean-VCP checks (cleanWhy)
  cleanMinLast: 1,                          // ...whose last pullback is at least this many median bar ranges deep
};
export type Defaults = typeof DEFAULTS;
export type ScanConfig = Partial<Defaults> & { winStart: number; focusStart: number };

export type ContractionOut = { highTime: string; high: number; lowTime: string; low: number; depthPct: number; tentative: boolean; highTs: number; lowTs: number };
export type Candidate = {
  score: number; swingSet: string; status: "breakout" | "forming";
  start: string; baseHigh: number; pivot: number; lastLow: number;
  contractions: ContractionOut[];
  priorAdvancePct: number; volDryUp: number;
  breakoutTime: string | null; breakoutVolX: number | null;
  maxAfterBreakoutPct: number | null; closeVsPivotPct: number;
  startTs: number; breakoutTs: number | null;
  /** Only with cfg.clean: passes the clean-VCP checks; otherwise notClean says which one failed. */
  clean?: boolean; notClean?: string | null;
};
export type TfResult = { tf: number; bars: number; noisePct: number; candidates: number; top: Candidate[] };

type Pivot = { i: number; t: "H" | "L"; p: number; tentative?: boolean };
type C = { hi: number; hiIdx: number; lo: number; loIdx: number; depth: number; tentative: boolean };
type Cand = Candidate & { _i0: number; _iEnd: number };

/** 1-minute bars to tf-minute bars, buckets aligned to the 09:15 open, never spanning two days (shared helper). */
export function aggregate(bars: Bar[], tf: number, cfg: Pick<Defaults, "tzOffsetSec" | "sessionStartSec"> = DEFAULTS): Bar[] {
  if (tf === 1) return bars.map(b => b.slice() as Bar);
  return bucketBars(bars, tf, cfg).map(x => [x.ts, x.o, x.h, x.l, x.c, x.v] as Bar);
}

export function scanVCP(raw: Bar[], userCfg: ScanConfig): TfResult[] {
  const cfg = Object.assign({}, DEFAULTS, userCfg || {}) as Defaults & { winStart: number; focusStart: number };
  const OFF = cfg.tzOffsetSec;
  const { winStart, focusStart } = cfg;     // UTC seconds: earliest base start, day the pattern must end on
  const fmt = (t: number) => { const d = new Date((t + OFF) * 1000).toISOString(); return d.slice(5, 10).replace("-", "/") + " " + d.slice(11, 16); };

  // Fractal pivots: a high/low that is the extreme of n bars on each side. Alternated, plus one tentative edge pivot.
  function pivots(B: Bar[], n: number): Pivot[] {
    const P: Pivot[] = [];
    for (let i = n; i < B.length - n; i++) {
      let isH = true, isL = true;
      for (let j = i - n; j <= i + n && (isH || isL); j++) {
        if (j === i) continue;
        if (j < i ? B[j]![2] >= B[i]![2] : B[j]![2] > B[i]![2]) isH = false;
        if (j < i ? B[j]![3] <= B[i]![3] : B[j]![3] < B[i]![3]) isL = false;
      }
      if (isH) P.push({ i, t: "H", p: B[i]![2] });
      if (isL) P.push({ i, t: "L", p: B[i]![3] });
    }
    const A: Pivot[] = [];
    for (const x of P) {
      const last = A[A.length - 1];
      if (last && last.t === x.t) { if ((x.t === "H" && x.p >= last.p) || (x.t === "L" && x.p <= last.p)) A[A.length - 1] = x; }
      else A.push(x);
    }
    const last = A[A.length - 1];
    if (last && last.i < B.length - 1) {
      let bi = -1;
      for (let i = last.i + 1; i < B.length; i++)
        if (last.t === "H" ? (bi < 0 || B[i]![3] < B[bi]![3]) : (bi < 0 || B[i]![2] > B[bi]![2])) bi = i;
      if (bi >= 0) A.push({ i: bi, t: last.t === "H" ? "L" : "H", p: last.t === "H" ? B[bi]![3] : B[bi]![2], tentative: true });
    }
    return A;
  }

  // ZigZag: swing reverses only after a move of at least thr (fraction). Ignores small wiggles inside a bigger pullback.
  function zigzag(B: Bar[], thr: number): Pivot[] {
    const A: Pivot[] = []; let dir = 0, ext: Pivot | null = null, hiI = 0, loI = 0;
    for (let i = 1; i < B.length; i++) {
      if (dir === 0) {
        if (B[i]![2] > B[hiI]![2]) hiI = i;
        if (B[i]![3] < B[loI]![3]) loI = i;
        if (B[hiI]![2] >= B[loI]![3] * (1 + thr)) {
          if (loI < hiI) { A.push({ i: loI, t: "L", p: B[loI]![3] }); dir = 1; ext = { i: hiI, t: "H", p: B[hiI]![2] }; }
          else { A.push({ i: hiI, t: "H", p: B[hiI]![2] }); dir = -1; ext = { i: loI, t: "L", p: B[loI]![3] }; }
        }
      } else if (dir === 1 && ext) {
        if (B[i]![2] > ext.p) ext = { i, t: "H", p: B[i]![2] };
        else if (B[i]![3] <= ext.p * (1 - thr)) { A.push(ext); dir = -1; ext = { i, t: "L", p: B[i]![3] }; }
      } else if (ext) {
        if (B[i]![3] < ext.p) ext = { i, t: "L", p: B[i]![3] };
        else if (B[i]![2] >= ext.p * (1 + thr)) { A.push(ext); dir = 1; ext = { i, t: "H", p: B[i]![2] }; }
      }
    }
    if (ext) A.push(Object.assign({ tentative: true }, ext));
    return A;
  }

  const avgVol = (B: Bar[], a: number, b: number) => { let s = 0, n = 0; for (let i = Math.max(0, a); i <= Math.min(B.length - 1, b); i++) { s += B[i]![5]; n++; } return n ? s / n : 0; };
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  type Ctx = { B: Bar[]; tf: number; noise: number; minFirst: number; minBars: number; ema: number[] };

  function scanTF(tf: number): TfResult {
    const B = aggregate(raw, tf, cfg);
    const ranges = B.filter(b => b[0] >= winStart).map(b => (b[2] - b[3]) / b[4]).sort((a, b) => a - b);
    const noise = ranges[Math.floor(ranges.length / 2)] || 0.001;
    const ctx: Ctx = {
      B, tf, noise,
      minFirst: Math.max((cfg.noiseMult[tf] || 3) * noise, cfg.minFirstDepth),
      minBars: cfg.minBars[tf] || 5,
      ema: (() => { const k = 2 / (cfg.trendEma + 1), e: number[] = []; B.forEach((b, i) => e.push(i ? b[4] * k + e[i - 1]! * (1 - k) : b[4])); return e; })(),
    };
    const sets: Array<[string, Pivot[]]> = (cfg.pivotN[tf] || []).map(n => ["f" + n, pivots(B, n)] as [string, Pivot[]])
      .concat((cfg.zz[tf] || []).map(m => ["z" + m, zigzag(B, m * noise)] as [string, Pivot[]]));
    const cands: Cand[] = [];
    for (const [setName, P] of sets) {
      for (let a = 0; a < P.length; a++) {
        if (P[a]!.t !== "H" || B[P[a]!.i]![0] < winStart) continue;
        const H0 = P[a]!.p, i0 = P[a]!.i, Cs: C[] = [];
        let hi = H0, hiIdx = i0;
        for (let j = a + 1; j < P.length; j += 2) {
          const L = P[j]!;
          if (L.t !== "L" || L.p >= hi) break;
          if (Cs.length && L.p < Cs[Cs.length - 1]!.lo) {          // lower low = same pullback continuing -> merge
            const lc = Cs[Cs.length - 1]!;
            if (hi > lc.hi) { lc.hi = hi; lc.hiIdx = hiIdx; }
            lc.lo = L.p; lc.loIdx = L.i; lc.depth = (lc.hi - L.p) / lc.hi; lc.tentative = !!L.tentative;
          } else Cs.push({ hi, hiIdx, lo: L.p, loIdx: L.i, depth: (hi - L.p) / hi, tentative: !!L.tentative });
          if (Cs.length >= 2) {
            const r = evaluate(ctx, Cs.map(c => Object.assign({}, c)), i0, H0, setName);
            if (r) cands.push(r);
          }
          const nh = P[j + 1];
          const [tMin, tMax, tFrac] = cfg.baseHighTol;
          if (!nh || nh.p > H0 * (1 + Math.min(tMax, Math.max(tMin, tFrac * Cs[0]!.depth)))) break;  // cleared base high
          hi = nh.p; hiIdx = nh.i;
        }
      }
    }
    cands.sort((x, y) => y.score - x.score);
    const pick = (list: Cand[]) => {
      const kept: Cand[] = [];
      for (const c of list) {
        const ov = kept.some(k => { const s = Math.max(k._i0, c._i0), e = Math.min(k._iEnd, c._iEnd); return (e - s) > 0.5 * Math.min(k._iEnd - k._i0, c._iEnd - c._i0); });
        if (!ov) kept.push(c);
        if (kept.length >= cfg.topN) break;
      }
      return kept;
    };
    let kept = pick(cands);
    // With clean on, also the best clean candidates, which an overlapping unclean one may have pushed out.
    if (cfg.clean) { const both = new Set([...kept, ...pick(cands.filter(c => c.clean))]); kept = cands.filter(c => both.has(c)); }
    return {
      tf, bars: B.length, noisePct: +(noise * 100).toFixed(3), candidates: cands.length,
      top: kept.map(k => { const o: Partial<Cand> = Object.assign({}, k); delete o._i0; delete o._iEnd; return o as Candidate; }),
    };
  }

  /** Clean VCP (this app, not the spec): every pullback starts near the top of the base and is smaller than the one
   *  before, and the last one is a real pullback, not noise. Lows already only rise (a lower low merges into the
   *  pullback it continues). Returns why a candidate is not clean, or null. */
  function cleanWhy(Cs: C[], d: number[], H0: number, L1: number, noise: number): string | null {
    const mid = L1 + 0.5 * (H0 - L1);
    for (let k = 1; k < Cs.length; k++) {
      if (Cs[k]!.hi > H0) return "a later high is above the base high (a range, not a base)";
      if (Cs[k]!.hi < mid) return "a pullback starts in the lower half of the base (a rebound, not a base)";
      if (d[k]! >= d[k - 1]!) return "a pullback is not smaller than the one before";
    }
    if (d[d.length - 1]! < cfg.cleanMinLast * noise) return "the last pullback is smaller than a typical bar (the stop sits in noise)";
    return null;
  }

  function evaluate(ctx: Ctx, Cs: C[], i0: number, H0: number, setName: string): Cand | null {
    const { B, minFirst, minBars, ema } = ctx;
    const m = Cs.length, d = Cs.map(c => c.depth);
    if (d[0]! < minFirst) return null;                                   // R1 first pullback big enough
    if (d[m - 1]! > cfg.maxLastToFirst * d[0]!) return null;             // R2 real contraction
    let viol = 0; for (let k = 1; k < m; k++) if (d[k]! > d[k - 1]!) viol++;
    if (viol > (m >= 4 ? 1 : 0)) return null;                            // R3 depths shrink
    if (Cs.some(c => c.loIdx <= c.hiIdx)) return null;                   // R4 no single-bar contractions
    const L1 = Cs[0]!.lo, pivot = Cs[m - 1]!.hi, lastLo = Cs[m - 1]!.lo, lastLoIdx = Cs[m - 1]!.loIdx;
    if (Cs.some(c => c.lo < L1 * (1 - cfg.undercutTol))) return null;   // R5 no undercut of base low
    if (pivot < L1 + cfg.pivotPosition * (H0 - L1)) return null;         // R6 pivot near top of base
    if (lastLoIdx - i0 < minBars) return null;                           // R7 minimum duration
    if (cfg.requireUptrend) {                                            // R8 prior uptrend
      if (i0 < cfg.trendEma) return null;                                //    not enough history to judge trend
      const back = i0 - cfg.trendEma;
      if (!(ema[i0]! >= ema[back]! && H0 > ema[i0]!)) return null;
    }
    let bIdx = -1, failed = false;                                       // breakout / invalidation
    for (let i = lastLoIdx + 1; i < B.length; i++) {
      if (B[i]![3] < lastLo) { failed = true; break; }
      if (B[i]![4] > pivot) { bIdx = i; break; }
    }
    if (failed) return null;                                             // R9 last low broken before breakout
    const endIdx = bIdx >= 0 ? bIdx : B.length - 1;
    if (B[endIdx]![0] < focusStart) return null;                         // R10 completes on focus day
    if (bIdx < 0 && B[lastLoIdx]![0] < focusStart) return null;
    const look = Math.max(lastLoIdx - i0, 20);
    let minLow = Infinity; for (let i = Math.max(0, i0 - look); i < i0; i++) minLow = Math.min(minLow, B[i]![3]);
    const advance = isFinite(minLow) ? (H0 - minLow) / minLow : 0;
    const v1 = avgVol(B, Cs[0]!.hiIdx, Cs[0]!.loIdx), vLast = avgVol(B, Cs[m - 1]!.hiIdx, bIdx >= 0 ? bIdx - 1 : B.length - 1);
    const vBase = avgVol(B, i0, endIdx - 1), vr = v1 ? vLast / v1 : 1;
    const bvr = bIdx >= 0 && vBase ? B[bIdx]![5] / vBase : null;
    let maxAfter: number | null = null; const closeEnd = B[B.length - 1]![4];
    if (bIdx >= 0) { maxAfter = -Infinity; for (let i = bIdx; i < B.length; i++) maxAfter = Math.max(maxAfter, B[i]![2]); }
    const ratio = d[m - 1]! / d[0]!;
    const score =
      (({ 2: 10, 3: 18 } as Record<number, number>)[m] || 22) +  // number of contractions
      25 * (1 - viol / (m - 1)) +                   // monotonic shrinking
      15 * clamp((0.6 - ratio) / 0.45) +            // tightness of last vs first
      15 * clamp((1 - vr) / 0.5) +                  // volume dry-up
      10 * clamp(advance / d[0]! / 2) +             // strength of prior advance
      (bvr != null ? 13 * clamp((bvr - 1) / 1.5) : 0); // breakout volume
    return {
      score: Math.round(score), swingSet: setName, status: bIdx >= 0 ? "breakout" : "forming",
      start: fmt(B[i0]![0]), baseHigh: +H0.toFixed(2), pivot: +pivot.toFixed(2), lastLow: +lastLo.toFixed(2),
      contractions: Cs.map(c => ({ highTime: fmt(B[c.hiIdx]![0]), high: +c.hi.toFixed(2), lowTime: fmt(B[c.loIdx]![0]),
        low: +c.lo.toFixed(2), depthPct: +(c.depth * 100).toFixed(2), tentative: c.tentative, highTs: B[c.hiIdx]![0], lowTs: B[c.loIdx]![0] })),
      priorAdvancePct: +(advance * 100).toFixed(2), volDryUp: +vr.toFixed(2),
      breakoutTime: bIdx >= 0 ? fmt(B[bIdx]![0]) : null, breakoutVolX: bvr != null ? +bvr.toFixed(2) : null,
      maxAfterBreakoutPct: maxAfter != null ? +((maxAfter / pivot - 1) * 100).toFixed(2) : null,
      closeVsPivotPct: +((closeEnd / pivot - 1) * 100).toFixed(2),
      startTs: B[i0]![0], breakoutTs: bIdx >= 0 ? B[bIdx]![0] : null,
      ...(cfg.clean ? (() => { const why = cleanWhy(Cs, d, H0, L1, ctx.noise); return { clean: why == null, notClean: why }; })() : {}),
      _i0: i0, _iEnd: endIdx,
    };
  }

  return cfg.tfs.map(scanTF);
}
