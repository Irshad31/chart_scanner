// Intraday base-breakout playbook (NSE, 5-min), as written up in "Intraday Base-Breakout
// Playbook". Three parts:
//   Pass 1  evening watchlist from daily bars (6 checks, keep 4+, liquidity must pass);
//   Pass 2  live trigger on 5-min bars: an 18+ bar base under 2% wide, then a close above it
//           on 5× the last 20 bars' volume, above VWAP, green, closing in its upper half;
//   Exits   25% at 2R, 50% on the first exhaustion signal, 25% on a trailing stop, out at 15:15.
// Entry is style A (the trigger candle's close). Not modelled: style B (first-flag entries),
// the upper-circuit rule (Yahoo has no circuit bands) and BTST carries (flagged only).
import type { RawStock } from "@/lib/base-scanner/types";
import { WATCH_CHECKS, type Candle, type ExitEvent, type IntradayBar, type IntradayChart, type IntradayResult, type SetupType, type Signal, type StatRow, type WatchCheck, type WatchItem } from "./types.ts";

export const RULES = {
  watch: { minScore: 4, nr: 7, tightPct: 3, dryUp: 0.7, strongClose: 0.7, nearHighPct: 5, highDays: 20, avgDays: 20, minTurnoverCr: 5 },
  trigger: { minBaseBars: 18, maxBaseBars: 300, maxBaseWidthPct: 2, volMult: 5, volBars: 20, rvolTag: 2, farAbovePct: 5 },
  exits: { slice1R: 2, slice1: 0.25, slice2: 0.5, fastExtPct: 12, fastExtBars: 12, climaxVwapPct: 8, stallBars: 12, trailAtr: 2.5, atrBars: 14 },
  filters: { extendedDayPct: 10, gapUpPct: 3, lateChase: "10:30", weakNiftyPct: -0.3 },
  firstEntry: "09:20", lastEntry: "15:00", squareOff: "15:15", gapFirstHour: "10:45",
};

const time = (b: Candle) => b.date.slice(11, 16), day = (b: Candle) => b.date.slice(0, 10);
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
const round = (n: number, d = 2) => Number(n.toFixed(d));
function ema(values: number[], period: number) { const k = 2 / (period + 1); let cur = values[0] ?? 0; return values.map((v, i) => (cur = i === 0 ? v : v * k + cur * (1 - k))); }
/** Round-number step by price: 15, 30, 120, 200, 230… */
const roundStep = (px: number) => (px < 20 ? 1 : px < 100 ? 5 : px < 1000 ? 10 : px < 5000 ? 50 : 100);
const roundAbove = (px: number) => { const s = roundStep(px); return Math.ceil(px / s + 1e-9) * s; };

