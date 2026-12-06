// Base engine: flat base, tight consolidation and flag on NSE bars from 1-minute
// to weekly, long (breakout above a base near the highs) and short (breakdown
// below a base near the lows), with filters, grades, trade outcomes and
// per-pattern statistics. 1m/5m/10m are same-day (base inside one session,
// squared off at 3:15); 30-min and up are swing (bases span sessions, trades
// held until stop or target).
import {
  PATTERNS, barMinutes, filterLabels, isSwing, scansPattern, trendLineLabel,
  type Candle, type ChartData, type Direction, type FilterResult, type FilterState, type Grade, type Levels, type MarketState,
  type Pattern, type PatternStat, type RawStock, type ScanResult, type ScoreItem, type Setup, type StockSummary, type Timeframe, type Zone,
} from "./types.ts";

// All thresholds in one place. Price distances are in ATR so the same rules
// work for a ₹100 and a ₹10,000 stock; lengths are per timeframe (TF_RULES).
export const RULES = {
  targetR: 2,
  confirmVolume: 1.5, // breakout bar volume ≥ 1.5 × normal for that time of day
  minRiskPct: 0.05,
  flatBase: {
    maxRangeAtr: 5, rangeAtrPerSqrtBar: 0.8, // range ≤ 5 × ATR and ≤ 0.8 × ATR × √bars
    minAdvanceAtr: 4, // rose ≥ 4 × ATR into the base (fell, for shorts)
    maxOverheadAtr: 1, // no price in the bars before it more than 1 × ATR beyond the base
    minAboveEma50: 0.7, // ≥ 70% of closes on the trend side of a rising (falling) 50 EMA
    maxRelVolume: 1, // average volume in the base at or below normal
  },
  tightConsolidation: {
    maxRangeAtr: 1.5,
    minAboveEma21: 0.7, // ≥ 70% of closes on the trend side of the 21 EMA; 21 EMA beyond the 50 EMA, both trending
    minAdvanceAtr: 3, maxOverheadAtr: 1,
  },
  // A sharp pole, then a short pause at its top. No moving-average or overhead
  // rule, so it also fires on the first leg out of a downtrend.
  flag: {
    minPoleAtr: 3, // pole ≥ 3 × the normal bar size before it
    minGreenShare: 0.6, // ≥ 60% of pole candles close up (down, for shorts)
    poleStartAtr: 0.5, // the pole starts at the last bar within 0.5 × ATR of the window's low, not at an older equal low
    maxFlagShare: 0.5, // flag range ≤ half the pole's height
    maxRetrace: 0.5, // flag low stays in the top half of the pole
    maxAbovePoleAtr: 0.5, // flag high no more than 0.5 × ATR above the pole top (beyond that the pole is still running)
  },
  // Level breakout (5-min): price moves sideways under a flat ceiling (over a flat floor, for
  // shorts) that it touches at least twice, then closes beyond it. The base may start on
  // earlier days and has no trend rule. Breakout quality is graded, not required.
  level: {
    minBars: 20, maxBars: 300, // 1 h 40 min to 4 sessions below the level
    minHeldBars: 12, // the level itself holds at least an hour (first touch to breakout)
    cooldownBars: 6, cooldownStepPct: 0.5, // within 30 minutes of a level breakout, only a level 0.5%+ higher counts
    maxDepthPct: 3, // level to base low
    touchShare: 0.25, minTouchPct: 0.1, // a touch comes within 25% of the base depth (at least 0.1% of price) of the level
    touchGap: 3, minTouchSpan: 6, // touches count separately 3+ bars apart; first to last at least 6 bars
    clearPct: 0.1, // a breakout closes at least 0.1% beyond the level
    forceBar: 2.5, forceVol: 3, // breakout candle vs the base's average candle and volume (backtest: the strongest)
    formingWithinPct: 1, // forming: last close within 1% of the level
  },
  // Quiet base (5-min, long only): a long, dead-quiet stretch (may span sessions, no trend
  // rule) broken by a big candle on heavy volume. The thresholds are the ones that held up in
  // a backtest on this stock list (5-min, 39 sessions, Oct–Dec 2026).
  quietBase: {
    minBars: 48, maxBars: 300, // 4 hours to 4 sessions of 5-min bars
    maxWidthPct: 2.5, maxWidthDay: 0.8, // high to low ≤ 2.5% of price and ≤ 0.8 × a normal day's range
    minBarVsBase: 2.5, minVolVsBase: 3, // breakout candle vs the base's average candle and volume
    minExtPct: 0.5, maxExtPct: 2, // close 0.5–2% above the base: closer fails more often, further is chasing
    minRiskPct: 1, maxRiskPct: 4, // stop (base low) distance; tighter stops were mostly noise
    minTurnoverCr: 5,
    formingPosition: 0.75, // forming: last close in the top quarter of the base
  },
  // Same-day timeframes only (the backtest was on 5-min bars).
  extendedPct: { warn: 2, fail: 4 }, // breakout close this far beyond the trigger
  minStopPct: 1, // a stop closer than this is mostly noise and costs
  liquidityCr: 50, circuitPct: 9,
  squareOff: "15:15", lastEntry: "15:00",
};
// Lengths per timeframe. A 1-min chart has five times as many bars, so its
// bases need more bars (a 5-bar range is only 5 minutes of noise there).
// swing: bases may span sessions and trades are held overnight.
// recentSessions: breakouts are listed from this many sessions up to the chosen one.
// daysPerSession: trading days in one session (a weekly bar is five).
// flag: flag length; pole: most bars the pole may take.
type Cfg = { atrLookback: number; eventSpacing: number; flat: [number, number]; tight: [number, number]; flag: [number, number]; pole: number; swing: boolean; recentSessions: number; daysPerSession: number; barMin: number };
const tf = (atrLookback: number, eventSpacing: number, flat: [number, number], tight: [number, number], [flag, pole]: [[number, number], number], t: Timeframe, recentSessions = 1, daysPerSession = 1): Cfg =>
  ({ atrLookback, eventSpacing, flat, tight, flag, pole, swing: isSwing(t), recentSessions, daysPerSession, barMin: barMinutes[t] });
export const TF_RULES: Record<Timeframe, Cfg> = {
  "1m": tf(100, 30, [30, 120], [10, 30], [[6, 20], 20], "1m"), // flat base 30 min–2h, tight 10–30 min, flag 6–20 min on a pole of ≤ 20 min
  "5m": tf(50, 10, [20, 60], [5, 15], [[3, 8], 8], "5m"), // flat base 1h40–5h, tight 25–75 min, flag 15–40 min
  "10m": tf(30, 5, [10, 30], [4, 8], [[3, 6], 6], "10m"), // flat base 1h40–5h, tight 40–80 min, flag 30–60 min
  "30m": tf(50, 10, [20, 60], [5, 15], [[3, 8], 8], "30m", 5), // flat base ≈1½–4½ sessions
  "1h": tf(50, 10, [20, 60], [5, 15], [[3, 8], 8], "1h", 5), // flat base ≈3–8½ sessions
  "2h": tf(50, 10, [20, 60], [5, 15], [[3, 8], 8], "2h", 5), // flat base 5–15 sessions
  "4h": tf(50, 10, [20, 60], [5, 15], [[3, 8], 8], "4h", 5), // flat base 10–30 sessions
  "1d": tf(50, 10, [20, 60], [5, 15], [[3, 8], 8], "1d", 10), // flat base 4–12 weeks, tight 1–3 weeks, flag 3–8 days
  "1wk": tf(26, 4, [10, 40], [3, 8], [[3, 6], 6], "1wk", 8, 5), // flat base 10–40 weeks, 3–8 weeks tight, flag 3–6 weeks
};
const minZone = (cfg: Cfg) => Math.min(cfg.flat[0], cfg.tight[0], cfg.flag[0]);

