// Quiet base on 1-min bars, near yesterday's close: the stock opens near that
// close, then from some point between 9:15 and 10:00 spends at least 30 minutes
// in a narrow range next to it, with the 21 and 50 EMA close together. A 1-min
// close beyond the base before 12:00 is the breakout. Stop: the other side.
//
// How it did on 19 sessions is in the README and on the page (Stats).
import type { Candle } from "../base-scanner/types.ts";
import { RULES, bySession, finishedBars, resultsOf } from "./engine.ts";
import { BASE_CHECKS, type Check, type NearClose, type OrbSetup, type QuietBar, type QuietScan, type Side } from "./types.ts";

export const QUIET = {
  maxGapPct: 0.5, // open within 0.5% of yesterday's close
  maxBaseGapPct: 1, // the nearer edge of the base is within 1% of it too
  minLength: 30, // 1-min candles; the longest base that fits is used
  startBy: "10:00", // and it starts between 9:15 and this
  maxWidth: 0.2, // high to low, as a share of a normal day's range
  maxEmaGap: 0.03, // average distance between the 21 and 50 EMA, same unit
  minRiskPct: 0.3, // a closer stop loses too much to costs
  lastEntry: "12:00", squareOff: "15:14",
  checkVolume: 3, checkLength: 45,
  chartYesterday: 30, // candles of the day before on the chart
};

const round = (n: number, d = 2) => Number(n.toFixed(d));
const time = (b: Candle) => b.date.slice(11, 16);
function ema(v: number[], period: number) { const k = 2 / (period + 1); let cur = v[0] ?? 0; return v.map((x, i) => (cur = i ? x * k + cur * (1 - k) : x)); }

export function scanQuietBases(stocks: Array<NearClose & { candles: Candle[] }>, session: string, now: string): QuietScan {
  const waiting: OrbSetup[] = [], breakouts: OrbSetup[] = [];
  let asOf = "", loaded = 0;
  for (const s of stocks) {
    const c = finishedBars(s.candles, now, 1), closes = c.map(b => b.close), e21 = ema(closes, 21), e50 = ema(closes, 50);
    const start = c.findIndex(b => b.date.startsWith(session)), bars = bySession(c).get(session);
    if (!bars || time(bars[0]!) !== "09:15") continue;
    loaded++;
    if (bars.at(-1)!.date > asOf) asOf = bars.at(-1)!.date;

    // The longest quiet base on the candles just before bars[i], with its entry on `side`.
    const baseBefore = (i: number, side: Side | null, close: number) => {
      let hi = -Infinity, lo = Infinity, volume = 0, emaGap = 0, n = 0, best: { hi: number; lo: number; n: number; volume: number; side: Side; entry: number; stop: number } | null = null;
      for (let j = i - 1; j >= 0; j--) {
        const b = bars[j]!;
        n++; hi = Math.max(hi, b.high); lo = Math.min(lo, b.low); volume += b.volume; emaGap += Math.abs(e21[start + j]! - e50[start + j]!);
        if (side && !(side === "LONG" ? close > hi : close < lo)) break;
        if ((hi - lo) / s.dailyRange > QUIET.maxWidth) break;
        const away = lo > s.prevClose ? lo / s.prevClose - 1 : hi < s.prevClose ? 1 - hi / s.prevClose : 0; // 0: the base spans it
        if (n < QUIET.minLength || time(b) > QUIET.startBy || away * 100 > QUIET.maxBaseGapPct) continue;
        const dir: Side = side ?? (hi - close <= close - lo ? "LONG" : "SHORT"), long = dir === "LONG";
        const entry = side ? close : long ? hi : lo, stop = long ? lo : hi;
        if (emaGap / n / s.dailyRange > QUIET.maxEmaGap || (Math.abs(entry - stop) / entry) * 100 < QUIET.minRiskPct) continue;
        best = { hi, lo, n, volume: volume / n, side: dir, entry, stop };
      }
      return best;
    };
    const make = (kind: OrbSetup["kind"], i: number, base: NonNullable<ReturnType<typeof baseBefore>>, isFirst: boolean): OrbSetup => {
      const b = bars[Math.min(i, bars.length - 1)]!, long = base.side === "LONG", risk = Math.abs(base.entry - base.stop), rel = base.volume ? b.volume / base.volume : 0;
      const info: Record<(typeof BASE_CHECKS)[number], [boolean, string]> = {
        first: [isFirst, isFirst ? "The other side has not broken today" : `A base broke ${long ? "down" : "up"} earlier today`],
        volume: [kind === "BREAKOUT" && rel >= QUIET.checkVolume, kind === "BREAKOUT" ? `Breakout candle ${round(rel, 1)}× the base's average` : `Look for ${QUIET.checkVolume}× the base's average at the breakout`],
        length: [base.n >= QUIET.checkLength, `${base.n} quiet minutes, ${Math.round(((base.hi - base.lo) / s.dailyRange) * 100)}% of a normal day's range`],
      };
      const checks: Check[] = BASE_CHECKS.map(key => ({ key, ok: info[key][0], note: info[key][1] }));
      return {
        id: `${s.symbol}|${session}|BASE|${base.side}|${kind}`, symbol: s.symbol, name: s.name, sector: s.sector, session, range: "BASE", side: base.side, kind,
        prevClose: round(s.prevClose), high: round(base.hi), low: round(base.lo), from: time(bars[i - base.n]!), to: time(bars[i - 1]!), time: time(b), price: round(bars.at(-1)!.close),
        entry: round(base.entry), stop: round(base.stop), risk: round(risk), riskPct: round((risk / base.entry) * 100), distancePct: round(Math.abs(base.entry / b.close - 1) * 100),
        turnoverCr: Math.round(s.turnoverCr), checks, passed: checks.filter(x => x.ok).length,
        results: kind === "BREAKOUT" ? resultsOf(bars, i, long ? 1 : -1, base.entry, base.stop, QUIET.squareOff) : [],
      };
    };

    const broken = new Set<Side>();
    for (let i = QUIET.minLength; i < bars.length && time(bars[i]!) < QUIET.lastEntry; i++) for (const side of ["LONG", "SHORT"] as const) {
      const base = broken.has(side) ? null : baseBefore(i, side, bars[i]!.close);
      if (base) { breakouts.push(make("BREAKOUT", i, base, broken.size === 0)); broken.add(side); }
    }
    const last = bars.at(-1)!, live = time(last) < "11:59" ? baseBefore(bars.length, null, last.close) : null;
    if (live && !broken.has(live.side)) waiting.push(make("WAITING", bars.length, live, broken.size === 0));
  }
  return {
    session, asOf, watched: stocks.length, loaded,
    waiting: waiting.sort((a, b) => a.distancePct - b.distancePct).slice(0, RULES.maxWaiting),
    breakouts: breakouts.sort((a, b) => b.time.localeCompare(a.time) || b.passed - a.passed || b.turnoverCr - a.turnoverCr),
  };
}

/** Yesterday's last 30 and one session's finished 1-min bars, with EMAs that run on from the day before as on a 1-min chart. */
export function quietChart(candles: Candle[], session: string, now: string): QuietBar[] {
  const c = finishedBars(candles, now, 1), closes = c.map(b => b.close), e21 = ema(closes, 21), e50 = ema(closes, 50), start = c.findIndex(b => b.date.startsWith(session));
  if (start < 0) return [];
  const from = Math.max(0, start - QUIET.chartYesterday);
  return c.slice(from).filter(b => b.date.slice(0, 10) <= session).map((b, i) => ({ ...b, ema21: round(e21[from + i]!), ema50: round(e50[from + i]!) }));
}
