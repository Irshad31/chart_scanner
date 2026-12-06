// Breakout Base Scanner: a TypeScript port of the reference implementation in "Breakout Base
// Scanner Spec" v1.0 (Appendix A, base-breakout.js). Pure function: no network, database or
// clock access. Rules B1–B9, T1–T3, the state machine and the score are kept exactly as the
// spec writes them; every threshold comes from config. Bucketing is the shared helper used by
// the VCP scanner.
// Input bars: [ts, open, high, low, close, volume], ts = bar OPEN time in UTC epoch seconds,
// ascending. The spec feeds 1-minute bars; any finer bars that bucket cleanly (e.g. 5-minute
// bars for the 5m and 30m presets) give the same buckets.
import { bucketBars, type Bar, type Bucket } from "../bars/buckets.ts";

export type { Bar };

export const COMMON = {
  sessionStartSec: 9 * 3600 + 15 * 60,   // 09:15 IST
  sessionEndSec: 15 * 3600 + 30 * 60,    // 15:30 IST
  tzOffsetSec: 19800,                    // IST = UTC+05:30
  atrPeriod: 14,
  emaFast: 9, emaSlow: 21, emaTrend: 50,
  touchSepBars: 3,
  rvolMinSessions: 5,
  circuitBandsPct: [2, 5, 10, 20],
  graceBars: 3,                          // bars a WATCH/ARMED base may fail re-detection before it is dropped
  evalStart: null as number | null,      // UTC sec; first bar at which the scan is evaluated (default: as early as data allows)
  upperCircuit: null as number | null,   // optional: upper band price for the target day (exact uc_locked detection)
  benchmark: null as Bar[] | null,       // optional: bars of the RS benchmark (e.g. NIFTY SMALLCAP 100)
  weights: { tightness: 15, contraction: 10, dryUp: 15, touches: 10, triggerVol: 15, clv: 10,
             notExtended: 10, rs: 10, setupFlags: 5, wickPenalty: 10 },
};

export const PRESETS = {
  swing_30m: {
    tf: 30, sameSession: false,
    baseMinBars: 39, baseMaxBars: 91,           // 3-7 sessions (13 bars per session)
    maxRangePct: 4.0, wickOutlierPct: 1.0, contractionMax: 0.7,
    atrPctileMax: 20, atrLookbackBars: 260,
    volDryUpMax: 0.5, rvolSessions: 20,
    emaGapMaxPct: 0.5, emaSlopeMaxPct: 0.3, emaSlopeBars: 10,
    touchTolPct: 0.5, minTouches: 2,
    shakeoutMaxPct: 2.0, shakeoutRecentBars: 26,
    armedDistPct: 1.0, breakoutBufferPct: 0.1, triggerRvolMin: 5.0, clvMin: 0.7,
    confirmBars: 2, failRetracePct: 50, failWindowBars: 13,
    extMaxPct: 20, extLookbackBars: 130,
    trendLookbackBars: 195, downFromHighPct: 5, advLookbackBars: 130, advMinPct: 8,
  },
  intraday_5m: {
    tf: 5, sameSession: true,
    baseMinBars: 24, baseMaxBars: 48,           // 2-4 hours
    maxRangePct: 1.5, wickOutlierPct: 0.4, contractionMax: 0.7,
    atrPctileMax: 20, atrLookbackBars: 375,
    volDryUpMax: 0.5, rvolSessions: 20,
    emaGapMaxPct: 0.25, emaSlopeMaxPct: 0.15, emaSlopeBars: 10,
    touchTolPct: 0.2, minTouches: 2,
    shakeoutMaxPct: 0.6, shakeoutRecentBars: 12,
    armedDistPct: 0.4, breakoutBufferPct: 0.05, triggerRvolMin: 5.0, clvMin: 0.7,
    confirmBars: 3, failRetracePct: 50, failWindowBars: 24,
    extMaxPct: 8, extLookbackBars: 75,
    trendLookbackBars: 75, downFromHighPct: 2, advLookbackBars: 75, advMinPct: 3,
  },
};
export type PresetName = keyof typeof PRESETS;
export type Preset = (typeof PRESETS)[PresetName];
type Weights = typeof COMMON.weights;
type Cfg = typeof COMMON & Preset;
export type BaseConfig = Partial<Omit<Cfg, "weights">> & { preset?: PresetName; weights?: Partial<Weights> };