// ─── Helpers ─────────────────────────────────────────────────────────────────
const round = (n: number, d = 2) => Number(n.toFixed(d));
const pct = (a: number, b: number) => (b ? (a / b - 1) * 100 : 0);
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
const time = (c: Candle) => c.date.slice(11, 16);
const day = (c: Candle) => c.date.slice(0, 10);
const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const lerp = (x: number, x0: number, y0: number, x1: number, y1: number) => Math.round(y0 + Math.min(1, Math.max(0, (x - x0) / (x1 - x0))) * (y1 - y0));
function ema(values: number[], period: number) { const k = 2 / (period + 1); let cur = values[0] ?? 0; return values.map((v, i) => (cur = i === 0 ? v : v * k + cur * (1 - k))); }
function weekKey(date: string) { const d = new Date(`${date}T00:00:00Z`), dow = (d.getUTCDay() + 6) % 7; return new Date(d.getTime() - dow * 86400000).toISOString().slice(0, 10); }
const duration = (bars: number, tf: Timeframe) => {
  if (tf === "1d") return `${bars} days`;
  if (tf === "1wk") return `${bars} weeks`;
  const m = bars * barMinutes[tf];
  if (isSwing(tf) || m >= 375) return `≈${round(m / 375, 1)} sessions`;
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
};
const minutesOfDay = (c: Candle) => Number(c.date.slice(11, 13)) * 60 + Number(c.date.slice(14, 16));

// ─── Preparation ─────────────────────────────────────────────────────────────
type Session = { date: string; start: number; end: number; complete: boolean };
type Prepared = {
  c: Candle[]; sessions: Session[]; sessionOf: number[];
  ema21: number[]; ema50: number[]; vwap: number[]; relVol: number[]; atr: number[];
  levels: (Levels | null)[]; turnoverCr: number;
  dayRange: (number | null)[]; // per session: average true range of up to 14 complete sessions before it (needs 5)
  // Prefix sums and rolling windows so each base check is O(1).
  atrSum: number[]; rvSum: number[]; above21Sum: number[]; above50Sum: number[]; greenSum: number[]; priorLow: number[]; priorHigh: number[];
  cfg: Cfg;
};
const prefix = (v: number[]) => { const out = [0]; for (const x of v) out.push(out.at(-1)! + x); return out; };
const windowMean = (sum: number[], from: number, to: number) => (to < from ? 0 : (sum[to + 1]! - sum[from]!) / (to - from + 1));

function prepare(c: Candle[], cfg: Cfg = TF_RULES["5m"]): Prepared {
  const sessions: Session[] = [], sessionOf: number[] = [];
  c.forEach((b, i) => { const last = sessions.at(-1); if (!last || last.date !== day(b)) sessions.push({ date: day(b), start: i, end: i, complete: false }); else last.end = i; sessionOf.push(sessions.length - 1); });
  // A session is complete once its last bar reaches the 15:30 close (a daily
  // or weekly bar always does; the live one is treated as complete too).
  for (const s of sessions) s.complete = minutesOfDay(c[s.end]!) + cfg.barMin >= 15 * 60 + 30;
  const closes = c.map(b => b.close), ema21 = ema(closes, 21), ema50 = ema(closes, 50);
  // Same-day timeframes: true range ignores the overnight gap on each session's first bar,
  // so a gap does not inflate the "normal" bar size. Swing trades are
  // held through gaps, so there they count.
  const tr = c.map((b, i) => { const pc = cfg.swing ? (c[i - 1]?.close ?? b.open) : sessionOf[i - 1] === sessionOf[i] ? c[i - 1]!.close : b.open; return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc)); });
  const atr = tr.map((_, i) => mean(tr.slice(Math.max(0, i - 13), i + 1)));
  // VWAP resets every session, so on swing timeframes the 21 EMA takes its place.
  const vwap: number[] = cfg.swing ? [...ema21] : [];
  if (!cfg.swing) for (const s of sessions) { let pv = 0, v = 0, tp = 0; for (let i = s.start; i <= s.end; i++) { const b = c[i]!, t = (b.high + b.low + b.close) / 3; pv += t * Math.abs(b.volume); v += Math.abs(b.volume); tp += t; vwap[i] = v > 0 ? pv / v : tp / (i - s.start + 1); } }
  // Relative volume vs the same time slot on up to 10 earlier sessions.
  const slots = new Map<string, number[]>(), relVol: number[] = [];
  c.forEach((b, i) => { const slot = time(b), past = slots.get(slot) ?? []; let base = mean(past); if (!base) base = mean(c.slice(Math.max(0, i - 20), i).map(x => x.volume)); relVol[i] = base > 0 ? b.volume / base : 1; slots.set(slot, [...past, b.volume].slice(-10)); });
  // Previous session's high/low/close and the previous calendar week's high/low.
  // On weekly bars the previous session already is the previous week.
  const weeks = sessions.map(s => weekKey(s.date));
  const levels = sessions.map((s, k): Levels | null => {
    const prev = sessions[k - 1]; if (!prev) return null;
    const pb = c.slice(prev.start, prev.end + 1);
    let wb: Candle[] = [];
    let j = k - 1; while (j >= 0 && weeks[j] === weeks[k]) j--;
    if (j >= 0 && cfg.daysPerSession === 1) { let a = j; while (a > 0 && weeks[a - 1] === weeks[j]) a--; wb = c.slice(sessions[a]!.start, sessions[j]!.end + 1); }
    let pwh = -Infinity, pwl = Infinity; for (const b of wb) { pwh = Math.max(pwh, b.high); pwl = Math.min(pwl, b.low); }
    return { pdh: Math.max(...pb.map(b => b.high)), pdl: Math.min(...pb.map(b => b.low)), pdc: pb.at(-1)!.close, pwh: wb.length ? pwh : null, pwl: wb.length ? pwl : null };
  });
  // Average rupee turnover per trading day over the last 20 complete sessions.
  const turnoverCr = mean(sessions.filter(s => s.complete).slice(-20).map(s => c.slice(s.start, s.end + 1).reduce((a, b) => a + Math.abs(b.close * b.volume), 0))) / cfg.daysPerSession / 1e7;
  // A normal day's range for each session, from the sessions before it (on daily bars a
  // session is one bar). Ranges are the same on the mirrored chart.
  const sessHL = sessions.map(s => { let h = -Infinity, l = Infinity; for (let i = s.start; i <= s.end; i++) { h = Math.max(h, c[i]!.high); l = Math.min(l, c[i]!.low); } return { h, l, close: c[s.end]!.close }; });
  const dayTr = sessHL.map((s, k) => { const pc = sessHL[k - 1]?.close; return pc == null ? s.h - s.l : Math.max(s.h - s.l, Math.abs(s.h - pc), Math.abs(s.l - pc)); });
  const dayRange = sessions.map((_, k) => { const prev = sessions.slice(Math.max(0, k - 14), k).map((s, j) => (s.complete ? dayTr[Math.max(0, k - 14) + j]! : NaN)).filter(Number.isFinite); return prev.length >= 5 ? mean(prev) : null; });
  // Lowest low / highest high of the atrLookback bars before each index.
  const priorLow: number[] = [], priorHigh: number[] = [];
  for (let i = 0; i < c.length; i++) {
    let lo = Infinity, hi = -Infinity;
    for (let j = Math.max(0, i - cfg.atrLookback); j < i; j++) { lo = Math.min(lo, c[j]!.low); hi = Math.max(hi, c[j]!.high); }
    priorLow.push(lo); priorHigh.push(hi);
  }
  return {
    c, sessions, sessionOf, ema21, ema50, vwap, relVol, atr, levels, turnoverCr, dayRange,
    atrSum: prefix(atr), rvSum: prefix(relVol),
    above21Sum: prefix(c.map((b, i) => (b.close >= ema21[i]! ? 1 : 0))), above50Sum: prefix(c.map((b, i) => (b.close >= ema50[i]! ? 1 : 0))),
    greenSum: prefix(c.map(b => (b.close > b.open ? 1 : 0))),
    priorLow, priorHigh, cfg,
  };
}
// Shorts use the same rules on an upside-down chart (every price negated), so a
// base near the lows becomes a base near the highs. EMAs, VWAP and ATR all
// carry over exactly.
const mirror = (c: Candle[]): Candle[] => c.map(b => ({ date: b.date, open: -b.open, high: -b.low, low: -b.high, close: -b.close, volume: b.volume }));
const atrBefore = (p: Prepared, start: number) => { const from = Math.max(0, start - p.cfg.atrLookback); return start - 1 >= from ? windowMean(p.atrSum, from, start - 1) : p.atr[0] ?? 0; };