// ─── Pass 1: evening watchlist (daily bars) ─────────────────────────────────
type DailyPrep = { c: Candle[]; e20: number[]; e50: number[]; idxOf: Map<string, number> };
function prepDaily(c: Candle[]): DailyPrep {
  const closes = c.map(b => b.close);
  return { c, e20: ema(closes, 20), e50: ema(closes, 50), idxOf: new Map(c.map((b, i) => [day(b), i])) };
}
/** The six checks on daily bar `i` (null without enough history). */
function watchAt(d: DailyPrep, i: number, stock: { symbol: string; name: string; sector: string }, forSession: string | null): WatchItem | null {
  const R = RULES.watch, { c } = d, b = c[i];
  if (!b || i < R.avgDays + 1 || i < R.nr) return null;
  const range = b.high - b.low, ranges = c.slice(i - R.nr + 1, i + 1).map(x => x.high - x.low);
  const prevVol = mean(c.slice(i - R.avgDays, i).map(x => x.volume)), high20 = Math.max(...c.slice(i - R.highDays + 1, i + 1).map(x => x.high));
  const turnoverCr = mean(c.slice(i - R.avgDays + 1, i + 1).map(x => x.close * x.volume)) / 1e7;
  const closePos = range > 0 ? (b.close - b.low) / range : 1;
  const checks: Record<WatchCheck, boolean> = {
    nr7: range <= Math.min(...ranges) + 1e-9,
    tight: (range / b.close) * 100 < R.tightPct,
    dryUp: prevVol > 0 && b.volume < R.dryUp * prevVol,
    strongClose: closePos >= R.strongClose,
    uptrend: b.close > d.e20[i]! && d.e20[i]! > d.e50[i]!,
    nearHigh: b.close >= (1 - R.nearHighPct / 100) * high20,
  };
  return {
    symbol: stock.symbol, name: stock.name, sector: stock.sector, day: day(b), forSession,
    score: WATCH_CHECKS.filter(k => checks[k]).length, checks,
    rangePct: round((range / b.close) * 100), volVsAvg: round(prevVol ? b.volume / prevVol : 0), closePos: round(closePos), turnoverCr: round(turnoverCr, 1),
    high: b.high, close: b.close, round: roundAbove(b.high),
  };
}
/** The evening checks on the daily bar dated `date` (for tests and tools). */
export function watchItem(daily: Candle[], date: string, stock: { symbol: string; name: string; sector: string }) {
  const d = prepDaily(daily), i = d.idxOf.get(date);
  return i == null ? null : watchAt(d, i, stock, null);
}
export const onList = (w: WatchItem | null): w is WatchItem => !!w && w.score >= RULES.watch.minScore && w.turnoverCr >= RULES.watch.minTurnoverCr;

// ─── 5-min preparation ──────────────────────────────────────────────────────
type Session = { date: string; start: number; end: number; complete: boolean };
type Prep = { c: Candle[]; sessions: Session[]; sessionOf: number[]; vwap: (number | null)[]; ema9: number[]; ema21: number[]; atr: number[]; cum: number[]; slot: number[] };
function prep(c: Candle[]): Prep {
  const sessions: Session[] = [], sessionOf: number[] = [];
  c.forEach((b, i) => { const last = sessions.at(-1); if (!last || last.date !== day(b)) sessions.push({ date: day(b), start: i, end: i, complete: false }); else last.end = i; sessionOf.push(sessions.length - 1); });
  for (const s of sessions) s.complete = time(c[s.end]!) >= "15:25";
  const vwap: (number | null)[] = [], cum: number[] = [], slot: number[] = [];
  for (const s of sessions) { let pv = 0, v = 0; for (let i = s.start; i <= s.end; i++) { const b = c[i]!, tp = (b.high + b.low + b.close) / 3; pv += tp * b.volume; v += b.volume; vwap[i] = v > 0 ? pv / v : null; cum[i] = v; } }
  c.forEach((b, i) => { slot[i] = (+b.date.slice(11, 13) * 60 + +b.date.slice(14, 16) - 555) / 5; });
  const closes = c.map(b => b.close);
  const tr = c.map((b, i) => { const pc = c[i - 1]?.close ?? b.open; return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc)); });
  const atr = tr.map((_, i) => mean(tr.slice(Math.max(0, i - RULES.exits.atrBars + 1), i + 1)));
  return { c, sessions, sessionOf, vwap, ema9: ema(closes, 9), ema21: ema(closes, 21), atr, cum, slot };
}
/** Today's volume so far vs the average of up to 10 earlier sessions at the same time of day. */
function dayRvol(p: Prep, i: number) {
  const k = p.sessionOf[i]!, at = p.slot[i]!, prev: number[] = [];
  for (let j = k - 1; j >= 0 && prev.length < 10; j--) {
    const s = p.sessions[j]!;
    let v = 0; for (let m = s.start; m <= s.end && p.slot[m]! <= at; m++) v = p.cum[m]!;
    prev.push(v);
  }
  const norm = mean(prev);
  return prev.length >= 3 && norm > 0 ? p.cum[i]! / norm : null;
}
/** A climax bar: the session's biggest volume so far while 8%+ above VWAP. */
function isClimax(p: Prep, m: number, sessionMaxBefore: number) {
  const b = p.c[m]!, v = p.vwap[m];
  return b.volume >= sessionMaxBefore && b.volume > 0 && v != null && b.close >= v * (1 + RULES.exits.climaxVwapPct / 100);
}