export type State = "WATCH" | "ARMED" | "TRIGGERED" | "CONFIRMED" | "UNCONFIRMED" | "FAILED" | "INVALID";
export type SetupEvent = { state: State; time: string; iso: string; reason?: string };
export type BaseInfo = { start: string; end: string; startIso: string; endIso: string; bars: number; high: number | null; low: number | null; rangePct: number | null; contraction: number | null; meanRvol: number | null; touches: number; emaGapPct: number | null; atrPctile: number | null };
export type Flags = { shakeout: boolean; earlyLift: boolean; extended: boolean; gap: boolean; ucLocked: boolean };
export type Trigger = { time: string; iso: string; kind: "range" | "gap" | "uc_locked"; close: number | null; rvol: number | null; clv: number | null; upperWickPct: number | null; extensionPct: number | null };
export type ScoreParts = { tightness: number | null; contraction: number | null; dryUp: number | null; touches: number | null; triggerVol: number | null; clv: number | null; notExtended: number | null; setupFlags: number | null; rs?: number | null; wickPenalty: number | null };
export type Setup = {
  setupType: "A" | "B" | "U" | null; state: State | null; terminal: boolean; events: SetupEvent[];
  base: BaseInfo; flags: Flags | null; trigger: Trigger | null; rsVsBenchmarkPts: number | null;
  score: number | null; scoreParts: ScoreParts | null;
  review: { peakAfterTriggerPct: number | null; lastCloseVsBaseHighPct: number | null } | null;
};
export type ScanResult = { tf: number; preset: PresetName; bars: number; setups: Setup[]; open: Setup | null; warnings: string[] };

type B = Bucket;
type Found = { s: number; e: number; bars: number; high: number; low: number; rangePct: number; contraction: number; meanRvol: number; touches: number; emaGapPct: number; atrPctile: number };

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const r2 = (x: number | null | undefined) => (x == null || !isFinite(x) ? null : Math.round(x * 100) / 100);

// ---------- aggregation: tf-minute buckets aligned to 09:15, regular session only, never spanning two days ----------
export function aggregate(bars1m: Bar[], tf: number, cfg: { tzOffsetSec: number; sessionStartSec: number; sessionEndSec: number }): Bucket[] {
  return bucketBars(bars1m, tf, cfg);
}

export function emaSeries(Bs: B[], n: number) {
  const k = 2 / (n + 1), e: number[] = [];
  Bs.forEach((b, i) => e.push(i ? b.c * k + e[i - 1]! * (1 - k) : b.c));
  return e;
}

export function atrSeries(Bs: B[], n: number) {
  const a: number[] = [];
  for (let i = 0; i < Bs.length; i++) {
    const b = Bs[i]!, pc = i ? Bs[i - 1]!.c : b.c;
    const tr = Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
    if (i === 0) a.push(tr);
    else if (i < n) a.push((a[i - 1]! * i + tr) / (i + 1));
    else a.push((a[i - 1]! * (n - 1) + tr) / n);
  }
  return a;
}

function atrPctileSeries(atr: number[], look: number) {
  return atr.map((x, i) => {
    const s = Math.max(0, i - look + 1), n = i - s + 1;
    if (n < Math.ceil(look / 2)) return null;
    let c = 0; for (let j = s; j <= i; j++) if (atr[j]! <= x) c++;
    return (c / n) * 100;
  });
}

// RVOL: bar volume / mean volume of the same time slot over the previous N sessions (prior bars only)
export function rvolSeries(Bs: Array<Pick<B, "slot" | "v">>, nSess: number, minSess: number) {
  const hist = new Map<number, number[]>(), out: Array<number | null> = [];
  for (const b of Bs) {
    const h = hist.get(b.slot) || [];
    const prev = h.slice(-nSess);
    const mean = prev.length ? prev.reduce((s, v) => s + v, 0) / prev.length : 0;
    out.push(prev.length >= minSess && mean > 0 ? b.v / mean : null);
    h.push(b.v); hist.set(b.slot, h);
  }
  return out;
}