// ─── Base rules (written for the long side) ──────────────────────────────────
// trendShare: share of closes on the trend side of the EMA (flags: share of up candles in the pole).
type PoleMetrics = { start: number; len: number; low: number; high: number; heightAtr: number; rv: number };
type Metrics = { pattern: Pattern; start: number; end: number; hi: number; lo: number; len: number; rangeAtr: number; advanceAtr: number; trendShare: number; zoneRv: number; position: number; score: number; breakdown: ScoreItem[]; pole?: PoleMetrics; level?: LevelMetrics; quiet?: QuietMetrics };
// Quiet bases: width as a share of a normal day's range, and the breakout candle (breakouts only).
type QuietMetrics = { widthDay: number; candle?: { barVsBase: number; volVsBase: number; extPct: number } };
// Level breakouts: touches of the level, base depth as a share of a normal day's range (null
// before 5 sessions of history), and the breakout candle (breakouts only).
type LevelMetrics = { touches: number; tol: number; widthDay: number | null; candle?: { barVsBase: number; volVsBase: number; extPct: number } };

function flatBase(p: Prepared, end: number, sessionStart: number, ceiling = Infinity): Metrics | null {
  const R = RULES.flatBase, { c } = p, last = c[end], [minBars, maxBars] = p.cfg.flat;
  if (!last) return null;
  let best: Metrics | null = null, hi = -Infinity, lo = Infinity;
  for (let len = 1; len <= maxBars; len++) {
    const start = end - len + 1, bar = c[start];
    if (!bar || start < sessionStart || start < 1) break; // a base stays inside one session
    hi = Math.max(hi, bar.high); lo = Math.min(lo, bar.low);
    if (hi >= ceiling) break;
    if (len < minBars) continue;
    const atr = atrBefore(p, start) || Infinity, rangeAtr = (hi - lo) / atr;
    const advanceAtr = (hi - p.priorLow[start]!) / atr, overheadAtr = (p.priorHigh[start]! - hi) / atr;
    const trendShare = windowMean(p.above50Sum, start, end), zoneRv = windowMean(p.rvSum, start, end);
    const position = hi > lo ? (last.close - lo) / (hi - lo) : 1, rising = p.ema50[end]! > p.ema50[start]!;
    if (rangeAtr > Math.min(R.maxRangeAtr, R.rangeAtrPerSqrtBar * Math.sqrt(len)) || zoneRv > R.maxRelVolume || advanceAtr < R.minAdvanceAtr || overheadAtr > R.maxOverheadAtr || trendShare < R.minAboveEma50 || !rising) continue;
    const breakdown: ScoreItem[] = [
      { label: "Base tightness", value: lerp(rangeAtr, R.maxRangeAtr, 6, 2, 30), max: 30 },
      { label: "Base length", value: lerp(len, minBars, 5, minBars * 2.5, 15), max: 15 },
      { label: "Prior move", value: lerp(advanceAtr, R.minAdvanceAtr, 8, 12, 20), max: 20 },
      { label: "Price near the trigger", value: lerp(position, 0.5, 4, 0.9, 20), max: 20 },
      { label: "Volume dry-up", value: lerp(zoneRv, R.maxRelVolume, 4, 0.6, 15), max: 15 },
    ];
    const score = breakdown.reduce((a, b) => a + b.value, 0);
    if (!best || score >= best.score) best = { pattern: "FLAT_BASE", start, end, hi, lo, len, rangeAtr, advanceAtr, trendShare, zoneRv, position, score, breakdown };
  }
  return best;
}

function tightConsolidation(p: Prepared, end: number, sessionStart: number, ceiling = Infinity): Metrics | null {
  const R = RULES.tightConsolidation, { c } = p, last = c[end], [minBars, maxBars] = p.cfg.tight;
  if (!last || !(p.ema21[end]! > p.ema50[end]!)) return null;
  let best: Metrics | null = null, hi = -Infinity, lo = Infinity;
  for (let len = 1; len <= maxBars; len++) {
    const start = end - len + 1, bar = c[start];
    if (!bar || start < sessionStart || start < 1) break;
    hi = Math.max(hi, bar.high); lo = Math.min(lo, bar.low);
    if (hi >= ceiling) break;
    if (len < minBars) continue;
    const atr = atrBefore(p, start) || Infinity, rangeAtr = (hi - lo) / atr;
    const advanceAtr = (hi - p.priorLow[start]!) / atr, overheadAtr = (p.priorHigh[start]! - hi) / atr;
    const trendShare = windowMean(p.above21Sum, start, end), zoneRv = windowMean(p.rvSum, start, end);
    const trending = p.ema21[end]! > p.ema21[start]! && p.ema50[end]! > p.ema50[start]!;
    if (rangeAtr > R.maxRangeAtr || trendShare < R.minAboveEma21 || !trending || advanceAtr < R.minAdvanceAtr || overheadAtr > R.maxOverheadAtr) continue;
    const position = hi > lo ? (last.close - lo) / (hi - lo) : 1;
    const breakdown: ScoreItem[] = [
      { label: "Range tightness", value: lerp(rangeAtr, R.maxRangeAtr, 8, 0.6, 35), max: 35 },
      { label: "21 EMA support", value: lerp(trendShare, R.minAboveEma21, 10, 1, 25), max: 25 },
      { label: "Range length", value: lerp(len, minBars, 4, maxBars, 10), max: 10 },
      { label: "Volume dry-up", value: lerp(zoneRv, 1.1, 5, 0.5, 30), max: 30 },
    ];
    const score = breakdown.reduce((a, b) => a + b.value, 0);
    if (!best || score >= best.score) best = { pattern: "TIGHT_CONSOLIDATION", start, end, hi, lo, len, rangeAtr, advanceAtr, trendShare, zoneRv, position, score, breakdown };
  }
  return best;
}
// Flag: the bars start..end are the flag; the pole is the sharp move just before it.
function flag(p: Prepared, end: number, sessionStart: number, ceiling = Infinity): Metrics | null {
  const R = RULES.flag, { c } = p, last = c[end], [minBars, maxBars] = p.cfg.flag;
  if (!last) return null;
  let best: Metrics | null = null, hi = -Infinity, lo = Infinity;
  for (let len = 1; len <= maxBars; len++) {
    const start = end - len + 1, bar = c[start];
    if (!bar || start <= sessionStart || start < 1) break; // the pole needs at least one bar before the flag, in the same session
    hi = Math.max(hi, bar.high); lo = Math.min(lo, bar.low);
    if (hi >= ceiling) break;
    if (len < minBars) continue;
    // The pole starts at the window's low (the last bar near it, so a flat
    // stretch before the move is not counted) and runs to the bar before the flag.
    const from = Math.max(sessionStart, start - p.cfg.pole), atr = atrBefore(p, from) || Infinity;
    let windowLow = Infinity; for (let j = from; j < start; j++) windowLow = Math.min(windowLow, c[j]!.low);
    let poleStart = start - 1; while (c[poleStart]!.low > windowLow + R.poleStartAtr * atr) poleStart--;
    let poleLow = Infinity, poleHigh = -Infinity;
    for (let j = poleStart; j < start; j++) { poleLow = Math.min(poleLow, c[j]!.low); poleHigh = Math.max(poleHigh, c[j]!.high); }
    const height = poleHigh - poleLow, heightAtr = height / atr;
    if (!(height > 0) || heightAtr < R.minPoleAtr) continue;
    const green = windowMean(p.greenSum, poleStart, start - 1), poleRv = windowMean(p.rvSum, poleStart, start - 1), zoneRv = windowMean(p.rvSum, start, end);
    const flagShare = (hi - lo) / height, retrace = (poleHigh - lo) / height;
    if (green < R.minGreenShare || flagShare > R.maxFlagShare || retrace > R.maxRetrace || hi > poleHigh + R.maxAbovePoleAtr * atr || zoneRv >= poleRv) continue;
    const position = hi > lo ? (last.close - lo) / (hi - lo) : 1;
    const breakdown: ScoreItem[] = [
      { label: "Pole strength", value: lerp(heightAtr, R.minPoleAtr, 8, 8, 30), max: 30 },
      { label: "Flag tightness", value: lerp(flagShare, R.maxFlagShare, 6, 0.15, 30), max: 30 },
      { label: "Holds the top", value: lerp(retrace, R.maxRetrace, 4, 0.15, 20), max: 20 },
      { label: "Volume dry-up", value: lerp(zoneRv / poleRv, 1, 4, 0.4, 20), max: 20 },
    ];
    const score = breakdown.reduce((a, b) => a + b.value, 0);
    if (!best || score >= best.score) best = {
      pattern: "FLAG", start, end, hi, lo, len, rangeAtr: (hi - lo) / atr, advanceAtr: heightAtr, trendShare: green, zoneRv, position, score, breakdown,
      pole: { start: poleStart, len: start - poleStart, low: poleLow, high: poleHigh, heightAtr, rv: poleRv },
    };
  }
  return best;
}
// Level base ending on bar `end`: walk back (across sessions, not before `floor`) while the
// base stays within 3% deep and every high stays below `limit` (the breakout must clear the
// whole base); 20+ bars must fit. The level is the highest high, touched at least twice and
// held for an hour or more; the zone and stop start at its first touch. Written for the long
// side (shorts run on the mirrored chart).
function levelBase(p: Prepared, end: number, floor: number, limit = Infinity): Metrics | null {
  const R = RULES.level, { c } = p, last = c[end];
  if (!last || end < floor) return null;
  let hi = -Infinity, lo = Infinity, n = 0;
  for (let j = end; j >= Math.max(0, floor) && n < R.maxBars; j--) {
    const b = c[j]!;
    if (b.high >= limit) break;
    const h = Math.max(hi, b.high), l = Math.min(lo, b.low);
    if (((h - l) / Math.abs(h)) * 100 > R.maxDepthPct) break;
    hi = h; lo = l; n++;
  }
  if (n < R.minBars) return null;
  const tol = Math.max((R.minTouchPct / 100) * Math.abs(hi), R.touchShare * (hi - lo));
  let touches = 0, first = -1, lastTouch = -1, counted = -Infinity;
  for (let k = end - n + 1; k <= end; k++) {
    if (c[k]!.high < hi - tol) continue;
    if (first < 0) first = k;
    lastTouch = k;
    if (k - counted >= R.touchGap) { touches++; counted = k; }
  }
  const len = end - first + 1;
  if (touches < 2 || lastTouch - first < R.minTouchSpan || len < R.minHeldBars) return null;
  let baseLo = Infinity; for (let k = first; k <= end; k++) baseLo = Math.min(baseLo, c[k]!.low);
  const dayRange = p.dayRange[p.sessionOf[end]!], widthDay = dayRange ? (hi - baseLo) / dayRange : null;
  const zoneRv = windowMean(p.rvSum, first, end), position = hi > baseLo ? (last.close - baseLo) / (hi - baseLo) : 1;
  const breakdown: ScoreItem[] = [
    { label: "Base length", value: lerp(len, R.minBars, 6, 100, 30), max: 30 },
    { label: "Touches of the level", value: lerp(touches, 2, 6, 5, 25), max: 25 },
    { label: "Tight vs a normal day", value: widthDay == null ? 12 : lerp(widthDay, 1, 5, 0.3, 25), max: 25 },
    { label: "Volume dry-up", value: lerp(zoneRv, 1, 4, 0.5, 20), max: 20 },
  ];
  return {
    pattern: "LEVEL", start: first, end, hi, lo: baseLo, len, rangeAtr: (hi - baseLo) / (atrBefore(p, first) || Infinity), advanceAtr: 0, trendShare: 0, zoneRv, position,
    score: breakdown.reduce((a, b) => a + b.value, 0), breakdown, level: { touches, tol, widthDay },
  };
}