// ─── Exit manager ───────────────────────────────────────────────────────────
type Managed = Pick<Signal, "events" | "resultR" | "resultPct" | "maxR" | "holdR" | "fixed2R" | "exhaustion" | "btst">;
export function manage(p: Prep, k: number, entry: number, stop0: number, baseHigh: number, opts: { gapUp: boolean }): Managed {
  const X = RULES.exits, { c } = p, s = p.sessions[p.sessionOf[k]!]!, R = entry - stop0, entryTime = time(c[k]!);
  const events: ExitEvent[] = [];
  let pos = 1, pnl = 0, stop = stop0, reached1R = false, s1 = false, s2 = false, exhausted: string | null = null, exhaustAt = -1;
  let HH = entry, hhAt = k, hhVol = c[k]!.volume, pendingPush = -1, sessionMax = 0;
  for (let m = s.start; m <= k; m++) sessionMax = Math.max(sessionMax, c[m]!.volume);
  const ev = (m: number, kind: ExitEvent["kind"], share: number, price: number, note: string) => events.push({ time: time(c[m]!), date: c[m]!.date, kind, share: round(share, 2), price: round(price), note });
  const sell = (m: number, share: number, price: number, kind: ExitEvent["kind"], note: string) => {
    const q = Math.min(share, pos); if (q <= 1e-9) return;
    pos -= q; pnl += q * (price - entry); ev(m, kind, q, price, note);
  };
  let last = k;
  for (let m = k + 1; m <= s.end && pos > 1e-9; m++) {
    const b = c[m]!, t = time(b);
    last = m;
    // Stops first (gap through the stop fills at the open).
    if (b.open <= stop) { sell(m, pos, b.open, "STOP", reached1R ? "Stop (breakeven or trail) gapped" : "Initial stop gapped"); break; }
    if (b.low <= stop) { sell(m, pos, stop, "STOP", s1 ? "Trailing stop" : reached1R ? "Breakeven stop" : "Initial stop"); break; }
    // Intrabar targets.
    if (!reached1R && b.high >= entry + R) { reached1R = true; stop = Math.max(stop, entry); ev(m, "BREAKEVEN", 0, entry, "Reached 1R: stop to entry"); }
    if (!s1 && b.high >= entry + X.slice1R * R) { s1 = true; sell(m, X.slice1, entry + X.slice1R * R, "SLICE1", "25% at 2R"); }
    if (!s2 && m - k <= X.fastExtBars && b.high >= entry * (1 + X.fastExtPct / 100)) { s2 = true; exhausted ??= "Fast extension"; exhaustAt = m; sell(m, X.slice2, entry * (1 + X.fastExtPct / 100), "SLICE2", "50% on fast extension (+12% within an hour)"); }
    if (b.high > HH) {
      if (b.high < HH * 1.01 && b.volume > hhVol && m - hhAt >= 2) pendingPush = m;
      HH = b.high; hhAt = m; hhVol = b.volume;
    }
    if (pos <= 1e-9) break;
    // Close-based rules.
    if (!reached1R && b.close < baseHigh) { sell(m, pos, b.close, "BASE", "Closed back inside the base"); break; }
    const wick = (x: Candle) => x.high - x.low > 0 && x.high - Math.max(x.open, x.close) > 0.5 * (x.high - x.low);
    let sig: string | null = null;
    if (isClimax(p, m, sessionMax)) sig = "Climax bar";
    else if (m - 1 > k && wick(b) && wick(c[m - 1]!) && b.high >= HH * 0.99) sig = "Wick cluster";
    else if (pendingPush >= 0 && m === pendingPush + 1 && b.close < b.open && b.close < c[m - 1]!.low) sig = "Failed second push";
    else if (m - hhAt >= X.stallBars && m - k >= X.stallBars + 6 && mean(c.slice(m - 11, m + 1).map(x => x.volume)) < 0.6 * mean(c.slice(k + 1, k + 13).map(x => x.volume))) sig = "Stall";
    else if (opts.gapUp && entryTime < RULES.gapFirstHour && t >= RULES.gapFirstHour && !s2) sig = "Gap-up first hour";
    sessionMax = Math.max(sessionMax, b.volume);
    if (sig) {
      if (!exhausted) { exhausted = sig; exhaustAt = m; }
      if (!s2) { s2 = true; sell(m, X.slice2, b.close, "SLICE2", `50% on ${sig.toLowerCase()}`); }
    }
    if (s1) { const ch = HH - X.trailAtr * p.atr[m]!; if (b.close < ch) { sell(m, pos, b.close, "TRAIL", "Chandelier trail (2.5× ATR below the high)"); break; } }
    if (exhausted && m > exhaustAt && (b.close < p.ema9[m]! || b.close < c[m - 1]!.low)) { sell(m, pos, b.close, "RUNNER", "Runner out after exhaustion (close below 9 EMA or prior low)"); break; }
    if (t >= RULES.squareOff || m === s.end) { sell(m, pos, b.close, "CLOSE", "15:15 square-off"); break; }
  }
  if (pos > 1e-9) sell(last, pos, c[last]!.close, "CLOSE", "End of data");
  // The same trade two simpler ways: hold to the close (initial stop only), fixed 2R target.
  let holdR = 0, fixed2R = 0;
  { let done = false; for (let m = k + 1; m <= s.end && !done; m++) { const b = c[m]!; if (b.open <= stop0) { holdR = (b.open - entry) / R; done = true; } else if (b.low <= stop0) { holdR = -1; done = true; } else if (time(b) >= RULES.squareOff || m === s.end) { holdR = (b.close - entry) / R; done = true; } } }
  { let done = false; for (let m = k + 1; m <= s.end && !done; m++) { const b = c[m]!, tgt = entry + 2 * R; if (b.open <= stop0) { fixed2R = (b.open - entry) / R; done = true; } else if (b.low <= stop0) { fixed2R = -1; done = true; } else if (b.open >= tgt) { fixed2R = (b.open - entry) / R; done = true; } else if (b.high >= tgt) { fixed2R = 2; done = true; } else if (time(b) >= RULES.squareOff || m === s.end) { fixed2R = (b.close - entry) / R; done = true; } } }
  // BTST candidate: closed in the top 10% of the day's range on rising volume, no exhaustion.
  const sb = c.slice(s.start, s.end + 1), dHi = Math.max(...sb.map(x => x.high)), dLo = Math.min(...sb.map(x => x.low)), lastBar = c[s.end]!;
  const rising = mean(c.slice(s.end - 5, s.end + 1).map(x => x.volume)) > mean(c.slice(s.end - 11, s.end - 5).map(x => x.volume));
  const btst = !exhausted && s.complete && dHi > dLo && (lastBar.close - dLo) / (dHi - dLo) >= 0.9 && rising && !events.some(e => e.kind === "STOP" || e.kind === "BASE");
  return { events, resultR: round(pnl / R), resultPct: round((pnl / entry) * 100), maxR: round((HH - entry) / R), holdR: round(holdR), fixed2R: round(fixed2R), exhaustion: exhausted, btst };
}