export function scanBases(bars1m: Bar[], userCfg?: BaseConfig): ScanResult {
  const uc = userCfg || {};
  const presetName: PresetName = uc.preset || "swing_30m";
  if (!PRESETS[presetName]) throw new Error("Unknown preset: " + presetName);
  const cfg = Object.assign({}, COMMON, PRESETS[presetName], uc) as Cfg;
  cfg.weights = Object.assign({}, COMMON.weights, uc.weights || {});
  const warnings: string[] = [];
  const OFF = cfg.tzOffsetSec;
  const fmt = (t: number) => { const d = new Date((t + OFF) * 1000).toISOString(); return d.slice(5, 10).replace("-", "/") + " " + d.slice(11, 16); };
  const iso = (t: number) => new Date(t * 1000).toISOString();

  const Bs = aggregate(bars1m, cfg.tf, cfg);
  const n = Bs.length;
  const result: ScanResult = { tf: cfg.tf, preset: presetName, bars: n, setups: [], open: null, warnings };
  if (n < cfg.baseMinBars + 1) { warnings.push("not enough bars"); return result; }

  const ema9 = emaSeries(Bs, cfg.emaFast), ema21 = emaSeries(Bs, cfg.emaSlow), ema50 = emaSeries(Bs, cfg.emaTrend);
  const atrP = atrPctileSeries(atrSeries(Bs, cfg.atrPeriod), cfg.atrLookbackBars);
  const rvol = rvolSeries(Bs, cfg.rvolSessions, cfg.rvolMinSessions);
  const prevClose: Array<number | null> = []; // previous session's last close, per bar
  { let lastDayClose: number | null = null, curDay: number | null = null, curClose: number | null = null;
    for (const b of Bs) { if (b.day !== curDay) { lastDayClose = curClose; curDay = b.day; } prevClose.push(lastDayClose); curClose = b.c; } }

  // benchmark % change vs its previous session close, at a given UTC time
  let benchAt: ((t: number) => number | null) | null = null;
  if (Array.isArray(cfg.benchmark) && cfg.benchmark.length) {
    const bm = cfg.benchmark.filter(b => { const s = (b[0] + OFF) % 86400; return s >= cfg.sessionStartSec && s < cfg.sessionEndSec; });
    benchAt = (t: number) => {
      let j = -1; for (let k = 0; k < bm.length && bm[k]![0] <= t; k++) j = k;
      if (j < 0) return null;
      const day = Math.floor((bm[j]![0] + OFF) / 86400);
      let p = j; while (p >= 0 && Math.floor((bm[p]![0] + OFF) / 86400) === day) p--;
      return p >= 0 ? bm[j]![4] / bm[p]![4] - 1 : null;
    };
  } else warnings.push("benchmark not supplied: relative-strength component disabled");
  if (cfg.upperCircuit == null) warnings.push("upperCircuit not supplied: uc_locked uses the band heuristic");
  if (!rvol.some(x => x != null)) warnings.push("RVOL baseline unavailable: need at least " + cfg.rvolMinSessions + " prior sessions");

  // ---------- base detection on the window ending at bar i (inclusive) ----------
  function findBase(i: number): Found | null {
    if (atrP[i] == null || atrP[i]! > cfg.atrPctileMax) return null;
    const gap = Math.abs(ema9[i]! - ema21[i]!) / Bs[i]!.c * 100;
    if (gap > cfg.emaGapMaxPct) return null;
    if (i < cfg.emaSlopeBars) return null;
    const slope = Math.abs(ema21[i]! - ema21[i - cfg.emaSlopeBars]!) / Bs[i]!.c * 100;
    if (slope > cfg.emaSlopeMaxPct) return null;
    for (let L = cfg.baseMaxBars; L >= cfg.baseMinBars; L--) {
      const s = i - L + 1;
      if (s < 0) continue;
      if (cfg.sameSession && Bs[s]!.day !== Bs[i]!.day) continue;
      let bh = -Infinity, bl = Infinity, wh = -Infinity;
      for (let j = s; j <= i; j++) { bh = Math.max(bh, Bs[j]!.o, Bs[j]!.c); bl = Math.min(bl, Bs[j]!.o, Bs[j]!.c); wh = Math.max(wh, Bs[j]!.h); }
      if (wh > bh * (1 + cfg.wickOutlierPct / 100)) continue;          // spike above the base: not a clean base
      const rangePct = (bh - bl) / bl * 100;
      if (rangePct > cfg.maxRangePct) continue;
      const third = Math.floor(L / 3);
      const rng = (a: number, z: number) => { let h = -Infinity, l = Infinity; for (let j = a; j <= z; j++) { h = Math.max(h, Bs[j]!.o, Bs[j]!.c); l = Math.min(l, Bs[j]!.o, Bs[j]!.c); } return h - l; };
      const first = rng(s, s + third - 1), last = rng(i - third + 1, i);
      const contraction = first > 0 ? last / first : 0;
      if (contraction > cfg.contractionMax) continue;
      let sum = 0, cnt = 0; for (let j = s; j <= i; j++) if (rvol[j] != null) { sum += rvol[j]!; cnt++; }
      if (cnt < L / 2) continue;                                         // not enough RVOL baseline
      const meanRvol = sum / cnt;
      if (meanRvol > cfg.volDryUpMax) continue;
      let touches = 0, lastT = -Infinity;
      for (let j = s; j <= i; j++) if (Bs[j]!.h >= bh * (1 - cfg.touchTolPct / 100) && j - lastT >= cfg.touchSepBars) { touches++; lastT = j; }
      if (touches < cfg.minTouches) continue;
      return { s, e: i, bars: L, high: bh, low: bl, rangePct, contraction, meanRvol, touches, emaGapPct: gap, atrPctile: atrP[i]! };
    }
    return null;
  }

  function setupType(b: Found): "A" | "B" | "U" {
    const s = b.s;
    const as = s - cfg.advLookbackBars;
    if (as >= 0) {
      let hi = as; for (let j = as; j < s; j++) if (Bs[j]!.h > Bs[hi]!.h) hi = j;
      let lo = Infinity; for (let j = as; j <= hi; j++) lo = Math.min(lo, Bs[j]!.l);
      const preHigh = Bs[hi]!.h;
      if ((preHigh / lo - 1) * 100 >= cfg.advMinPct && b.low >= lo + 0.5 * (preHigh - lo)) return "B";
    }
    const ts = s - cfg.trendLookbackBars;
    if (ts >= 0) {
      let hiMax = -Infinity; for (let j = ts; j < s; j++) hiMax = Math.max(hiMax, Bs[j]!.h);
      if (ema50[s]! - ema50[ts]! <= 0 && b.high <= hiMax * (1 - cfg.downFromHighPct / 100)) return "A";
    }
    return "U";
  }

  function flagsFor(b: Found, i: number) { // i = trigger bar (flags use bars before i only)
    const e = b.e;
    // shakeout: a fresh low below the earlier part of the base (within shakeoutMaxPct), then reclaimed
    const rs = Math.max(b.s + 1, e - cfg.shakeoutRecentBars + 1);
    let priorLow = Infinity; for (let j = b.s; j < rs; j++) priorLow = Math.min(priorLow, Bs[j]!.l);
    let recentLow = Infinity; for (let j = rs; j <= e; j++) recentLow = Math.min(recentLow, Bs[j]!.l);
    const shakeout = isFinite(priorLow) && recentLow < priorLow && recentLow >= priorLow * (1 - cfg.shakeoutMaxPct / 100) && Bs[e]!.c > priorLow;
    // early lift: three rising lows into the trigger, or a strong close on the previous session's last bar
    let earlyLift = e >= 2 && Bs[e]!.l > Bs[e - 1]!.l && Bs[e - 1]!.l > Bs[e - 2]!.l;
    let j = i - 1; while (j >= 0 && Bs[j]!.day === Bs[i]!.day) j--;
    if (!earlyLift && j >= 0) { const x = Bs[j]!; earlyLift = x.h > x.l && (x.c - x.l) / (x.h - x.l) >= 0.75 && rvol[j] != null && rvol[j]! >= 1.5; }
    let minLow = Infinity; for (let k = Math.max(0, i - cfg.extLookbackBars); k < i; k++) minLow = Math.min(minLow, Bs[k]!.l);
    const extensionPct = (b.high / minLow - 1) * 100;
    return { shakeout, earlyLift, extended: extensionPct > cfg.extMaxPct, extensionPct };
  }

  function isLocked(i: number) {
    const b = Bs[i]!;
    if (!(b.o === b.h && b.h === b.l && b.l === b.c)) return false;
    if (cfg.upperCircuit != null) return b.c >= cfg.upperCircuit * 0.9995;
    const pc = prevClose[i]; if (!pc) return false;
    const chg = (b.c / pc - 1) * 100;
    return cfg.circuitBandsPct.some(band => Math.abs(chg - band) <= 0.15);
  }

  function score(b: Found, f: ReturnType<typeof flagsFor>, t: { rvol: number; clv: number; upperWickPct: number }, rsPts: number | null) {
    const W = cfg.weights;
    // Same keys, order and formulas as the reference (key order matters for identical JSON output).
    const parts: { tightness: number; contraction: number; dryUp: number; touches: number; triggerVol: number; clv: number; notExtended: number; setupFlags: number; rs?: number; wickPenalty?: number } = {
      tightness: W.tightness * clamp((cfg.maxRangePct - b.rangePct) / (0.5 * cfg.maxRangePct)),
      contraction: W.contraction * clamp((cfg.contractionMax - b.contraction) / (cfg.contractionMax - 0.4)),
      dryUp: W.dryUp * clamp((cfg.volDryUpMax - b.meanRvol) / (cfg.volDryUpMax - 0.25)),
      touches: W.touches * clamp((b.touches - 1) / 2),
      triggerVol: W.triggerVol * clamp((t.rvol - cfg.triggerRvolMin) / (10 - cfg.triggerRvolMin)),
      clv: t.clv < cfg.clvMin ? 0 : W.clv * clamp((t.clv - cfg.clvMin) / (0.85 - cfg.clvMin)),
      notExtended: f.extended ? 0 : W.notExtended,
      setupFlags: (f.shakeout || f.earlyLift) ? W.setupFlags : 0,
    };
    let max = W.tightness + W.contraction + W.dryUp + W.touches + W.triggerVol + W.clv + W.notExtended + W.setupFlags;
    if (rsPts != null) { parts.rs = W.rs * clamp(rsPts / 3); max += W.rs; }
    parts.wickPenalty = t.upperWickPct > 50 ? -W.wickPenalty : 0;
    let raw = 0; for (const [k, v] of Object.entries(parts)) if (k !== "wickPenalty") raw += v;
    const total = Math.max(0, Math.min(100, (raw / max) * 100 + parts.wickPenalty));
    const out = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, r2(v)])) as unknown as ScoreParts;
    return { score: Math.round(total), parts: out };
  }

  type S = { events: SetupEvent[]; state: State | null; base: Found; setupType: Setup["setupType"]; flags: Flags | null; trigger: Trigger | null; rsPts: number | null; score: number | null; scoreParts: Setup["scoreParts"]; review: Setup["review"]; terminal?: boolean; miss?: number; trig?: { idx: number; mid: number; peak: number } };
  const pub = (s: S): Setup => ({
    setupType: s.setupType, state: s.state, terminal: !!s.terminal, events: s.events,
    base: { start: fmt(Bs[s.base.s]!.ts), end: fmt(Bs[s.base.e]!.ts), startIso: iso(Bs[s.base.s]!.ts), endIso: iso(Bs[s.base.e]!.ts),
            bars: s.base.bars, high: r2(s.base.high), low: r2(s.base.low), rangePct: r2(s.base.rangePct),
            contraction: r2(s.base.contraction), meanRvol: r2(s.base.meanRvol), touches: s.base.touches,
            emaGapPct: r2(s.base.emaGapPct), atrPctile: r2(s.base.atrPctile) },
    flags: s.flags, trigger: s.trigger, rsVsBenchmarkPts: s.rsPts, score: s.score, scoreParts: s.scoreParts, review: s.review,
  });

  let St: S | null = null;
  const ev = (state: State, i: number, reason?: string) => { const e: SetupEvent = { state, time: fmt(Bs[i]!.ts), iso: iso(Bs[i]!.ts) }; if (reason) e.reason = reason; St!.events.push(e); St!.state = state; };
  const close = () => { St!.terminal = true; result.setups.push(pub(St!)); St = null; };

  let start = cfg.baseMinBars - 1;
  if (cfg.evalStart != null) { while (start < n && Bs[start]!.ts < cfg.evalStart) start++; }

  for (let i = start; i < n; i++) {
    const b = Bs[i]!;
    if (St && St.trig) {                                         // ---- after a trigger: confirm / fail ----
      const T = St.trig, k = i - T.idx;
      T.peak = Math.max(T.peak, b.h);
      St.review = { peakAfterTriggerPct: r2((T.peak / St.base.high - 1) * 100), lastCloseVsBaseHighPct: r2((b.c / St.base.high - 1) * 100) };
      if (b.c < St.base.high) { ev("FAILED", i, "closed_back_in_base"); close(); continue; }
      if (T.peak > St.base.high && T.peak - b.c >= (cfg.failRetracePct / 100) * (T.peak - St.base.high) && T.peak - b.c > 0) {
        ev("FAILED", i, "retraced"); close(); continue;
      }
      if (St.state === "TRIGGERED" && k === cfg.confirmBars) {
        let ok = true, red = 0, green = 0;
        for (let j = T.idx + 1; j <= i; j++) { if (Bs[j]!.l < T.mid) ok = false; if (Bs[j]!.c < Bs[j]!.o) red += Bs[j]!.v; else if (Bs[j]!.c > Bs[j]!.o) green += Bs[j]!.v; }
        if (ok && (red < green || (red === 0 && green === 0))) ev("CONFIRMED", i);
        else ev("UNCONFIRMED", i, ok ? "selling_volume" : "lost_breakout_midpoint");
      }
      if (k >= cfg.failWindowBars) close();
      continue;
    }
    if (St) {                                                    // ---- WATCH / ARMED: trigger check against the base as of the previous bar ----
      const base = St.base;
      if (b.c > base.high * (1 + cfg.breakoutBufferPct / 100) && rvol[i] != null && rvol[i]! >= cfg.triggerRvolMin) {
        const first = i === 0 || Bs[i - 1]!.day !== b.day;
        const locked = isLocked(i);
        const kind: Trigger["kind"] = locked ? "uc_locked" : (first && b.o > base.high ? "gap" : "range");
        const clv = b.h === b.l ? 1 : (b.c - b.l) / (b.h - b.l);
        const upperWickPct = b.h === b.l ? 0 : (b.h - Math.max(b.o, b.c)) / (b.h - b.l) * 100;
        const f = flagsFor(base, i);
        let rsPts: number | null = null;
        if (benchAt && prevClose[i]) { const bc = benchAt(b.ts + cfg.tf * 60 - 60); if (bc != null) rsPts = ((b.c / prevClose[i]! - 1) - bc) * 100; }
        const t: Trigger = { time: fmt(b.ts), iso: iso(b.ts), kind, close: r2(b.c), rvol: r2(rvol[i]), clv: r2(clv), upperWickPct: r2(upperWickPct), extensionPct: r2(f.extensionPct) };
        St.setupType = setupType(base);
        St.flags = { shakeout: f.shakeout, earlyLift: f.earlyLift, extended: f.extended, gap: kind === "gap", ucLocked: locked };
        St.trigger = t; St.rsPts = r2(rsPts);
        const sc = score(base, f, { rvol: rvol[i]!, clv, upperWickPct }, rsPts);
        St.score = sc.score; St.scoreParts = sc.parts;
        St.trig = { idx: i, mid: (b.h + b.l) / 2, peak: b.h };
        ev("TRIGGERED", i);
        if (cfg.confirmBars === 0) ev("CONFIRMED", i);
        continue;
      }
    }
    const found = findBase(i);                                   // ---- search / roll the base ----
    if (found) {
      if (!St) { St = { events: [], state: null, base: found, setupType: null, flags: null, trigger: null, rsPts: null, score: null, scoreParts: null, review: null }; St.setupType = setupType(found); }
      else { St.base = found; St.setupType = setupType(found); }
      const armed = b.c >= found.high * (1 - cfg.armedDistPct / 100);
      const st: State = armed ? "ARMED" : "WATCH";
      if (St.state !== st) ev(st, i);
      St.miss = 0;
    } else if (St) {
      if (b.c < St.base.low * (1 - cfg.shakeoutMaxPct / 100)) { ev("INVALID", i, "closed_below_base"); close(); }
      else if ((St.miss = (St.miss ?? 0) + 1) > cfg.graceBars) { ev("INVALID", i, "base_conditions_lost"); close(); }
    }
  }
  if (St) result.open = pub(St);
  return result;
}

export const _internal = { aggregate, rvolSeries, atrSeries, emaSeries };