// Level breakout on bar i: a close at least 0.1% beyond a level base that ended on the bar
// before. Yahoo gives the 9:15 bar no volume, so a breakout in the first candle (a gap) is
// judged at 9:20 on the two candles together; nothing triggers at 9:15.
// `last`: the previous level breakout on this chart (bar and level). Normally the next base
// must start after it. A higher level that was already in place before it (first touched
// before it, e.g. the morning high above a smaller base that broke first) can still break
// later, even if price poked a little above it in between.
function levelBreakoutAt(p: Prepared, i: number, last: { at: number; level: number } | null): Metrics | null {
  const R = RULES.level, { c } = p, bar = c[i];
  if (!bar || time(bar) === "09:15") return null;
  const first = time(bar) === "09:20" && p.sessionOf[i - 1] === p.sessionOf[i];
  const end = first ? i - 2 : i - 1, open = first ? c[i - 1]! : bar;
  const limit = bar.close - (R.clearPct / 100) * Math.abs(bar.close);
  if (!c[end] || c[end]!.high >= limit) return null; // quick reject: the bar before is not below the close
  const floor = last ? last.at + 1 : 0;
  let met = levelBase(p, end, floor, limit);
  if (!met && last) {
    const outer = levelBase(p, end, 0, limit);
    if (outer && outer.start < last.at && outer.hi > last.level + (R.clearPct / 100) * Math.abs(last.level)) met = outer;
  }
  if (!met) return null;
  const candle = { high: Math.max(open.high, bar.high), low: Math.min(open.low, bar.low) };
  let barSum = 0, volSum = 0, volN = 0;
  for (let j = met.start; j <= met.end; j++) { barSum += c[j]!.high - c[j]!.low; if (time(c[j]!) !== "09:15") { volSum += c[j]!.volume; volN++; } }
  const barVsBase = (candle.high - candle.low) / (barSum / met.len || Infinity), volVsBase = volN && volSum ? bar.volume / (volSum / volN) : 0;
  const extPct = ((bar.close - met.hi) / Math.abs(met.hi)) * 100;
  return { ...met, level: { ...met.level!, candle: { barVsBase, volVsBase, extPct } } };
}

// A level base still building at bar `end`, its last close within 1% of the level.
// The trigger is the nearest valid level above the price, as a breakout would see it: try
// each higher high walking back as the cut-off, innermost first. A next level within the
// first one's touch range (8,115 vs 8,120) is the same level on a longer base, so use that.
function formingLevel(p: Prepared, end: number, floor: number): Metrics | null {
  const R = RULES.level, last = p.c[end];
  if (!last) return null;
  const limits: number[] = [];
  let max = last.high;
  for (let j = end - 1; j >= Math.max(0, floor, end - R.maxBars); j--) if (p.c[j]!.high > max) { max = p.c[j]!.high; limits.push(max); }
  limits.push(Infinity);
  let nearest: Metrics | null = null, best: Metrics | null = null;
  for (const limit of limits) {
    const met = levelBase(p, end, floor, limit);
    if (!met) continue;
    if (nearest && met.hi - nearest.hi > nearest.level!.tol) break;
    nearest ??= met;
    best = met;
  }
  return best && ((best.hi - last.close) / Math.abs(best.hi)) * 100 <= R.formingWithinPct ? best : null;
}

