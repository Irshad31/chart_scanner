// Opening range breakout on 5-min bars. The range is the high and low of the
// first 5, 15 or 30 minutes; the first 5-min close beyond it, per side, is a
// breakout. Stop: the other side of the range. Same-day only.
//
// The six checks are information, not a proven edge: see "Opening range" in the
// README for how they did on sessions that were not used to choose them.
import type { Candle, RawStock } from "../base-scanner/types.ts";
import {
  CHECKS, RANGES, TARGETS,
  type Check, type NearClose, type OrbBar, type OrbScan, type OrbSetup, type Outcome, type RangeMinutes, type Result, type Side, type StatGroup, type StatRow,
} from "./types.ts";

export const RULES = {
  lastEntry: "14:00", // breakout candles must start before this
  squareOff: "15:10", // exit at the close of this candle (3:15)
  costPct: 0.1, // brokerage, taxes and slippage for the round trip, % of price
  minRiskPct: 0.2, // a stop closer than this is mostly noise and costs
  minTurnoverCr: 10,
  priorSessions: 10, minPriorSessions: 5, // for the average daily range and turnover
  maxGapPct: 0.3, earlyBefore: "10:30", minWidth: 0.25, // checks
  maxWaiting: 150, // closest to their trigger, per range
};
const BAR = 5;

const round = (n: number, d = 2) => Number(n.toFixed(d));
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
const pct = (a: number, b: number) => (b ? (a / b - 1) * 100 : 0);
const signed = (n: number) => `${n > 0 ? "+" : ""}${round(n)}%`;
const day = (b: Candle) => b.date.slice(0, 10), time = (b: Candle) => b.date.slice(11, 16);
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const high = (b: Candle[]) => b.reduce((a, x) => Math.max(a, x.high), -Infinity), low = (b: Candle[]) => b.reduce((a, x) => Math.min(a, x.low), Infinity);

/** Bars that have closed by `now` ("YYYY-MM-DD HH:MM" IST). Yahoo's live bar is dropped: its close still moves. */
export function finishedBars(c: Candle[], now: string, bar = BAR): Candle[] {
  const today = now.slice(0, 10), m = minutes(now.slice(11, 16));
  return c.filter(b => {
    if (Number(b.date.slice(14, 16)) % bar) return false;
    const d = day(b);
    return d < today || (d === today && minutes(time(b)) + bar <= m);
  });
}

export function bySession(c: Candle[]) {
  const m = new Map<string, Candle[]>();
  for (const b of c) { const d = day(b), list = m.get(d); if (list) list.push(b); else m.set(d, [b]); }
  return m;
}
export function withVwap(c: Candle[]): OrbBar[] {
  let pv = 0, v = 0, tp = 0;
  return c.map((b, i) => { const t = (b.high + b.low + b.close) / 3; pv += t * b.volume; v += b.volume; tp += t; return { ...b, vwap: round(v > 0 ? pv / v : tp / (i + 1)) }; });
}

// One result per target. A candle touching both stop and target counts as a stop.
export function resultsOf(bars: Candle[], i: number, sign: 1 | -1, entry: number, stop: number, squareOff = RULES.squareOff): Result[] {
  const risk = Math.abs(entry - stop), cost = ((RULES.costPct / 100) * entry) / risk;
  const make = (outcome: Outcome, exit: number, b: Candle): Result => ({ outcome, exit: round(exit), exitTime: time(b), r: round((sign * (exit - entry)) / risk - cost, 3) });
  return TARGETS.map(target => {
    const goal = entry + sign * target * risk;
    for (let j = i + 1; j < bars.length; j++) {
      const b = bars[j]!, worst = sign > 0 ? b.low : b.high, best = sign > 0 ? b.high : b.low;
      if (sign * (worst - stop) <= 0) return make("STOP", sign * (b.open - stop) < 0 ? b.open : stop, b); // a jump past the stop fills at the open
      if (sign * (best - goal) >= 0) return make("TARGET", goal, b);
      if (time(b) >= squareOff) return make("CLOSED", b.close, b);
    }
    const last = bars.at(-1)!;
    return make("OPEN", last.close, last);
  });
}