// ─── Pass 2: live trigger (5-min) ───────────────────────────────────────────
type StockIn = RawStock & { daily: Candle[] };
type ScanIn = { stocks: StockIn[]; nifty: Candle[]; sessionOffset?: number; scope?: "watchlist" | "all"; requested?: number };

function signalsFor(stock: StockIn, p: Prep, d: DailyPrep, niftyAt: Map<string, { chg: number; above: boolean }>, scope: "watchlist" | "all", watchFor: (session: string) => WatchItem | null): Signal[] {
  const T = RULES.trigger, F = RULES.filters, { c } = p, out: Signal[] = [];
  let floor = 0;
  for (const s of p.sessions) {
    const k = p.sessionOf[s.start]!;
    if (k === 0) continue;
    const w = watchFor(s.date), watched = onList(w);
    if (scope === "watchlist" && !watched) continue;
    const prevClose = c[s.start - 1]!.close, gapUp = (c[s.start]!.open / prevClose - 1) * 100 >= F.gapUpPct;
    const dIdx = [...d.idxOf.entries()].filter(([dt]) => dt < s.date).at(-1)?.[1];
    const pdh = c.slice(p.sessions[k - 1]!.start, p.sessions[k - 1]!.end + 1).reduce((a, b) => Math.max(a, b.high), -Infinity);
    const turnoverCr = dIdx != null ? mean(d.c.slice(Math.max(0, dIdx - 19), dIdx + 1).map(x => x.close * x.volume)) / 1e7 : 0;
    let sessionMax = 0, climaxSeen = false;
    for (let i = s.start; i <= s.end; i++) {
      const bar = c[i]!, t = time(bar);
      if (i > s.start && isClimax(p, i - 1, sessionMax)) climaxSeen = true;
      if (i > s.start) sessionMax = Math.max(sessionMax, c[i - 1]!.volume);
      if (t < RULES.firstEntry || i < floor) continue;
      // Yahoo gives the 9:15 bar no volume: a breakout in the first candle is judged at 9:20 on both.
      const merged = t === "09:20" && i - 1 >= s.start;
      const e = merged ? i - 2 : i - 1, o = merged ? c[i - 1]! : bar;
      if (e < floor || !c[e] || bar.close <= c[e]!.high) continue;
      let hi = -Infinity, lo = Infinity, n = 0;
      for (let j = e; j >= Math.max(floor, e - T.maxBaseBars + 1); j--) {
        const h = Math.max(hi, c[j]!.high), l = Math.min(lo, c[j]!.low);
        if (((h - l) / l) * 100 >= T.maxBaseWidthPct) break;
        hi = h; lo = l; n++;
      }
      if (n < T.minBaseBars || !(bar.close > hi)) continue;
      const vols: number[] = []; for (let j = (merged ? i - 1 : i) - 1; j >= 0 && vols.length < T.volBars; j--) if (time(c[j]!) !== "09:15") vols.push(c[j]!.volume);
      const vol = (merged ? c[i - 1]!.volume : 0) + bar.volume, avg = mean(vols), volMult = avg > 0 ? vol / avg : 0;
      const candle = { open: o.open, high: Math.max(o.high, bar.high), low: Math.min(o.low, bar.low), close: bar.close };
      const vw = p.vwap[i];
      if (volMult < T.volMult || !(candle.close > candle.open) || candle.close < (candle.high + candle.low) / 2 || vw == null || !(candle.close > vw)) continue;
      // A signal. The next one needs a new base after it.
      floor = i + 1;
      const start = e - n + 1, mid = (hi + lo) / 2, entry = candle.close;
      const stop = Math.max(candle.low, mid, lo), stopKind = stop === candle.low ? "trigger candle low" : "base midpoint";
      const rvol = dayRvol(p, i), dayChangePct = (entry / prevClose - 1) * 100, ni = niftyAt.get(bar.date);
      const rnd = roundAbove(hi);
      const tags = [
        ...(rvol != null && rvol >= T.rvolTag ? [`Day volume ${round(rvol, 1)}× normal`] : []),
        ...(rnd <= entry && rnd <= hi * 1.01 ? [`Round number ${rnd}`] : []),
        ...(Math.abs(hi / pdh - 1) <= 0.005 || (pdh > hi && pdh <= entry) ? ["Prior-day high"] : []),
      ];
      const warnings = [
        ...(turnoverCr < RULES.watch.minTurnoverCr ? [`Illiquid: ₹${round(turnoverCr, 1)} cr a day`] : []),
        ...(dayChangePct > F.extendedDayPct ? [`Already up ${round(dayChangePct, 1)}% on the day`] : []),
        ...(gapUp && t > F.lateChase ? ["Late chase: gap-up day after 10:30"] : []),
        ...(ni && ni.chg <= F.weakNiftyPct && !ni.above ? [`Weak market: Nifty ${round(ni.chg)}%, below VWAP`] : []),
        ...(climaxSeen ? ["After an earlier climax bar today"] : []),
        ...(entry > hi * (1 + T.farAbovePct / 100) ? ["More than 5% above the base: wait for a flag"] : []),
        ...(t > RULES.lastEntry ? ["After 3:00: no entry today"] : []),
      ];
      const traded = t <= RULES.lastEntry;
      const managed: Managed = traded ? manage(p, i, entry, stop, hi, { gapUp }) : { events: [], resultR: 0, resultPct: 0, maxR: 0, holdR: 0, fixed2R: 0, exhaustion: null, btst: false };
      const type: SetupType = t < "10:45" ? "OPENING" : t < "14:00" ? "MIDDAY" : "LATE";
      out.push({
        id: `${stock.symbol}|${bar.date}`, symbol: stock.symbol, name: stock.name, sector: stock.sector,
        session: s.date, time: t, date: bar.date, type, onWatchlist: watched,
        base: { startDate: c[start]!.date, endDate: c[e]!.date, high: round(hi), low: round(lo), bars: n, widthPct: round(((hi - lo) / lo) * 100), fromPrevSession: day(c[start]!) !== s.date },
        candle: { open: round(candle.open), high: round(candle.high), low: round(candle.low), close: round(candle.close) },
        entry: round(entry), stop: round(stop), stopKind, risk: round(entry - stop), riskPct: round(((entry - stop) / entry) * 100),
        volMult: round(volMult, 1), dayRvol: rvol == null ? null : round(rvol, 1), vwapPct: round((entry / vw - 1) * 100), dayChangePct: round(dayChangePct),
        tags, warnings, traded, ...managed,
      });
    }
  }
  return out;
}