// Quiet base ending on bar `end`: the longest stretch back (across sessions, not before
// `floor`) that stays within both width limits. `daySession` is the session whose normal
// day range is the yardstick (the breakout's, which may be the day after the base ends).
// Long side only.
function quietBase(p: Prepared, end: number, floor: number, daySession = p.sessionOf[end]!): Metrics | null {
  const R = RULES.quietBase, { c } = p, last = c[end], dayRange = p.dayRange[daySession];
  if (!last || !dayRange || end < floor) return null;
  const ref = Math.abs(last.close);
  let hi = -Infinity, lo = Infinity, len = 0;
  for (let j = end; j >= Math.max(0, floor) && len < R.maxBars; j--) {
    const h = Math.max(hi, c[j]!.high), l = Math.min(lo, c[j]!.low);
    if (((h - l) / ref) * 100 > R.maxWidthPct || h - l > R.maxWidthDay * dayRange) break;
    hi = h; lo = l; len++;
  }
  if (len < R.minBars) return null;
  const start = end - len + 1, widthDay = (hi - lo) / dayRange, zoneRv = windowMean(p.rvSum, start, end);
  const position = hi > lo ? (last.close - lo) / (hi - lo) : 1;
  const breakdown: ScoreItem[] = [
    { label: "Base length", value: lerp(len, R.minBars, 8, 150, 30), max: 30 },
    { label: "Tight vs a normal day", value: lerp(widthDay, R.maxWidthDay, 6, 0.3, 30), max: 30 },
    { label: "Price near the trigger", value: lerp(position, 0.5, 4, 1, 20), max: 20 },
    { label: "Volume dry-up", value: lerp(zoneRv, 1, 4, 0.5, 20), max: 20 },
  ];
  return {
    pattern: "QUIET_BASE", start, end, hi, lo, len, rangeAtr: (hi - lo) / (atrBefore(p, start) || Infinity), advanceAtr: 0, trendShare: 0, zoneRv, position,
    score: breakdown.reduce((a, b) => a + b.value, 0), breakdown, quiet: { widthDay },
  };
}

// Quiet-base breakout on bar i. Yahoo gives the 9:15 bar no volume, so a breakout in the
// first candle is judged at 9:20 on the two candles together; nothing triggers at 9:15.
// After a quiet-base breakout the next one needs a new base (`floor`: the bar after it).
function quietBreakoutAt(p: Prepared, i: number, floor: number): Metrics | null {
  const R = RULES.quietBase, { c } = p, bar = c[i];
  if (!bar || time(bar) === "09:15" || time(bar) > RULES.lastEntry) return null;
  const first = time(bar) === "09:20" && p.sessionOf[i - 1] === p.sessionOf[i];
  const end = first ? i - 2 : i - 1, open = first ? c[i - 1]! : bar;
  const candle = { high: Math.max(open.high, bar.high), low: Math.min(open.low, bar.low), close: bar.close };
  if (p.turnoverCr < R.minTurnoverCr || !c[end] || c[end]!.high >= candle.close) return null;
  const met = quietBase(p, end, floor, p.sessionOf[i]!);
  if (!met || !(candle.close > met.hi)) return null;
  const extPct = ((candle.close - met.hi) / Math.abs(met.hi)) * 100, riskPct = ((candle.close - met.lo) / Math.abs(candle.close)) * 100;
  if (extPct < R.minExtPct || extPct >= R.maxExtPct || riskPct < R.minRiskPct || riskPct >= R.maxRiskPct) return null;
  let barSum = 0, volSum = 0, volN = 0;
  for (let j = met.start; j <= met.end; j++) { barSum += c[j]!.high - c[j]!.low; if (time(c[j]!) !== "09:15") { volSum += c[j]!.volume; volN++; } }
  const barVsBase = (candle.high - candle.low) / (barSum / met.len || Infinity), volVsBase = volN && volSum ? bar.volume / (volSum / volN) : 0;
  if (barVsBase < R.minBarVsBase || volVsBase < R.minVolVsBase) return null;
  return { ...met, quiet: { widthDay: met.quiet!.widthDay, candle: { barVsBase, volVsBase, extPct } } };
}

// A quiet base still building at bar `end`: last close in its top quarter, and wide enough
// that the stop would be at least 1% away. Same liquidity rule as the breakout.
function formingQuietBase(p: Prepared, end: number, floor: number): Metrics | null {
  const R = RULES.quietBase, met = p.turnoverCr >= R.minTurnoverCr ? quietBase(p, end, floor) : null;
  if (!met || met.position < R.formingPosition) return null;
  return ((met.hi - met.lo) / Math.abs(met.hi)) * 100 >= R.minRiskPct ? met : null;
}

const DETECT: Record<Exclude<Pattern, "LEVEL" | "QUIET_BASE">, typeof flatBase> = { FLAT_BASE: flatBase, TIGHT_CONSOLIDATION: tightConsolidation, FLAG: flag };

// Breakout at bar i: a base that ended on bar i−1 (same session) and that bar i closed beyond.
function breakoutAt(p: Prepared, pattern: Exclude<Pattern, "LEVEL" | "QUIET_BASE">, i: number, sessionStart: number) {
  const bar = p.c[i];
  const mz = minZone(p.cfg);
  if (!bar || i - sessionStart < mz + 1) return null;
  for (let j = i - mz; j < i; j++) if (p.c[j]!.high >= bar.close) return null; // quick reject
  return DETECT[pattern](p, i - 1, sessionStart, bar.close);
}

// Plain-language evidence, in real prices and the right direction.
function evidence(m: Metrics, dir: Direction, tf: Timeframe, zone: Zone): string[] {
  const long = dir === "LONG", pctTrend = Math.round(m.trendShare * 100);
  if (m.pattern === "QUIET_BASE" && m.quiet) {
    const q = m.quiet, multi = zone.startDate.slice(0, 10) !== zone.endDate.slice(0, 10);
    return [
      `Quiet for ${m.len} bars (${duration(m.len, tf)}${multi ? `, since ${zone.startDate.slice(5, 10)} ${zone.startTime}` : ""}), ${zone.depthPct}% wide: ${round(q.widthDay, 2)}× a normal day's range`,
      `Volume ${round(m.zoneRv, 2)}× normal during the base`,
      q.candle
        ? `Breakout candle ${round(q.candle.barVsBase, 1)}× the base's average candle on ${round(q.candle.volVsBase, 1)}× its volume, closed ${round(q.candle.extPct, 2)}% above the base`
        : `Last close ${Math.round(m.position * 100)}% of the way up the base. Wait for a big candle on heavy volume closing 0.5–2% above it`,
      "Small edge in the backtest (+0.04R to +0.07R a trade after costs): a watchlist, not a sure thing",
    ];
  }
  if (m.pattern === "LEVEL" && m.level) {
    const L = m.level, multi = zone.startDate.slice(0, 10) !== zone.endDate.slice(0, 10), level = long ? zone.high : zone.low;
    const word = long ? "ceiling" : "floor", beyond = long ? "above" : "below";
    return [
      `${L.touches} touches of a flat ${word} at ${money(level)} over ${m.len} bars (${duration(m.len, tf)}${multi ? `, since ${zone.startDate.slice(5, 10)} ${zone.startTime}` : ""})`,
      `Base ${zone.depthPct}% deep${L.widthDay != null ? `, ${round(L.widthDay, 2)}× a normal day's range` : ""}; volume ${round(m.zoneRv, 2)}× normal during it`,
      L.candle
        ? `Breakout candle ${round(L.candle.barVsBase, 1)}× the base's average candle on ${round(L.candle.volVsBase, 1)}× its volume, closed ${round(L.candle.extPct, 2)}% ${beyond} the ${word}`
        : `Last close about ${round((1 - m.position) * zone.depthPct, 2)}% from the ${word}. Strongest breakouts in the backtest: a candle 2.5× the base's average on 3× its volume, closing 0.5–2% ${beyond}`,
      ...(long ? [] : ["Caution: in the backtest (a rising market) breakdowns from quiet bases lost money under every filter tried"]),
    ];
  }
  if (m.pattern === "FLAT_BASE") return [
    `Base ${m.len} bars (${duration(m.len, tf)}), ${zone.depthPct}% deep (${round(m.rangeAtr, 1)}× ATR)`,
    `${long ? "Rose" : "Fell"} ${round(m.advanceAtr, 1)}× ATR into the base, which sits near the ${isSwing(tf) ? "recent" : "session's"} ${long ? "highs" : "lows"}`,
    `Last close ${Math.round(m.position * 100)}% of the way ${long ? "up" : "down"} the range; ${pctTrend}% of closes ${long ? "above a rising" : "below a falling"} 50 EMA`,
    `Volume ${round(m.zoneRv, 2)}× normal during the base`,
  ];
  if (m.pattern === "FLAG" && m.pole) {
    const pole = m.pole, height = pole.high - pole.low;
    return [
      `Pole: ${long ? "rose" : "fell"} ${round(pole.heightAtr, 1)}× ATR in ${pole.len} bars (${duration(pole.len, tf)}), ${Math.round(m.trendShare * 100)}% ${long ? "green" : "red"} candles`,
      `Flag: ${m.len} bars (${duration(m.len, tf)}), ${zone.depthPct}% deep, ${Math.round(((m.hi - m.lo) / height) * 100)}% of the pole's height`,
      `Gave back ${Math.round(((pole.high - m.lo) / height) * 100)}% of the pole; last close ${Math.round(m.position * 100)}% of the way ${long ? "up" : "down"} the flag`,
      `Volume ${round(m.zoneRv, 2)}× normal in the flag vs ${round(pole.rv, 2)}× in the pole`,
    ];
  }
  return [
    `${m.len}-bar range (${duration(m.len, tf)}), ${zone.depthPct}% (${round(m.rangeAtr, 1)}× ATR)`,
    `${pctTrend}% of closes ${long ? "above" : "below"} the 21 EMA; 21 EMA ${long ? "above" : "below"} the 50 EMA, both ${long ? "rising" : "falling"}`,
    `Near the ${long ? "highs after a" : "lows after a"} ${round(m.advanceAtr, 1)}× ATR ${long ? "rise" : "fall"}`,
    `Volume ${round(m.zoneRv, 2)}× normal during the range`,
  ];
}

