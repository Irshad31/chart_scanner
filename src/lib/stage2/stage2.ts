/**
 * Stage 2 (Weinstein stage analysis) intraday detector: a TypeScript port of the reference
 * implementation in "Stage 2 Intraday Detector" spec v1.0 (Appendix A, stage2.js). Pure, no I/O.
 * Input: 1-minute OHLCV bars. Output: stage timeline + Stage 2 events per timeframe (1 and 5 min).
 * Bar format: [tsUtcSeconds (bar OPEN time), open, high, low, close, volume].
 *
 * Stage of a bar (after the MA has warmed up):
 *   2 = close above a RISING moving average      (advancing)
 *   4 = close below a FALLING moving average     (declining)
 *   1 = anything else, when the last trend stage was 4 (basing)
 *   3 = anything else, when the last trend stage was 2 (topping)
 * A Stage 2 "turn" is the bar where the confirmed stage becomes 2.
 * A Stage 2 "breakout" is the first bar after the turn that closes above the base high on volume.
 *
 * Rules S1–S3, E1–E5, the score and the defaults are kept exactly as the spec writes them. The
 * 5-minute aggregation is the VCP scanner's aggregate() (the spec says it is identical). Additions,
 * which change no result: events and timeline runs also carry UTC timestamps (…Ts) for the chart,
 * and stageSeries() exposes the per-bar MA and stage the scan uses.
 */
import { aggregate, type Bar } from "../vcp/vcp.ts";
export type { Bar };

type PerTf = Record<number, number>;
export const DEFAULTS = {
  tfs: [1, 5],                              // timeframes in minutes (built from 1m bars)
  sessionStartSec: 9 * 3600 + 15 * 60,      // 09:15 local session open (seconds of day)
  tzOffsetSec: 19800,                       // IST = UTC+05:30
  maLen: { 1: 150, 5: 30, 30: 5 } as PerTf, // SMA length in bars (150 minutes on each)
  slopeLb: { 1: 20, 5: 4, 30: 1 } as PerTf, // MA rising/falling = SMA now vs SMA slopeLb bars ago (20 minutes; 30 on 30-min, one bar)
  flatTol: 0,                               // |slope| <= flatTol (fraction) counts as flat (neither rising nor falling)
  holdBars: { 1: 1, 5: 1, 30: 1 } as PerTf,       // bars a new raw stage must persist before it is confirmed
  baseLookback: { 1: 750, 5: 150, 30: 25 } as PerTf, // the base may reach back at most this many bars from the turn (~2 sessions)
  baseDepthMult: { 1: 40, 5: 14, 30: 5 } as PerTf, // widest base allowed = baseDepthMult * noise ...
  minBaseDepth: 0.005,                      // ...but never narrower than 0.5%
  baseTouch: 0.25,                          // base starts where price first reaches the bottom 25% of the range
  minBaseBars: { 1: 60, 5: 12, 30: 2 } as PerTf, // base is at least this many bars before the turn
  volMult: 3,                               // breakout bar volume >= volMult * base average volume
  maxWait: { 1: 750, 5: 150, 30: 25 } as PerTf,   // breakout must come within this many bars of the turn
  topN: 3,
  // 30-min is not in spec v1.0 (1 and 5-min only): the same minute values carried over. A 5-bar MA and a
  // 2-bar minimum base make it the loosest of the three; read its events as context, not as the spec's signal.
};
export type Defaults = typeof DEFAULTS;

/** Daily, also not in spec v1.0: pass daily bars as tf 1 (aggregate leaves them as they are) with these settings.
 *  Weinstein's own MA is the 30-week, about 150 days, so the spec's "150" carries over as 150 days; the MA
 *  is rising if above its value 20 days back; a base is 20+ days (4 weeks), 8x the median daily range at most,
 *  reaching back up to 120 days; the breakout must come within 60 days of the turn. */
export const DAILY: Partial<Defaults> = {
  tfs: [1], maLen: { 1: 150 }, slopeLb: { 1: 20 }, holdBars: { 1: 1 }, baseLookback: { 1: 120 },
  baseDepthMult: { 1: 8 }, minBaseBars: { 1: 20 }, maxWait: { 1: 60 },
};
export type Stage2Config = Partial<Defaults> & { winStart: number; focusStart: number };