/** Normal day's range and turnover from the sessions before `sessions[k]`; null with too little history or turnover. */
function normalDay(days: Map<string, Candle[]>, sessions: string[], k: number) {
  const yesterday = days.get(sessions[k - 1] ?? "");
  const prior = sessions.slice(Math.max(0, k - RULES.priorSessions), k).map(x => days.get(x)).filter(x => x != null);
  if (!yesterday || prior.length < RULES.minPriorSessions) return null;
  const turnoverCr = mean(prior.map(p => p.reduce((a, b) => a + b.close * b.volume, 0))) / 1e7;
  const dailyRange = mean(prior.map((p, i) => { const pc = prior[i - 1]?.at(-1)!.close ?? p[0]!.open; return Math.max(high(p), pc) - Math.min(low(p), pc); }));
  return turnoverCr < RULES.minTurnoverCr || !dailyRange ? null : { prevClose: yesterday.at(-1)!.close, turnoverCr, dailyRange };
}

/** Stocks that opened within `maxGapPct` of the previous close in one session, from 5-min bars. */
export function openedNearClose(stocks: RawStock[], session: string, sessions: string[], now: string, maxGapPct: number): NearClose[] {
  const k = sessions.indexOf(session);
  return stocks.flatMap(({ symbol, name, sector, candles }) => {
    const days = bySession(finishedBars(candles, now)), first = days.get(session)?.[0], normal = normalDay(days, sessions, k);
    if (!first || time(first) !== "09:15" || !normal) return [];
    const gapPct = pct(first.open, normal.prevClose);
    return Math.abs(gapPct) <= maxGapPct ? [{ symbol, name, sector, gapPct: round(gapPct), ...normal }] : [];
  });
}

export type OrbInput = { stocks: RawStock[]; nifty: Candle[]; now: string; sessionOffset?: number; requested?: number };