// ─── Outcome: stop, 2R target or 3:15 square-off ─────────────────────────────
function outcome(p: Prepared, i: number, dir: Direction, entry: number, stop: number, risk: number) {
  const s = p.sessions[p.sessionOf[i]!]!, sign = dir === "LONG" ? 1 : -1, target = entry + sign * RULES.targetR * risk;
  const fav = (b: Candle) => (dir === "LONG" ? b.high : b.low), adv = (b: Candle) => (dir === "LONG" ? b.low : b.high);
  let maxR = 0, reached1R = false;
  if (p.cfg.swing) {
    // Held overnight until the stop or the target; a gap through either fills
    // at that bar's open. Exit times are full dates. Still open at the last bar: OPEN.
    const r = (px: number) => round((sign * (px - entry)) / risk);
    for (let m = i + 1; m < p.c.length; m++) {
      const b = p.c[m]!;
      if (sign * (b.open - target) >= 0) return { outcome: "TARGET" as const, exitPrice: b.open, exitTime: b.date, resultR: r(b.open), maxR: round(Math.max(maxR, r(b.open))), reached1R: true, target };
      if (sign * (b.open - stop) <= 0) return { outcome: "STOP" as const, exitPrice: b.open, exitTime: b.date, resultR: r(b.open), maxR: round(maxR), reached1R, target };
      if (sign * (adv(b) - stop) <= 0) return { outcome: "STOP" as const, exitPrice: stop, exitTime: b.date, resultR: -1, maxR: round(maxR), reached1R, target };
      maxR = Math.max(maxR, (sign * (fav(b) - entry)) / risk); if (maxR >= 1) reached1R = true;
      if (sign * (fav(b) - target) >= 0) return { outcome: "TARGET" as const, exitPrice: target, exitTime: b.date, resultR: RULES.targetR, maxR: round(maxR), reached1R, target };
    }
    const last = p.c.at(-1)!;
    return { outcome: "OPEN" as const, exitPrice: last.close, exitTime: last.date, resultR: r(last.close), maxR: round(maxR), reached1R, target };
  }
  if (time(p.c[i]!) >= RULES.squareOff) return { outcome: "CLOSED" as const, exitPrice: entry, exitTime: time(p.c[i]!), resultR: 0, maxR, reached1R, target };
  for (let m = i + 1; m <= s.end; m++) {
    const b = p.c[m]!;
    if (sign * (adv(b) - stop) <= 0) return { outcome: "STOP" as const, exitPrice: stop, exitTime: time(b), resultR: -1, maxR: round(maxR), reached1R, target };
    maxR = Math.max(maxR, (sign * (fav(b) - entry)) / risk); if (maxR >= 1) reached1R = true;
    if (sign * (fav(b) - target) >= 0) return { outcome: "TARGET" as const, exitPrice: target, exitTime: time(b), resultR: RULES.targetR, maxR: round(maxR), reached1R, target };
    if (time(b) >= RULES.squareOff) return { outcome: "CLOSED" as const, exitPrice: b.close, exitTime: time(b), resultR: round((sign * (b.close - entry)) / risk), maxR: round(maxR), reached1R, target };
  }
  const last = p.c[s.end]!;
  return { outcome: (s.complete ? "CLOSED" : "OPEN") as Setup["outcome"], exitPrice: last.close, exitTime: time(last), resultR: round((sign * (last.close - entry)) / risk), maxR: round(maxR), reached1R, target };
}

// ─── Filters ─────────────────────────────────────────────────────────────────
const f = (key: FilterResult["key"], state: FilterState, note: string): FilterResult => ({ key, label: filterLabels[key], state, note });
function timing(t: string, swing: boolean): FilterResult {
  if (swing) return f("timing", "na", "Time of day is not used on swing timeframes");
  if (t < "09:20") return f("timing", "fail", "First 5 minutes are choppy");
  if (t >= RULES.lastEntry) return f("timing", "fail", "Too close to the 3:15 MIS square-off");
  if (t >= "09:30" && t < "11:30") return f("timing", "pass", "Prime window 9:30–11:30");
  if (t >= "12:00" && t < "13:30") return f("timing", "warn", "Midday: breakouts often stall");
  return f("timing", "pass", "Normal session hours");
}
// Level breakouts: was the breakout candle big and busy compared with the base? In the
// backtest the strongest were 2.5× the base's average candle on 3× its volume.
function forceFilter(m: Metrics): FilterResult {
  const R = RULES.level, c = m.level?.candle ?? m.quiet?.candle;
  if (m.pattern !== "LEVEL" && m.pattern !== "QUIET_BASE") return f("force", "na", "Measured on level breakouts and quiet bases only");
  if (!c) return f("force", "na", `Check at the breakout: a candle ${R.forceBar}× the base's average on ${R.forceVol}× its volume`);
  const big = c.barVsBase >= R.forceBar, busy = c.volVsBase >= R.forceVol;
  const note = `Candle ${round(c.barVsBase, 1)}× the base's average, volume ${round(c.volVsBase, 1)}×`;
  return big && busy ? f("force", "pass", note) : big || busy ? f("force", "warn", `${note}: only one of the two is strong`) : f("force", "fail", `${note}: a weak breakout`);
}
// How far the breakout candle closed beyond the trigger. In the backtest, closes more than
// 2% beyond did worse and more than 4% clearly worse: the move was mostly gone.
function extendedFilter(kind: Setup["kind"], swing: boolean, extPct: number): FilterResult {
  const { warn, fail } = RULES.extendedPct;
  if (swing) return f("extended", "na", "Only tested on same-day charts");
  if (kind !== "BREAKOUT") return f("extended", "na", `Check at the breakout: a close more than ${warn}% beyond the trigger is chasing`);
  const note = `Closed ${round(extPct)}% beyond the trigger`;
  return extPct >= fail ? f("extended", "fail", `${note}: most of the move is gone`) : extPct >= warn ? f("extended", "warn", `${note}: late entry`) : f("extended", "pass", note);
}
const grade = (fs: FilterResult[]): Grade => { const fails = fs.filter(x => x.state === "fail").length, warns = fs.filter(x => x.state === "warn").length; return fails === 0 && warns <= 1 ? "A" : fails <= 1 ? "B" : "C"; };

type Ctx = { change: number; aboveVwap: boolean };
function indexContext(p: Prepared | null) {
  const m = new Map<string, Ctx>(); if (!p) return m;
  p.c.forEach((b, i) => { const L = p.levels[p.sessionOf[i]!]; if (L) m.set(b.date, { change: pct(b.close, L.pdc), aboveVwap: b.close > p.vwap[i]! }); });
  return m;
}
function ctxAt(m: Map<string, Ctx>, date: string, cache: Map<string, string[]>) {
  const hit = m.get(date); if (hit) return hit;
  const d = date.slice(0, 10); let keys = cache.get(d); if (!keys) { keys = [...m.keys()].filter(k => k.startsWith(d)).sort(); cache.set(d, keys); }
  let best: string | undefined; for (const k of keys) { if (k <= date) best = k; else break; } return best ? m.get(best) : undefined;
}

