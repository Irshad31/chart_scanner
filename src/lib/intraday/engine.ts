// Intraday base engine: flat base and tight consolidation on 1-minute and
// 5-minute NSE bars, long (breakout above a base near the highs) and short
// (breakdown below a base near the lows), with filters, grades, trade
// outcomes and per-pattern statistics.
import {
  PATTERNS, barMinutes, filterLabels,
  type Candle, type ChartData, type Direction, type FilterResult, type FilterState, type Grade, type Levels, type MarketState,
  type Pattern, type PatternStat, type RawStock, type ScanResult, type ScoreItem, type Setup, type StockSummary, type Timeframe, type Zone,
} from "./types";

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
  liquidityCr: 50, circuitPct: 9,
  squareOff: "15:15", lastEntry: "15:00",
};
// Lengths per timeframe. A 1-min chart has five times as many bars, so its
// bases need more bars (a 5-bar range is only 5 minutes of noise there).
export const TF_RULES: Record<Timeframe, { atrLookback: number; eventSpacing: number; flat: [number, number]; tight: [number, number] }> = {
  "5m": { atrLookback: 50, eventSpacing: 10, flat: [20, 60], tight: [5, 15] }, // flat base 1h40–5h, tight 25–75 min
  "1m": { atrLookback: 100, eventSpacing: 30, flat: [30, 120], tight: [10, 30] }, // flat base 30 min–2h, tight 10–30 min
};
type Cfg = (typeof TF_RULES)[Timeframe];
const minZone = (cfg: Cfg) => Math.min(cfg.flat[0], cfg.tight[0]);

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
const duration = (bars: number, tf: Timeframe) => { const m = bars * barMinutes[tf]; return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`; };

// ─── Preparation ─────────────────────────────────────────────────────────────
type Session = { date: string; start: number; end: number; complete: boolean };
type Prepared = {
  c: Candle[]; sessions: Session[]; sessionOf: number[];
  ema21: number[]; ema50: number[]; vwap: number[]; relVol: number[]; atr: number[];
  levels: (Levels | null)[]; turnoverCr: number;
  // Prefix sums and rolling windows so each base check is O(1).
  atrSum: number[]; rvSum: number[]; above21Sum: number[]; above50Sum: number[]; priorLow: number[]; priorHigh: number[];
  cfg: Cfg;
};
const prefix = (v: number[]) => { const out = [0]; for (const x of v) out.push(out.at(-1)! + x); return out; };
const windowMean = (sum: number[], from: number, to: number) => (to < from ? 0 : (sum[to + 1]! - sum[from]!) / (to - from + 1));

function prepare(c: Candle[], cfg: Cfg = TF_RULES["5m"]): Prepared {
  const sessions: Session[] = [], sessionOf: number[] = [];
  c.forEach((b, i) => { const last = sessions.at(-1); if (!last || last.date !== day(b)) sessions.push({ date: day(b), start: i, end: i, complete: false }); else last.end = i; sessionOf.push(sessions.length - 1); });
  for (const s of sessions) s.complete = time(c[s.end]!) >= "15:25";
  const closes = c.map(b => b.close), ema21 = ema(closes, 21), ema50 = ema(closes, 50);
  // True range ignores the overnight gap on each session's first bar, so a gap
  // does not inflate the "normal" intraday bar size.
  const tr = c.map((b, i) => { const pc = sessionOf[i - 1] === sessionOf[i] ? c[i - 1]!.close : b.open; return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc)); });
  const atr = tr.map((_, i) => mean(tr.slice(Math.max(0, i - 13), i + 1)));
  const vwap: number[] = [];
  for (const s of sessions) { let pv = 0, v = 0, tp = 0; for (let i = s.start; i <= s.end; i++) { const b = c[i]!, t = (b.high + b.low + b.close) / 3; pv += t * Math.abs(b.volume); v += Math.abs(b.volume); tp += t; vwap[i] = v > 0 ? pv / v : tp / (i - s.start + 1); } }
  // Relative volume vs the same time slot on up to 10 earlier sessions.
  const slots = new Map<string, number[]>(), relVol: number[] = [];
  c.forEach((b, i) => { const slot = time(b), past = slots.get(slot) ?? []; let base = mean(past); if (!base) base = mean(c.slice(Math.max(0, i - 20), i).map(x => x.volume)); relVol[i] = base > 0 ? b.volume / base : 1; slots.set(slot, [...past, b.volume].slice(-10)); });
  const levels = sessions.map((s, k): Levels | null => {
    const prev = sessions[k - 1]; if (!prev) return null;
    const pb = c.slice(prev.start, prev.end + 1), wk = weekKey(s.date), earlier = sessions.slice(0, k).filter(x => weekKey(x.date) < wk);
    const lastWeek = earlier.length ? weekKey(earlier.at(-1)!.date) : null;
    const wb = lastWeek ? earlier.filter(x => weekKey(x.date) === lastWeek).flatMap(x => c.slice(x.start, x.end + 1)) : [];
    return { pdh: Math.max(...pb.map(b => b.high)), pdl: Math.min(...pb.map(b => b.low)), pdc: pb.at(-1)!.close, pwh: wb.length ? Math.max(...wb.map(b => b.high)) : null, pwl: wb.length ? Math.min(...wb.map(b => b.low)) : null };
  });
  const turnoverCr = mean(sessions.filter(s => s.complete).map(s => c.slice(s.start, s.end + 1).reduce((a, b) => a + Math.abs(b.close * b.volume), 0))) / 1e7;
  // Lowest low / highest high of the atrLookback bars before each index.
  const priorLow: number[] = [], priorHigh: number[] = [];
  for (let i = 0; i < c.length; i++) {
    let lo = Infinity, hi = -Infinity;
    for (let j = Math.max(0, i - cfg.atrLookback); j < i; j++) { lo = Math.min(lo, c[j]!.low); hi = Math.max(hi, c[j]!.high); }
    priorLow.push(lo); priorHigh.push(hi);
  }
  return {
    c, sessions, sessionOf, ema21, ema50, vwap, relVol, atr, levels, turnoverCr,
    atrSum: prefix(atr), rvSum: prefix(relVol),
    above21Sum: prefix(c.map((b, i) => (b.close >= ema21[i]! ? 1 : 0))), above50Sum: prefix(c.map((b, i) => (b.close >= ema50[i]! ? 1 : 0))),
    priorLow, priorHigh, cfg,
  };
}
// Shorts use the same rules on an upside-down chart (every price negated), so a
// base near the lows becomes a base near the highs. EMAs, VWAP and ATR all
// carry over exactly.
const mirror = (c: Candle[]): Candle[] => c.map(b => ({ date: b.date, open: -b.open, high: -b.low, low: -b.high, close: -b.close, volume: b.volume }));
const atrBefore = (p: Prepared, start: number) => { const from = Math.max(0, start - p.cfg.atrLookback); return start - 1 >= from ? windowMean(p.atrSum, from, start - 1) : p.atr[0] ?? 0; };

// ─── Base rules (written for the long side) ──────────────────────────────────
type Metrics = { pattern: Pattern; start: number; end: number; hi: number; lo: number; len: number; rangeAtr: number; advanceAtr: number; trendShare: number; zoneRv: number; position: number; score: number; breakdown: ScoreItem[] };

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
const DETECT: Record<Pattern, typeof flatBase> = { FLAT_BASE: flatBase, TIGHT_CONSOLIDATION: tightConsolidation };

// Breakout at bar i: a base that ended on bar i−1 (same session) and that bar i closed beyond.
function breakoutAt(p: Prepared, pattern: Pattern, i: number, sessionStart: number) {
  const bar = p.c[i];
  const mz = minZone(p.cfg);
  if (!bar || i - sessionStart < mz + 1) return null;
  for (let j = i - mz; j < i; j++) if (p.c[j]!.high >= bar.close) return null; // quick reject
  return DETECT[pattern](p, i - 1, sessionStart, bar.close);
}

// Plain-language evidence, in real prices and the right direction.
function evidence(m: Metrics, dir: Direction, tf: Timeframe, zone: Zone): string[] {
  const long = dir === "LONG", pctTrend = Math.round(m.trendShare * 100);
  if (m.pattern === "FLAT_BASE") return [
    `Base ${m.len} bars (${duration(m.len, tf)}), ${zone.depthPct}% deep (${round(m.rangeAtr, 1)}× ATR)`,
    `${long ? "Rose" : "Fell"} ${round(m.advanceAtr, 1)}× ATR into the base, which sits near the session's ${long ? "highs" : "lows"}`,
    `Last close ${Math.round(m.position * 100)}% of the way ${long ? "up" : "down"} the range; ${pctTrend}% of closes ${long ? "above a rising" : "below a falling"} 50 EMA`,
    `Volume ${round(m.zoneRv, 2)}× normal during the base`,
  ];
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
function timing(t: string): FilterResult {
  if (t < "09:20") return f("timing", "fail", "First 5 minutes are choppy");
  if (t >= RULES.lastEntry) return f("timing", "fail", "Too close to the 3:15 MIS square-off");
  if (t >= "09:30" && t < "11:30") return f("timing", "pass", "Prime window 9:30–11:30");
  if (t >= "12:00" && t < "13:30") return f("timing", "warn", "Midday: breakouts often stall");
  return f("timing", "pass", "Normal session hours");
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
type StockSourceLike = { symbol: string; name: string; sector: string };
export type ScanInput = { stocks: RawStock[]; nifty: Candle[]; bankNifty?: Candle[]; timeframe: Timeframe; sessionOffset?: number; requested?: number };

export function scan({ stocks, nifty, bankNifty = [], timeframe, sessionOffset = 0, requested }: ScanInput): ScanResult {
  const cfg = TF_RULES[timeframe];
  const niftyP = nifty.length ? prepare(nifty, cfg) : null, bankP = bankNifty.length ? prepare(bankNifty, cfg) : null;
  // Stocks are prepared one at a time further down and dropped afterwards: with
  // ~1,600 stocks on 1-min data, holding every stock's indicators at once would
  // need several hundred MB.
  const universe = stocks.filter(s => s.candles.length > 0);
  const ref = niftyP ?? (universe[0] ? prepare(universe[0].candles, cfg) : undefined), sessions = ref?.sessions.map(s => s.date) ?? [];
  const session = sessions[Math.max(0, sessions.length - 1 - sessionOffset)] ?? "";
  const niftyCtx = indexContext(niftyP), cache = new Map<string, string[]>();

  const sectorAt = new Map<string, Map<string, { sum: number; n: number }>>();
  // Sector average change at every bar, straight from the candles (previous
  // session's close as the reference), for the "sector agrees" filter.
  for (const { sector, candles } of universe) {
    let date = "", prevClose = NaN, pdc = NaN;
    for (const b of candles) {
      const d = day(b);
      if (d !== date) { pdc = prevClose; date = d; }
      prevClose = b.close;
      if (!Number.isFinite(pdc)) continue;
      let m = sectorAt.get(b.date); if (!m) sectorAt.set(b.date, (m = new Map()));
      const e = m.get(sector) ?? { sum: 0, n: 0 }; e.sum += pct(b.close, pdc); e.n++; m.set(sector, e);
    }
  }

  // Build a setup (forming or breakout) from long-side metrics and real prices.
  type Stock = StockSourceLike & { p: Prepared };
  function build(stock: Stock, met: Metrics, dir: Direction, kind: Setup["kind"], i: number): Setup | null {
    const { p } = stock, long = dir === "LONG", bar = p.c[i]!, k = p.sessionOf[i]!, L = p.levels[k];
    if (!L) return null;
    const high = long ? met.hi : -met.lo, low = long ? met.lo : -met.hi, sign = long ? 1 : -1;
    const zone: Zone = { startTime: time(p.c[met.start]!), endTime: time(p.c[met.end]!), startDate: p.c[met.start]!.date, endDate: p.c[met.end]!.date, high: round(high), low: round(low), bars: met.len, depthPct: round(pct(high, low)) };
    const trigger = long ? high : low, stop = long ? low : high;
    const entry = kind === "BREAKOUT" ? bar.close : trigger, risk = Math.abs(entry - stop);
    if (risk <= 0 || (risk / entry) * 100 < RULES.minRiskPct) return null;
    const out = kind === "BREAKOUT" ? outcome(p, i, dir, entry, stop, risk) : null;
    const target = entry + sign * RULES.targetR * risk, rv = p.relVol[i]!, change = pct(bar.close, L.pdc), t = time(bar);
    const mkt = ctxAt(niftyCtx, bar.date, cache), sec = sectorAt.get(bar.date)?.get(stock.sector);
    const peers = sec && sec.n >= 3 ? (sec.sum - change) / (sec.n - 1) : null;
    const beyond = (a: number, b: number) => sign * (a - b) > 0;
    const blocker = ([["previous day high", L.pdh], ["previous day low", L.pdl], ["previous close", L.pdc], ["previous week high", L.pwh], ["previous week low", L.pwl]] as Array<[string, number | null]>)
      .filter((x): x is [string, number] => x[1] != null && beyond(x[1], entry * (1 + sign * 0.0005)) && !beyond(x[1], target))
      .sort((a, b) => sign * (a[1] - b[1]))[0];
    const filters: FilterResult[] = [
      mkt ? f("market", (long ? mkt.change > 0 && mkt.aboveVwap : mkt.change < 0 && !mkt.aboveVwap) ? "pass" : "fail", `Nifty ${mkt.change >= 0 ? "+" : ""}${round(mkt.change)}%, ${mkt.aboveVwap ? "above" : "below"} VWAP`) : f("market", "na", "Nifty data unavailable"),
      peers == null ? f("sector", "na", "Too few stocks from this sector in the list") : f("sector", sign * peers > 0 ? "pass" : "fail", `${stock.sector} peers ${peers >= 0 ? "+" : ""}${round(peers)}% on average`),
      mkt ? f("rs", sign * (change - mkt.change) > 0 ? "pass" : "fail", `Stock ${change >= 0 ? "+" : ""}${round(change)}% vs Nifty ${mkt.change >= 0 ? "+" : ""}${round(mkt.change)}%`) : f("rs", "na", "Nifty data unavailable"),
      kind === "BREAKOUT" ? f("volume", rv >= RULES.confirmVolume ? "pass" : "fail", `Breakout candle ${round(rv, 1)}× normal volume for ${t}`) : f("volume", "na", `Check at the breakout: needs ${RULES.confirmVolume}× normal volume`),
      timing(t),
      blocker ? f("room", "fail", `${blocker[0]} ${money(blocker[1])} sits before the 2R target`) : f("room", "pass", "No major level before the 2R target"),
      f("liquidity", p.turnoverCr >= RULES.liquidityCr ? "pass" : "fail", `Avg. ₹${Math.round(p.turnoverCr).toLocaleString("en-IN")} cr traded per day`),
      (long ? change <= -RULES.circuitPct : change >= RULES.circuitPct) ? f("circuit", "warn", `${change >= 0 ? "Up" : "Down"} ${round(Math.abs(change), 1)}%: may hit a circuit and freeze`) : f("circuit", "pass", "Not near a circuit band"),
    ];
    return {
      id: `${timeframe}|${stock.symbol}|${bar.date}|${met.pattern}|${dir}|${kind}`,
      symbol: stock.symbol, name: stock.name, sector: stock.sector, timeframe, session: day(bar),
      pattern: met.pattern, direction: dir, kind, zone,
      trigger: round(trigger), stop: round(stop), target: round(target), risk: round(risk), riskPct: round((risk / entry) * 100),
      time: t, entry: round(entry), relVolume: round(rv, 2), volumeConfirmed: kind === "BREAKOUT" && rv >= RULES.confirmVolume,
      outcome: out?.outcome ?? "OPEN", exitPrice: round(out?.exitPrice ?? bar.close), exitTime: out?.exitTime ?? t, resultR: out?.resultR ?? 0, maxR: out?.maxR ?? 0, reached1R: out?.reached1R ?? false,
      distancePct: round(pct(trigger, bar.close)),
      score: met.score, breakdown: met.breakdown, evidence: evidence(met, dir, timeframe, zone), filters, grade: grade(filters),
    };
  }

  const breakouts: Setup[] = [], forming: Setup[] = [], summaries: StockSummary[] = [];
  for (const raw of universe) {
    const stock: Stock = { ...raw, p: prepare(raw.candles, cfg) }, mirrored = prepare(mirror(raw.candles), cfg);
    for (const [dir, P] of [["LONG", stock.p], ["SHORT", mirrored]] as Array<[Direction, Prepared]>) {
      for (const s of P.sessions) {
        if (!P.levels[P.sessionOf[s.start]!]) continue;
        const lastAt = new Map<Pattern, number>();
        for (let i = s.start + minZone(cfg) + 1; i <= s.end; i++) for (const pattern of PATTERNS) {
          if (i - (lastAt.get(pattern) ?? -Infinity) < cfg.eventSpacing) continue;
          const met = breakoutAt(P, pattern, i, s.start);
          if (!met) continue;
          const setup = build(stock, met, dir, "BREAKOUT", i);
          if (setup) { breakouts.push(setup); lastAt.set(pattern, i); }
        }
      }
      // Bases still forming at the last bar of the chosen session.
      const s = P.sessions.find(x => x.date === session);
      if (s) for (const pattern of PATTERNS) {
        const met = DETECT[pattern](P, s.end, s.start);
        const setup = met ? build(stock, met, dir, "FORMING", s.end) : null;
        if (setup) forming.push(setup);
      }
    }
    const k = stock.p.sessions.findIndex(x => x.date === session), s = stock.p.sessions[k], L = stock.p.levels[k];
    // Change over the last hour (or since the open, if the session is younger).
    const hourAgo = s ? stock.p.c[Math.max(s.start, s.end - Math.round(60 / barMinutes[timeframe]))]! : undefined;
    if (s && L && hourAgo) { const b = stock.p.c[s.end]!; summaries.push({ symbol: stock.symbol, name: stock.name, sector: stock.sector, price: b.close, changePct: round(pct(b.close, L.pdc)), hourChangePct: round(pct(b.close, hourAgo.close)), vwap: round(stock.p.vwap[s.end]!), aboveVwap: b.close > stock.p.vwap[s.end]!, turnoverCr: Math.round(stock.p.turnoverCr), levels: L }); }
  }

  const market: MarketState[] = [];
  for (const [name, symbol, ip] of [["Nifty 50", "^NSEI", niftyP], ["Nifty Bank", "^NSEBANK", bankP]] as const) {
    if (!ip) continue;
    const k = ip.sessions.findIndex(s => s.date === session), s = ip.sessions[k], L = ip.levels[k]; if (!s || !L) continue;
    const b = ip.c[s.end]!, ch = pct(b.close, L.pdc), above = b.close > ip.vwap[s.end]!;
    const hourAgo = ip.c[Math.max(s.start, s.end - Math.round(60 / barMinutes[timeframe]))]!;
    market.push({ symbol, name, price: round(b.close), changePct: round(ch), hourChangePct: round(pct(b.close, hourAgo.close)), aboveVwap: above, bias: ch > 0 && above ? "LONG" : ch < 0 && !above ? "SHORT" : "MIXED" });
  }

  const finished = new Set(ref?.sessions.filter(s => s.complete).map(s => s.date) ?? []);
  const done = breakouts.filter(x => finished.has(x.session) && x.outcome !== "OPEN");
  const win = (g: Setup[]) => (g.length ? round((g.filter(x => x.outcome === "TARGET").length / g.length) * 100, 1) : 0);
  const avgR = (g: Setup[]) => (g.length ? round(mean(g.map(x => x.resultR))) : 0);
  const stats: PatternStat[] = PATTERNS.flatMap(pattern => (["LONG", "SHORT"] as Direction[]).map(direction => {
    const g = done.filter(x => x.pattern === pattern && x.direction === direction), a = g.filter(x => x.grade === "A");
    return { pattern, direction, signals: g.length, targets: g.filter(x => x.outcome === "TARGET").length, stops: g.filter(x => x.outcome === "STOP").length, closed: g.filter(x => x.outcome === "CLOSED").length, winRate: win(g), avgR: avgR(g), gradeA: a.length, gradeAWinRate: win(a), gradeAAvgR: avgR(a) };
  }));

  const refSession = ref?.sessions.find(s => s.date === session);
  const order: Record<Grade, number> = { A: 0, B: 1, C: 2 };
  return {
    timeframe, session, sessions, asOf: refSession && ref ? ref.c[refSession.end]!.date : "", sessionComplete: refSession?.complete ?? false,
    market, stocks: summaries,
    forming: forming.sort((a, b) => order[a.grade] - order[b.grade] || b.score - a.score),
    breakouts: breakouts.filter(x => x.session === session).sort((a, b) => b.time.localeCompare(a.time) || order[a.grade] - order[b.grade]),
    stats, statsSessions: finished.size,
    requested: requested ?? stocks.length, loaded: universe.length, generatedAt: new Date().toISOString(),
  };
}

// Bars and indicators for one stock's chart: the chosen session (1-min), or it and the one before (5-min).
export function chartData(symbol: string, timeframe: Timeframe, candles: Candle[], session: string): ChartData {
  const p = prepare(candles, TF_RULES[timeframe]), k = p.sessions.findIndex(s => s.date === session), idx = k >= 0 ? k : p.sessions.length - 1;
  const keep = p.sessions.slice(Math.max(0, idx - (timeframe === "5m" ? 1 : 0)), idx + 1);
  const bars = keep.flatMap(s => p.c.slice(s.start, s.end + 1).map((b, m) => ({ ...b, ema21: round(p.ema21[s.start + m]!), ema50: round(p.ema50[s.start + m]!), vwap: round(p.vwap[s.start + m]!), session: s.date })));
  return { symbol, timeframe, session: keep.at(-1)?.date ?? session, bars, levels: p.levels[idx] ?? null };
}