export type Stage = 0 | 1 | 2 | 3 | 4;
export type Status = "breakout" | "turned" | "failed";
export type Stage2Event = {
  score: number; status: Status;
  turnTime: string; turnClose: number; turnMa: number;
  baseStart: string; baseBars: number; baseHigh: number; baseLow: number; baseDepthPct: number; baseAvgVol: number;
  priceBreakTime: string | null; breakoutTime: string | null; breakoutClose: number | null; breakoutVolX: number | null;
  failedTime: string | null; flips: number; maSlopePct: number;
  maxAfterBreakoutPct: number | null; closeVsBaseHighPct: number;
  // Additions for the chart (UTC seconds, bar open times).
  turnTs: number; baseStartTs: number; baseEndTs: number; priceBreakTs: number | null; breakoutTs: number | null; failedTs: number | null; endTs: number;
};
export type TimelineRun = { stage: Stage; from: string; to: string; bars: number; fromTs: number; toTs: number };
export type TfResult = {
  tf: number; bars: number; noisePct: number;
  current: { stage: Stage; time: string; close: number; ma: number | null };
  timeline: TimelineRun[]; events: number; top: Stage2Event[];
};

const pick = (v: PerTf | number | undefined, tf: number, dflt: number) => (v && typeof v === "object" ? (v[tf] != null ? v[tf]! : dflt) : v != null ? v : dflt);
const clamp = (x: number) => Math.max(0, Math.min(1, x));

function sma(B: Bar[], n: number): Array<number | null> {
  const out: Array<number | null> = new Array(B.length).fill(null); let s = 0;
  for (let i = 0; i < B.length; i++) { s += B[i]![4]; if (i >= n) s -= B[i - n]![4]; if (i >= n - 1) out[i] = s / n; }
  return out;
}

// S1 raw stage per bar, S2 hold filter, S3 label neutral bars 1 or 3 from the last trend stage.
function stages(B: Bar[], ma: Array<number | null>, lb: number, hold: number, flatTol: number): Stage[] {
  const st: Stage[] = new Array(B.length).fill(0);   // 0 = not enough history
  let conf: Stage = 0, lastTrend: Stage = 4, pend: Stage | null = null, cnt = 0;
  for (let i = 0; i < B.length; i++) {
    const m = ma[i], m0 = i < lb ? null : ma[i - lb];
    if (m == null || i < lb || m0 == null) continue;
    const slope = (m - m0) / m0;
    const up = slope > flatTol, dn = slope < -flatTol, c = B[i]![4];
    const r: Stage = c > m && up ? 2 : c < m && dn ? 4 : 0;   // 0 = neutral
    const rawStage: Stage = r || (lastTrend === 2 ? 3 : 1);
    if (conf === 0) conf = rawStage;                          // first warmed-up bar: accept as is
    else if (rawStage !== conf) {
      if (rawStage === pend) cnt++; else { pend = rawStage; cnt = 1; }
      if (cnt >= hold) { conf = rawStage; pend = null; cnt = 0; }
    } else { pend = null; cnt = 0; }
    if (conf === 2 || conf === 4) lastTrend = conf;
    if ((conf === 1 || conf === 3) && conf !== (lastTrend === 2 ? 3 : 1)) conf = lastTrend === 2 ? 3 : 1;
    st[i] = conf;
  }
  return st;
}

const avgVol = (B: Bar[], a: number, b: number) => { let s = 0, n = 0; for (let i = Math.max(0, a); i <= Math.min(B.length - 1, b); i++) { s += B[i]![5]; n++; } return n ? s / n : 0; };

/** The bars, MA and confirmed stage per bar that scanStage2 uses on one timeframe (for the review chart). */
export function stageSeries(raw: Bar[], tf: number, userCfg: Partial<Defaults> = {}) {
  const cfg = { ...DEFAULTS, ...userCfg };
  const B = aggregate(raw, tf, cfg);
  const ma = sma(B, pick(cfg.maLen, tf, 150)), lb = pick(cfg.slopeLb, tf, 20);
  return { B, ma, st: stages(B, ma, lb, pick(cfg.holdBars, tf, 1), cfg.flatTol), slopeLb: lb };
}