// ─── Scan ────────────────────────────────────────────────────────────────────
export type ScanInput = { stocks: RawStock[]; nifty: Candle[]; bankNifty?: Candle[]; timeframe: Timeframe; sessionOffset?: number; requested?: number };

export function scan({ stocks, nifty, bankNifty = [], timeframe, sessionOffset = 0, requested }: ScanInput): ScanResult {
  const cfg = TF_RULES[timeframe], weekly = timeframe === "1wk";
  const niftyP = nifty.length ? prepare(nifty, cfg) : null, bankP = bankNifty.length ? prepare(bankNifty, cfg) : null;
  const prepared = stocks.filter(s => s.candles.length > 0).map(s => ({ ...s, p: prepare(s.candles, cfg), m: prepare(mirror(s.candles), cfg) }));
  const ref = niftyP ?? prepared[0]?.p, sessions = ref?.sessions.map(s => s.date) ?? [];
  const session = sessions[Math.max(0, sessions.length - 1 - sessionOffset)] ?? "";
  const niftyCtx = indexContext(niftyP), cache = new Map<string, string[]>();

  const sectorAt = new Map<string, Map<string, { sum: number; n: number }>>();
  for (const { sector, p } of prepared) p.c.forEach((b, i) => {
    const L = p.levels[p.sessionOf[i]!]; if (!L) return;
    let m = sectorAt.get(b.date); if (!m) sectorAt.set(b.date, (m = new Map()));
    const e = m.get(sector) ?? { sum: 0, n: 0 }; e.sum += pct(b.close, L.pdc); e.n++; m.set(sector, e);
  });

  // Build a setup (forming or breakout) from long-side metrics and real prices.
  type Stock = (typeof prepared)[number];
  function build(stock: Stock, met: Metrics, dir: Direction, kind: Setup["kind"], i: number): Setup | null {
    const { p } = stock, long = dir === "LONG", bar = p.c[i]!, k = p.sessionOf[i]!, L = p.levels[k];
    if (!L) return null;
    const high = long ? met.hi : -met.lo, low = long ? met.lo : -met.hi, sign = long ? 1 : -1;
    const zone: Zone = { startTime: time(p.c[met.start]!), endTime: time(p.c[met.end]!), startDate: p.c[met.start]!.date, endDate: p.c[met.end]!.date, high: round(high), low: round(low), bars: met.len, depthPct: round(pct(high, low)) };
    const pm = met.pole;
    const pole: Setup["pole"] = pm ? {
      startDate: p.c[pm.start]!.date, endDate: p.c[pm.start + pm.len - 1]!.date,
      high: round(long ? pm.high : -pm.low), low: round(long ? pm.low : -pm.high), bars: pm.len, heightAtr: round(pm.heightAtr, 1),
    } : null;
    const trigger = long ? high : low, stop = long ? low : high;
    const entry = kind === "BREAKOUT" ? bar.close : trigger, risk = Math.abs(entry - stop);
    if (risk <= 0 || (risk / entry) * 100 < RULES.minRiskPct) return null;
    const out = kind === "BREAKOUT" ? outcome(p, i, dir, entry, stop, risk) : null;
    const target = entry + sign * RULES.targetR * risk, rv = p.relVol[i]!, change = pct(bar.close, L.pdc), t = time(bar);
    const mkt = ctxAt(niftyCtx, bar.date, cache), sec = sectorAt.get(bar.date)?.get(stock.sector);
    const peers = sec && sec.n >= 3 ? (sec.sum - change) / (sec.n - 1) : null;
    const beyond = (a: number, b: number) => sign * (a - b) > 0;
    const prevName = weekly ? "previous week" : "previous day";
    const blocker = ([[`${prevName} high`, L.pdh], [`${prevName} low`, L.pdl], [weekly ? "previous week's close" : "previous close", L.pdc], ["previous week high", L.pwh], ["previous week low", L.pwl]] as Array<[string, number | null]>)
      .filter((x): x is [string, number] => x[1] != null && beyond(x[1], entry * (1 + sign * 0.0005)) && !beyond(x[1], target))
      .sort((a, b) => sign * (a[1] - b[1]))[0];
    const filters: FilterResult[] = [
      mkt ? f("market", (long ? mkt.change > 0 && mkt.aboveVwap : mkt.change < 0 && !mkt.aboveVwap) ? "pass" : "fail", `Nifty ${mkt.change >= 0 ? "+" : ""}${round(mkt.change)}%${weekly ? " this week" : ""}, ${mkt.aboveVwap ? "above" : "below"} ${trendLineLabel(timeframe)}`) : f("market", "na", "Nifty data unavailable"),
      peers == null ? f("sector", "na", "Too few stocks from this sector in the list") : f("sector", sign * peers > 0 ? "pass" : "fail", `${stock.sector} peers ${peers >= 0 ? "+" : ""}${round(peers)}% on average`),
      mkt ? f("rs", sign * (change - mkt.change) > 0 ? "pass" : "fail", `Stock ${change >= 0 ? "+" : ""}${round(change)}% vs Nifty ${mkt.change >= 0 ? "+" : ""}${round(mkt.change)}%`) : f("rs", "na", "Nifty data unavailable"),
      kind === "BREAKOUT" ? f("volume", rv >= RULES.confirmVolume ? "pass" : "fail", `Breakout candle ${round(rv, 1)}× normal volume${cfg.daysPerSession === 1 && cfg.barMin < 375 ? ` for ${t}` : ""}`) : f("volume", "na", `Check at the breakout: needs ${RULES.confirmVolume}× normal volume`),
      forceFilter(met),
      extendedFilter(kind, cfg.swing, (sign * (entry - trigger) / trigger) * 100),
      cfg.swing ? f("stopRoom", "na", "Only tested on same-day charts") :
      // A caution, not a fail: the evidence comes from quiet-base trades, and most 5-min
      // flat bases, tight ranges and flags have stops this close.
      (risk / entry) * 100 < RULES.minStopPct ? f("stopRoom", "warn", `Stop only ${round((risk / entry) * 100)}% away: in the backtest, noise and costs stopped out most stops under ${RULES.minStopPct}%`) : f("stopRoom", "pass", `Stop ${round((risk / entry) * 100)}% away`),
      // Timing belongs to the breakout: a base still forming is not judged by the time of the
      // bar it was seen on (at the close that would fail every one of them).
      kind === "FORMING" && !cfg.swing ? f("timing", "na", `Checked at the breakout: no entries before 9:20 or after ${RULES.lastEntry.replace(/^15/, "3")}`) : timing(t, cfg.swing),
      blocker ? f("room", "fail", `${blocker[0]} ${money(blocker[1])} sits before the 2R target`) : f("room", "pass", "No major level before the 2R target"),
      f("liquidity", p.turnoverCr >= RULES.liquidityCr ? "pass" : "fail", `Avg. ₹${Math.round(p.turnoverCr).toLocaleString("en-IN")} cr traded per day`),
      weekly ? f("circuit", "na", "Circuit bands are daily; not checked on weekly bars") :
      (long ? change <= -RULES.circuitPct : change >= RULES.circuitPct) ? f("circuit", "warn", `${change >= 0 ? "Up" : "Down"} ${round(Math.abs(change), 1)}%: may hit a circuit and freeze`) : f("circuit", "pass", "Not near a circuit band"),
    ];
    return {
      id: `${timeframe}|${stock.symbol}|${bar.date}|${met.pattern}|${dir}|${kind}`,
      symbol: stock.symbol, name: stock.name, sector: stock.sector, timeframe, session: day(bar),
      pattern: met.pattern, direction: dir, kind, zone, pole,
      trigger: round(trigger), stop: round(stop), target: round(target), risk: round(risk), riskPct: round((risk / entry) * 100),
      time: t, entry: round(entry), relVolume: round(rv, 2), volumeConfirmed: kind === "BREAKOUT" && rv >= RULES.confirmVolume,
      outcome: out?.outcome ?? "OPEN", exitPrice: round(out?.exitPrice ?? bar.close), exitTime: out?.exitTime ?? t, resultR: out?.resultR ?? 0, maxR: out?.maxR ?? 0, reached1R: out?.reached1R ?? false,
      distancePct: round(pct(trigger, bar.close)),
      score: met.score, breakdown: met.breakdown, filters, grade: grade(filters),
      evidence: [...evidence(met, dir, timeframe, zone), ...(kind === "BREAKOUT" && !cfg.swing && t > RULES.lastEntry ? ["After 3:00: too late to enter today. Watch how it opens next session"] : [])],
    };
  }

  const breakouts: Setup[] = [], forming: Setup[] = [], summaries: StockSummary[] = [];
  for (const stock of prepared) {
    for (const [dir, P] of [["LONG", stock.p], ["SHORT", stock.m]] as Array<[Direction, Prepared]>) {
      // Same-day timeframes keep a base inside one session; on swing timeframes the whole history is one span.
      const spans = cfg.swing ? [{ start: 0, end: P.c.length - 1 }] : P.sessions;
      const patterns = PATTERNS.filter(x => scansPattern(x, timeframe, dir));
      // Level breakouts: bases span sessions, and after a breakout the next base must start
      // after it (levelAt lists the bars where level breakouts fired).
      const levelAt: Array<{ at: number; level: number }> = [], quietAt: number[] = [];
      for (const s of spans) {
        if (!cfg.swing && !P.levels[P.sessionOf[s.start]!]) continue;
        const lastAt = new Map<Pattern, number>();
        for (let i = s.start + 1; i <= s.end; i++) for (const pattern of patterns) {
          let met: Metrics | null;
          if (pattern === "QUIET_BASE") met = quietBreakoutAt(P, i, (quietAt.at(-1) ?? -1) + 1);
          else if (pattern === "LEVEL") {
            const last = levelAt.at(-1) ?? null;
            met = levelBreakoutAt(P, i, last);
            // Small steps up the same zone soon after a breakout are not new setups.
            if (met && last && i - last.at < RULES.level.cooldownBars && met.hi - last.level < (RULES.level.cooldownStepPct / 100) * Math.abs(last.level)) met = null;
          }
          else {
            if (i < s.start + minZone(cfg) + 1 || i - (lastAt.get(pattern) ?? -Infinity) < cfg.eventSpacing) continue;
            met = breakoutAt(P, pattern, i, s.start);
          }
          if (!met) continue;
          const setup = build(stock, met, dir, "BREAKOUT", i);
          if (setup) { breakouts.push(setup); lastAt.set(pattern, i); if (pattern === "LEVEL") levelAt.push({ at: i, level: met.hi }); if (pattern === "QUIET_BASE") quietAt.push(i); }
        }
      }
      // Bases still forming at the last bar of the chosen session.
      const s = P.sessions.find(x => x.date === session);
      if (s) for (const pattern of patterns) {
        const met = pattern === "QUIET_BASE" ? formingQuietBase(P, s.end, (quietAt.filter(x => x <= s.end).at(-1) ?? -1) + 1) : pattern === "LEVEL" ? formingLevel(P, s.end, (levelAt.filter(x => x.at <= s.end).at(-1)?.at ?? -1) + 1) : DETECT[pattern](P, s.end, cfg.swing ? 0 : s.start);
        const setup = met ? build(stock, met, dir, "FORMING", s.end) : null;
        if (setup) forming.push(setup);
      }
    }
    const k = stock.p.sessions.findIndex(x => x.date === session), s = stock.p.sessions[k], L = stock.p.levels[k];
    if (s && L) { const b = stock.p.c[s.end]!; summaries.push({ symbol: stock.symbol, name: stock.name, sector: stock.sector, price: b.close, changePct: round(pct(b.close, L.pdc)), vwap: round(stock.p.vwap[s.end]!), aboveVwap: b.close > stock.p.vwap[s.end]!, turnoverCr: Math.round(stock.p.turnoverCr), levels: L }); }
  }

  const market: MarketState[] = [];
  for (const [name, symbol, ip] of [["Nifty 50", "^NSEI", niftyP], ["Nifty Bank", "^NSEBANK", bankP]] as const) {
    if (!ip) continue;
    const k = ip.sessions.findIndex(s => s.date === session), s = ip.sessions[k], L = ip.levels[k]; if (!s || !L) continue;
    const b = ip.c[s.end]!, ch = pct(b.close, L.pdc), above = b.close > ip.vwap[s.end]!;
    market.push({ symbol, name, price: round(b.close), changePct: round(ch), aboveVwap: above, bias: ch > 0 && above ? "LONG" : ch < 0 && !above ? "SHORT" : "MIXED" });
  }

  // Same-day: trades from finished sessions. Swing: every trade that has hit its stop or target.
  const finished = new Set(ref?.sessions.filter(s => s.complete).map(s => s.date) ?? []);
  const done = breakouts.filter(x => (cfg.swing || finished.has(x.session)) && x.outcome !== "OPEN");
  const k0 = sessions.indexOf(session), recent = new Set(sessions.slice(Math.max(0, k0 - cfg.recentSessions + 1), k0 + 1));
  const win = (g: Setup[]) => (g.length ? round((g.filter(x => x.outcome === "TARGET").length / g.length) * 100, 1) : 0);
  const avgR = (g: Setup[]) => (g.length ? round(mean(g.map(x => x.resultR))) : 0);
  const stats: PatternStat[] = PATTERNS.flatMap(pattern => (["LONG", "SHORT"] as Direction[]).filter(d => scansPattern(pattern, timeframe, d)).map(direction => {
    const g = done.filter(x => x.pattern === pattern && x.direction === direction), a = g.filter(x => x.grade === "A");
    return { pattern, direction, signals: g.length, targets: g.filter(x => x.outcome === "TARGET").length, stops: g.filter(x => x.outcome === "STOP").length, closed: g.filter(x => x.outcome === "CLOSED").length, winRate: win(g), avgR: avgR(g), gradeA: a.length, gradeAWinRate: win(a), gradeAAvgR: avgR(a) };
  }));

  const refSession = ref?.sessions.find(s => s.date === session);
  const order: Record<Grade, number> = { A: 0, B: 1, C: 2 };
  return {
    timeframe, swing: cfg.swing, breakoutSessions: cfg.recentSessions, session, sessions, asOf: refSession && ref ? ref.c[refSession.end]!.date : "", sessionComplete: refSession?.complete ?? false,
    market, stocks: summaries,
    forming: forming.sort((a, b) => order[a.grade] - order[b.grade] || b.score - a.score),
    breakouts: breakouts.filter(x => recent.has(x.session)).sort((a, b) => `${b.session} ${b.time}`.localeCompare(`${a.session} ${a.time}`) || order[a.grade] - order[b.grade]),
    stats, statsSessions: cfg.swing ? sessions.length : finished.size,
    requested: requested ?? stocks.length, loaded: prepared.length, generatedAt: new Date().toISOString(),
  };
}

// Bars and indicators for one stock's chart, up to the end of the chosen session: on 5-min,
// that session and the two before it; on every other timeframe, the last 200 candles
// (fewer if the download is shorter).
const CHART_BARS = 200, CHART_SESSIONS_5M = 3;
export function chartData(symbol: string, timeframe: Timeframe, candles: Candle[], session: string): ChartData {
  const cfg = TF_RULES[timeframe], p = prepare(candles, cfg), k = p.sessions.findIndex(s => s.date === session), idx = k >= 0 ? k : p.sessions.length - 1;
  const bar = (j: number) => ({ ...p.c[j]!, ema21: round(p.ema21[j]!), ema50: round(p.ema50[j]!), vwap: round(p.vwap[j]!), session: day(p.c[j]!) });
  const end = p.sessions[idx]?.end ?? -1, bars: ChartData["bars"] = [];
  const from = timeframe === "5m" ? (p.sessions[Math.max(0, idx - CHART_SESSIONS_5M + 1)]?.start ?? 0) : Math.max(0, end - CHART_BARS + 1);
  for (let j = from; j <= end; j++) bars.push(bar(j));
  return { symbol, timeframe, session: p.sessions[idx]?.date ?? session, bars, levels: p.levels[idx] ?? null };
}