export function scanIntraday({ stocks, nifty, sessionOffset = 0, scope = "watchlist", requested }: ScanIn): IntradayResult {
  const niftyP = nifty.length ? prep(nifty) : null;
  const ref = niftyP ?? (stocks[0] ? prep(stocks[0].candles) : null);
  const sessions = ref?.sessions.map(s => s.date) ?? [];
  const session = sessions[Math.max(0, sessions.length - 1 - sessionOffset)] ?? "";
  const refSession = ref?.sessions.find(s => s.date === session);
  // Nifty's change and VWAP side at each bar, for the weak-market filter.
  const niftyAt = new Map<string, { chg: number; above: boolean }>();
  if (niftyP) for (const s of niftyP.sessions) { const k = niftyP.sessionOf[s.start]!; if (!k) continue; const pc = niftyP.c[s.start - 1]!.close; for (let i = s.start; i <= s.end; i++) { const b = niftyP.c[i]!, v = niftyP.vwap[i]; niftyAt.set(b.date, { chg: (b.close / pc - 1) * 100, above: v == null || b.close > v }); } }

  const watchlist: WatchItem[] = [], nextWatch: WatchItem[] = [], signals: Signal[] = [], stockRows: IntradayResult["stocks"] = [];
  const allSignals: Signal[] = [];
  const nextSession = (date: string) => sessions.find(x => x > date) ?? null;
  let loaded = 0;
  for (const stock of stocks) {
    if (!stock.candles.length) continue;
    loaded++;
    const p = prep(stock.candles), d = prepDaily(stock.daily);
    const watchFor = (sess: string) => { const idx = [...d.idxOf.entries()].filter(([dt]) => dt < sess).at(-1)?.[1]; return idx == null ? null : watchAt(d, idx, stock, sess); };
    const w = watchFor(session); if (onList(w)) watchlist.push(w);
    const todayIdx = d.idxOf.get(session);
    if (refSession?.complete && todayIdx != null) { const nw = watchAt(d, todayIdx, stock, nextSession(session)); if (onList(nw)) nextWatch.push(nw); }
    const sig = signalsFor(stock, p, d, niftyAt, scope, watchFor);
    allSignals.push(...sig);
    for (const x of sig) if (x.session === session) signals.push(x);
    const k = p.sessions.findIndex(s => s.date === session);
    if (k > 0) { const s = p.sessions[k]!, last = p.c[s.end]!, pc = p.c[s.start - 1]!.close; stockRows.push({ symbol: stock.symbol, name: stock.name, sector: stock.sector, price: last.close, changePct: round((last.close / pc - 1) * 100) }); }
  }
  // Stats over every finished session loaded, traded signals only.
  const finished = new Set(ref?.sessions.filter(s => s.complete).map(s => s.date) ?? []);
  const done = allSignals.filter(x => x.traded && finished.has(x.session));
  const row = (label: string, g: Signal[]): StatRow => ({
    label, trades: g.length, winRate: g.length ? round((g.filter(x => x.resultR > 0).length / g.length) * 100, 1) : 0,
    layeredR: round(mean(g.map(x => x.resultR))), holdR: round(mean(g.map(x => x.holdR))), fixed2R: round(mean(g.map(x => x.fixed2R))), layeredPct: round(mean(g.map(x => x.resultPct))),
  });
  const stats = [row("All signals", done), row("Opening drive", done.filter(x => x.type === "OPENING")), row("Midday base break", done.filter(x => x.type === "MIDDAY")), row("Late breakout", done.filter(x => x.type === "LATE")), row("No warnings", done.filter(x => !x.warnings.length))];
  const nEnd = niftyP?.sessions.find(s => s.date === session), nb = nEnd ? niftyAt.get(niftyP!.c[nEnd.end]!.date) : undefined;
  return {
    session, sessions, asOf: refSession && ref ? ref.c[refSession.end]!.date : "", sessionComplete: refSession?.complete ?? false, scope,
    nifty: nb ? { changePct: round(nb.chg), aboveVwap: nb.above } : null,
    watchlist: watchlist.sort((a, b) => b.score - a.score || b.turnoverCr - a.turnoverCr),
    nextWatchlist: refSession?.complete ? nextWatch.sort((a, b) => b.score - a.score || b.turnoverCr - a.turnoverCr) : null,
    signals: signals.sort((a, b) => a.date.localeCompare(b.date)),
    stats, statsSessions: finished.size, stocks: stockRows,
    loaded, requested: requested ?? stocks.length, generatedAt: new Date().toISOString(),
  };
}

/** One stock's 5-min chart: the chosen session and the two before it, with VWAP, EMA 9 and 21. */
export function intradayChart(symbol: string, candles: Candle[], session: string): IntradayChart {
  const p = prep(candles), k0 = p.sessions.findIndex(s => s.date === session), k = k0 >= 0 ? k0 : p.sessions.length - 1;
  const from = p.sessions[Math.max(0, k - 2)]?.start ?? 0, to = p.sessions[k]?.end ?? -1;
  const bars: IntradayBar[] = [];
  for (let i = from; i <= to; i++) bars.push({ ...p.c[i]!, session: day(p.c[i]!), vwap: p.vwap[i] == null ? null : round(p.vwap[i]!), ema9: round(p.ema9[i]!), ema21: round(p.ema21[i]!) });
  const prev = p.sessions[k - 1];
  return { symbol, session: p.sessions[k]?.date ?? session, bars, prevHigh: prev ? p.c.slice(prev.start, prev.end + 1).reduce((a, b) => Math.max(a, b.high), -Infinity) : null };
}