export function scanOrb({ stocks, nifty, now, sessionOffset = 0, requested }: OrbInput): OrbScan {
  const N = bySession(finishedBars(nifty, now));
  const prepared = stocks.map(s => ({ ...s, days: bySession(finishedBars(s.candles, now)) })).filter(s => s.days.size > 0);
  const sessions = [...new Set(N.size ? N.keys() : prepared.flatMap(s => [...s.days.keys()]))].sort();
  const session = sessions[Math.max(0, sessions.length - 1 - sessionOffset)] ?? "";

  // Average change of each sector at every bar, for the sector check.
  const sectors = new Map<string, Map<string, { sum: number; n: number }>>();
  for (const s of prepared) sessions.forEach((d, k) => {
    const prev = k ? s.days.get(sessions[k - 1]!) : undefined, bars = s.days.get(d);
    if (!prev || !bars) return;
    const pc = prev.at(-1)!.close;
    let at = sectors.get(s.sector); if (!at) sectors.set(s.sector, (at = new Map()));
    for (const b of bars) { const e = at.get(b.date), ch = pct(b.close, pc); if (e) { e.sum += ch; e.n++; } else at.set(b.date, { sum: ch, n: 1 }); }
  });

  const waiting: OrbSetup[] = [], all: OrbSetup[] = [];
  for (const s of prepared) for (let k = 1; k < sessions.length; k++) {
    const d = sessions[k]!, bars = s.days.get(d), normal = bars && normalDay(s.days, sessions, k);
    if (!bars || !normal) continue;
    const { prevClose: pc, turnoverCr, dailyRange } = normal, gap = pct(bars[0]!.open, pc);

    for (const range of RANGES) {
      const n = range / BAR, or = bars.slice(0, n);
      if (or.length < n || or.some((b, i) => minutes(time(b)) !== 9 * 60 + 15 + i * BAR)) continue;
      const hi = high(or), lo = low(or);
      if (!(hi > lo)) continue;
      const width = (hi - lo) / dailyRange, move = or.at(-1)!.close - or[0]!.open;

      const make = (side: Side, kind: OrbSetup["kind"], i: number, isFirst: boolean): OrbSetup | null => {
        const b = bars[i]!, sign = side === "LONG" ? 1 : -1, long = sign > 0;
        const entry = kind === "BREAKOUT" ? b.close : long ? hi : lo, stop = long ? lo : hi, risk = Math.abs(entry - stop), riskPct = (risk / entry) * 100;
        if (riskPct < RULES.minRiskPct) return null;
        const sec = sectors.get(s.sector)?.get(b.date), peers = sec && sec.n >= 3 ? (sec.sum - pct(b.close, pc)) / (sec.n - 1) : null;
        const info: Record<(typeof CHECKS)[number], [boolean, string]> = {
          first: [isFirst, isFirst ? "The other side has not broken today" : `The ${long ? "low" : "high"} broke earlier today`],
          gap: [sign * gap <= RULES.maxGapPct, `Opened ${signed(gap)} from the previous close`],
          early: [time(b) < RULES.earlyBefore, kind === "BREAKOUT" ? `Broke out at ${time(b)}` : `Last candle ${time(b)}`],
          width: [width >= RULES.minWidth, `Range is ${Math.round(width * 100)}% of a normal day's range`],
          open: [sign * move > 0, `First ${range} min closed ${move > 0 ? "up" : move < 0 ? "down" : "flat"}`],
          sector: [peers != null && sign * peers > 0, peers == null ? "Too few stocks from this sector in the list" : `${s.sector} peers ${signed(peers)} on average`],
        };
        const checks: Check[] = CHECKS.map(key => ({ key, ok: info[key][0], note: info[key][1] }));
        return {
          id: `${s.symbol}|${d}|${range}|${side}|${kind}`, symbol: s.symbol, name: s.name, sector: s.sector, session: d, range, side, kind,
          prevClose: round(pc), high: round(hi), low: round(lo), from: time(or[0]!), to: time(or.at(-1)!), time: time(b), price: round(bars.at(-1)!.close),
          entry: round(entry), stop: round(stop), risk: round(risk), riskPct: round(riskPct), distancePct: round(Math.abs(pct(entry, b.close))),
          turnoverCr: Math.round(turnoverCr), checks, passed: checks.filter(c => c.ok).length,
          results: kind === "BREAKOUT" ? resultsOf(bars, i, sign, entry, stop) : [],
        };
      };

      const broken = new Set<Side>();
      for (let i = n; i < bars.length && time(bars[i]!) < RULES.lastEntry; i++) {
        const c = bars[i]!.close, side: Side | null = c > hi ? "LONG" : c < lo ? "SHORT" : null;
        if (!side || broken.has(side)) continue;
        const setup = make(side, "BREAKOUT", i, broken.size === 0);
        broken.add(side);
        if (setup) all.push(setup);
      }
      // Still inside its range and there is time left for an entry: waiting, on the nearer side.
      const last = bars.at(-1)!;
      if (d === session && !broken.size && minutes(time(last)) + BAR < minutes(RULES.lastEntry)) {
        const w = make(hi - last.close <= last.close - lo ? "LONG" : "SHORT", "WAITING", bars.length - 1, true);
        if (w) waiting.push(w);
      }
    }
  }

  // Stats: every breakout that is over, on sessions that have reached the square-off.
  const done = all.filter(x => x.results.every(r => r.outcome !== "OPEN"));
  const ended = new Set([...sessions].filter(d => d < now.slice(0, 10) || now.slice(11, 16) >= "15:15"));
  const row = (g: OrbSetup[], t: number): StatRow => { const r = g.map(x => x.results[t]!.r), wins = r.filter(v => v > 0).length; return { signals: r.length, wins, winRate: r.length ? round((wins / r.length) * 100, 1) : 0, avgR: round(mean(r)) }; };
  const groups: Record<StatGroup["group"], (x: OrbSetup) => boolean> = {
    ALL: () => true, LONG: x => x.side === "LONG", SHORT: x => x.side === "SHORT",
    LOW: x => x.passed <= 3, MID: x => x.passed === 4 || x.passed === 5, FULL: x => x.passed === CHECKS.length,
  };
  const counted = done.filter(x => ended.has(x.session));
  const stats = RANGES.flatMap(range => (Object.keys(groups) as Array<StatGroup["group"]>).map((group): StatGroup => {
    const g = counted.filter(x => x.range === range && groups[group](x));
    return { range, group, results: TARGETS.map((_, t) => row(g, t)) };
  }));

  const closest = (range: RangeMinutes) => waiting.filter(x => x.range === range).sort((a, b) => a.distancePct - b.distancePct);
  const nb = withVwap(N.get(session) ?? []).at(-1), np = N.get(sessions[sessions.indexOf(session) - 1] ?? "")?.at(-1);
  const asOf = N.get(session)?.at(-1)?.date ?? prepared.map(s => s.days.get(session)?.at(-1)?.date ?? "").sort().at(-1) ?? "";
  return {
    session, sessions, asOf,
    nifty: nb && np ? { changePct: round(pct(nb.close, np.close)), aboveVwap: nb.close > nb.vwap } : null,
    waiting: RANGES.flatMap(r => closest(r).slice(0, RULES.maxWaiting)),
    waitingTotal: { 5: closest(5).length, 15: closest(15).length, 30: closest(30).length },
    breakouts: all.filter(x => x.session === session).sort((a, b) => b.time.localeCompare(a.time) || b.passed - a.passed || b.turnoverCr - a.turnoverCr),
    stats, statsSessions: new Set(counted.map(x => x.session)).size,
    requested: requested ?? stocks.length, loaded: prepared.length,
  };
}