export function scanStage2(raw: Bar[], userCfg: Stage2Config): TfResult[] {
  const cfg = Object.assign({}, DEFAULTS, userCfg || {}) as Defaults & { winStart: number; focusStart: number };
  const OFF = cfg.tzOffsetSec;
  const { winStart, focusStart } = cfg;     // UTC seconds: earliest turn, day the event must complete on
  const fmt = (t: number) => { const d = new Date((t + OFF) * 1000).toISOString(); return d.slice(5, 10).replace("-", "/") + " " + d.slice(11, 16); };

  type Ev = Stage2Event & { _i0: number; _iEnd: number };

  function scanTF(tf: number): TfResult {
    const B = aggregate(raw, tf, cfg);
    const maLen = pick(cfg.maLen, tf, 150), lb = pick(cfg.slopeLb, tf, 20), hold = pick(cfg.holdBars, tf, 1);
    const look = pick(cfg.baseLookback, tf, 750), minBase = pick(cfg.minBaseBars, tf, 60), maxWait = pick(cfg.maxWait, tf, 750);
    const ma = sma(B, maLen), st = stages(B, ma, lb, hold, cfg.flatTol);
    const ranges = B.filter(b => b[0] >= winStart).map(b => (b[2] - b[3]) / b[4]).sort((a, b) => a - b);
    const noise = ranges[Math.floor(ranges.length / 2)] || 0.001;
    const maxDepth = Math.max(pick(cfg.baseDepthMult, tf, 40) * noise, cfg.minBaseDepth);

    // Stage timeline (runs of the same confirmed stage) from winStart on.
    const timeline: TimelineRun[] = [];
    for (let i = 0; i < B.length; i++) {
      if (!st[i] || B[i]![0] < winStart) continue;
      const last = timeline[timeline.length - 1];
      if (last && last.stage === st[i]) { last.to = fmt(B[i]![0]); last.toTs = B[i]![0]; last.bars++; }
      else timeline.push({ stage: st[i]!, from: fmt(B[i]![0]), to: fmt(B[i]![0]), bars: 1, fromTs: B[i]![0], toTs: B[i]![0] });
    }

    const events: Ev[] = [];
    for (let t = 1; t < B.length; t++) {
      if (st[t] !== 2 || st[t - 1] === 2 || B[t]![0] < winStart) continue;      // E1 a turn into Stage 2
      const turnIdx = t;
      // E2 base: walk back from the bar before the turn while the range (high-low)/high stays <= maxDepth,
      //    up to baseLookback bars. The base is the sideways range price came out of.
      const baseEnd = turnIdx - 1, stop = Math.max(0, turnIdx - look);
      let baseHigh = -Infinity, baseLow = Infinity, baseStart = baseEnd + 1;
      for (let i = baseEnd; i >= stop; i--) {
        const h = Math.max(baseHigh, B[i]![2]), l = Math.min(baseLow, B[i]![3]);
        if ((h - l) / h > maxDepth) break;
        baseHigh = h; baseLow = l; baseStart = i;
      }
      // E2b trim the tail of the prior decline: the base starts at the first bar whose low reaches the
      //     bottom baseTouch fraction of the range. Without this the base high is the last bar of the decline.
      const zone = baseLow + cfg.baseTouch * (baseHigh - baseLow);
      while (baseStart < baseEnd && B[baseStart]![3] > zone) baseStart++;
      baseHigh = -Infinity; baseLow = Infinity;
      for (let i = baseStart; i <= baseEnd; i++) { baseHigh = Math.max(baseHigh, B[i]![2]); baseLow = Math.min(baseLow, B[i]![3]); }
      if (baseEnd - baseStart + 1 < minBase) continue;                          // E3 base too short (V-turn, not a base)
      const baseVol = avgVol(B, baseStart, baseEnd);
      // E4 breakout: first close > baseHigh with volume, before Stage 4 and within maxWait.
      let bIdx = -1, failIdx = -1, priceBreakIdx = -1, flips = 0;
      for (let i = turnIdx + 1; i < B.length && i - turnIdx <= maxWait; i++) {
        if (st[i] === 4) { failIdx = i; break; }
        if (st[i] !== 2 && st[i - 1] === 2) flips++;
        if (B[i]![4] > baseHigh) {
          if (priceBreakIdx < 0) priceBreakIdx = i;
          if (B[i]![5] >= cfg.volMult * baseVol) { bIdx = i; break; }
        }
      }
      // the turn bar itself can be the breakout
      if (B[turnIdx]![4] > baseHigh && B[turnIdx]![5] >= cfg.volMult * baseVol) { bIdx = turnIdx; failIdx = -1; priceBreakIdx = turnIdx; flips = 0; }
      const status = bIdx >= 0 ? "breakout" : failIdx >= 0 ? "failed" : (B.length - 1 - turnIdx > maxWait ? "expired" : "turned");
      const endIdx = bIdx >= 0 ? bIdx : failIdx >= 0 ? failIdx : B.length - 1;
      if (B[endIdx]![0] < focusStart) continue;                                  // E5 completes on focus day
      if (status === "expired") continue;

      const baseDepth = (baseHigh - baseLow) / baseHigh, baseBars = baseEnd - baseStart + 1;
      const refIdx = bIdx >= 0 ? bIdx : B.length - 1;
      const slopePct = (ma[refIdx]! - ma[refIdx - lb]!) / ma[refIdx - lb]!;
      const volX = bIdx >= 0 && baseVol ? B[bIdx]![5] / baseVol : null;
      let maxAfter: number | null = null; if (bIdx >= 0) { maxAfter = -Infinity; for (let i = bIdx; i < B.length; i++) maxAfter = Math.max(maxAfter, B[i]![2]); }
      const closeEnd = B[B.length - 1]![4];
      const score =
        (volX != null ? 30 * clamp((volX - 1) / 9) : 0) +          // breakout volume
        20 * clamp(1 - baseDepth / maxDepth) +                     // base tightness vs the widest allowed base
        15 * clamp(baseBars / (3 * minBase)) +                     // base duration
        20 * clamp(slopePct / (5 * noise)) +                       // MA slope at breakout / now
        15 * clamp(1 - flips / 3);                                 // clean hold between turn and breakout
      events.push({
        score: Math.round(score), status,
        turnTime: fmt(B[turnIdx]![0]), turnClose: +B[turnIdx]![4].toFixed(2), turnMa: +ma[turnIdx]!.toFixed(2),
        baseStart: fmt(B[baseStart]![0]), baseBars, baseHigh: +baseHigh.toFixed(2), baseLow: +baseLow.toFixed(2),
        baseDepthPct: +(baseDepth * 100).toFixed(2), baseAvgVol: Math.round(baseVol),
        priceBreakTime: priceBreakIdx >= 0 ? fmt(B[priceBreakIdx]![0]) : null,
        breakoutTime: bIdx >= 0 ? fmt(B[bIdx]![0]) : null, breakoutClose: bIdx >= 0 ? +B[bIdx]![4].toFixed(2) : null,
        breakoutVolX: volX != null ? +volX.toFixed(2) : null,
        failedTime: failIdx >= 0 && bIdx < 0 ? fmt(B[failIdx]![0]) : null,
        flips, maSlopePct: +(slopePct * 100).toFixed(3),
        maxAfterBreakoutPct: maxAfter != null ? +((maxAfter / baseHigh - 1) * 100).toFixed(2) : null,
        closeVsBaseHighPct: +((closeEnd / baseHigh - 1) * 100).toFixed(2),
        turnTs: B[turnIdx]![0], baseStartTs: B[baseStart]![0], baseEndTs: B[baseEnd]![0],
        priceBreakTs: priceBreakIdx >= 0 ? B[priceBreakIdx]![0] : null, breakoutTs: bIdx >= 0 ? B[bIdx]![0] : null,
        failedTs: failIdx >= 0 && bIdx < 0 ? B[failIdx]![0] : null, endTs: B[endIdx]![0],
        _i0: baseStart, _iEnd: endIdx,
      });
    }
    events.sort((x, y) => y.score - x.score);
    const kept: Ev[] = [];
    for (const c of events) {
      const ov = kept.some(k => { const s = Math.max(k._i0, c._i0), e = Math.min(k._iEnd, c._iEnd); return (e - s) > 0.5 * Math.min(k._iEnd - k._i0, c._iEnd - c._i0); });
      if (!ov) kept.push(c);
      if (kept.length >= cfg.topN) break;
    }
    const lastI = B.length - 1;
    return {
      tf, bars: B.length, noisePct: +(noise * 100).toFixed(3),
      current: { stage: st[lastI]!, time: fmt(B[lastI]![0]), close: B[lastI]![4], ma: ma[lastI] != null ? +ma[lastI]!.toFixed(2) : null },
      timeline, events: events.length,
      top: kept.map(k => { const o: Partial<Ev> = Object.assign({}, k); delete o._i0; delete o._iEnd; return o as Stage2Event; }),
    };
  }

  return cfg.tfs.map(scanTF);
}
