/// <reference types="node" />
// Run: node --test src/lib/breakout/bases.test.ts
// The 13 synthetic tests of "Breakout Base Scanner Spec" Section 9.1 (Appendix B harness).
import { test } from "node:test";
import assert from "node:assert/strict";
import { _internal, scanBases, type Bar, type ScanResult, type Setup } from "./bases.ts";

// ---------- synthetic data (Appendix B) ----------
type P = { p: number; vm: number; nz?: number; gapOpen?: number };
type Sess = (m: number) => P;
function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function tradingDays(count: number, y = 2026, m = 9, d = 1) {   // month is 0-based: 9 = October
  const out: number[] = []; let t = Date.UTC(y, m, d);
  while (out.length < count) { const wd = new Date(t).getUTCDay(); if (wd !== 0 && wd !== 6) out.push(t / 1000 - 19800); t += 86400000; }
  return out;                                                    // IST midnight of each trading day, in UTC seconds
}
const slotProfile = (k: number) => 1.6 - 1.2 * Math.sin((Math.PI * k) / 374);   // U-shaped intraday volume
function build(sessions: Sess[], seed = 7): Bar[] {
  const R = rng(seed), days = tradingDays(sessions.length), bars: Bar[] = [];
  let prev: number | null = null;
  sessions.forEach((f, di) => {
    for (let m = 0; m < 375; m++) {
      const x = f(m), nz = x.nz == null ? 0.0004 : x.nz;
      const c = +(x.p * (1 + (R() - 0.5) * 2 * nz)).toFixed(2);
      const o = prev == null ? c : m === 0 && x.gapOpen != null ? x.gapOpen : prev;
      const w = x.p * nz * R();
      const h = +(Math.max(o, c) + w).toFixed(2), l = +(Math.min(o, c) - x.p * nz * R()).toFixed(2);
      const v = Math.round(10000 * slotProfile(m) * x.vm * (0.8 + 0.4 * R()));
      bars.push([days[di]! + 33300 + m * 60, o, h, l, c, v]);
      prev = c;
    }
  });
  return bars;
}
const lin = (a: number, b: number, vm = 1, nz = 0.0015): Sess => m => ({ p: a + ((b - a) * m) / 374, vm, nz });
const flat = (p: number, vm = 1, nz = 0.0015): Sess => () => ({ p, vm, nz });
function baseSessions(top: number, a0: number, a1: number, nSess: number, cyc: number, vm = 0.3, nz = 0.0002, dip: { sess: number; from: number; len: number; price: number } | null = null): Sess[] {
  const N = nSess * 375, out: Sess[] = [];
  for (let s = 0; s < nSess; s++) out.push(m => {
    const g = (s * 375 + m) / N, amp = a0 + (a1 - a0) * g;
    let p = top * (1 - amp * (0.5 - 0.5 * Math.cos(2 * Math.PI * cyc * g)));
    if (dip && s === dip.sess && m >= dip.from && m < dip.from + dip.len) p = dip.price;
    return { p, vm, nz };
  });
  return out;
}
function breakoutSession(top: number, pre: number, len: number, up: number, vmB: number, after: (m: number, p: number) => P): Sess {
  return m => {
    if (m < pre) return { p: top * (1 - 0.002 * Math.sin(m / 9) ** 2), vm: 0.4, nz: 0.0002 };
    if (m < pre + len) return { p: top * (1 + (up * (m - pre + 1)) / len), vm: vmB, nz: 0.0003 };
    return after(m - pre - len, top * (1 + up));
  };
}
const T0 = 122.5;
function scenario({ trendFrom = 100, trendSessions = 15, baseVm = 0.3, vmB = 8, failAfter = false, dip = null as Parameters<typeof baseSessions>[7], warm = 0 } = {}): Sess[] {
  const S: Sess[] = [];
  for (let k = 0; k < warm; k++) S.push(flat(trendFrom, 1, 0.0015));
  for (let k = 0; k < trendSessions; k++) {
    const a = trendFrom + ((T0 - trendFrom) * k) / trendSessions, b = trendFrom + ((T0 - trendFrom) * (k + 1)) / trendSessions;
    S.push(lin(a, b, 1, 0.0015));
  }
  S.push(...baseSessions(T0, 0.025, 0.005, 6, 3, baseVm, 0.0002, dip));
  const after = failAfter
    ? (m: number, p: number) => ({ p: Math.max(T0 * 0.99, p - 0.05 * m), vm: 1.5, nz: 0.0003 })
    : (m: number, p: number) => ({ p: p * (1 + 0.02 * Math.min(1, m / 200)), vm: 2, nz: 0.0003 });
  S.push(breakoutSession(T0, 60, 25, 0.05, vmB, after));
  S.push(failAfter ? flat(T0 * 0.99, 1, 0.0005) : flat(T0 * 1.07, 1.2, 0.0005));
  return S;
}
const allSetups = (r: ScanResult) => r.setups.concat(r.open ? [r.open] : []);
const triggered = (r: ScanResult) => allSetups(r).filter(s => s.trigger);
const states = (s: Setup) => s.events.map(e => e.state);

// ---------- unit tests ----------
test("aggregation: 13 × 30m bars per session, aligned to 09:15, last bucket partial", () => {
  const bars = build([flat(100, 1)]);
  const A = _internal.aggregate(bars, 30, { tzOffsetSec: 19800, sessionStartSec: 33300, sessionEndSec: 55800 });
  assert.equal(A.length, 13);
  const t = (s: number) => new Date((s + 19800) * 1000).toISOString().slice(11, 16);
  assert.equal(t(A[0]!.ts), "09:15"); assert.equal(t(A[12]!.ts), "15:15");
  assert.equal(A[0]!.v, bars.slice(0, 30).reduce((s, b) => s + b[5], 0));
  assert.equal(A[12]!.v, bars.slice(360, 375).reduce((s, b) => s + b[5], 0));
  assert.equal(A[0]!.o, bars[0]![1]); assert.equal(A[0]!.c, bars[29]![4]);
});
test("RVOL: null without enough history or zero baseline; never divides by zero", () => {
  const Bs = [0, 1, 2, 3, 4, 5, 6].map(d => ({ slot: 0, day: d, v: d < 6 ? 0 : 500 }));
  assert.deepEqual(_internal.rvolSeries(Bs, 20, 5), [null, null, null, null, null, null, null]);
});

// ---------- behaviour tests (30m preset) ----------
const base = build(scenario());
const rB = scanBases(base, { preset: "swing_30m" });
test("Type B continuation base: WATCH/ARMED → TRIGGERED → CONFIRMED", () => {
  const t = triggered(rB);
  assert.equal(t.length, 1, "exactly one triggered setup");
  const s = t[0]!;
  assert.equal(s.setupType, "B");
  assert.ok(states(s).includes("TRIGGERED") && states(s).includes("CONFIRMED"), states(s).join(","));
  assert.ok(!states(s).includes("FAILED"));
  assert.ok(s.events.some(e => e.state === "ARMED"), "was ARMED before trigger");
  assert.equal(s.trigger!.kind, "range");
  assert.ok(s.trigger!.rvol! >= 5 && s.base.rangePct! <= 4 && s.base.meanRvol! <= 0.5 && s.base.touches >= 2);
  assert.equal(s.flags!.extended, false);
  assert.ok(s.score! >= 70, "score " + s.score);
});
test("purity: same input gives identical output, input not mutated", () => {
  const copy = JSON.stringify(base);
  assert.equal(JSON.stringify(scanBases(base, { preset: "swing_30m" })), JSON.stringify(rB));
  assert.equal(JSON.stringify(base), copy);
});
test("failed breakout: close back inside the base → FAILED", () => {
  const s = triggered(scanBases(build(scenario({ failAfter: true })), { preset: "swing_30m" }))[0];
  assert.ok(s, "triggered");
  assert.equal(s.state, "FAILED");
  assert.ok(["closed_back_in_base", "retraced"].includes(s.events.at(-1)!.reason!));
});
test("Type A reversal base after a decline, with shakeout → TRIGGERED, shakeout flag set", () => {
  const s = triggered(scanBases(build(scenario({ trendFrom: 150, warm: 3, dip: { sess: 4, from: 300, len: 10, price: T0 * 0.97 } })), { preset: "swing_30m" }))[0];
  assert.ok(s, "triggered");
  assert.equal(s.setupType, "A");
  assert.equal(s.flags!.shakeout, true);
});
test("no base when volume rises instead of drying up", () => {
  const r = scanBases(build(scenario({ baseVm: 1.6 })), { preset: "swing_30m" });
  assert.equal(triggered(r).length, 0);
  assert.ok(allSetups(r).every(s => !s.trigger));
});
test("close above the base without volume does not trigger", () => {
  assert.equal(triggered(scanBases(build(scenario({ vmB: 0.6 })), { preset: "swing_30m" })).length, 0);
});
test("extended stock (+20% in 10 sessions before the base) is flagged and scores lower", () => {
  const s = triggered(scanBases(build(scenario({ trendSessions: 4, warm: 12 })), { preset: "swing_30m" }))[0];
  assert.ok(s, "triggered");
  assert.equal(s.flags!.extended, true);
  assert.ok(s.score! < triggered(rB)[0]!.score!);
});
test("uc_locked: a gap to the upper band, locked flat, is labelled uc_locked (exact band and heuristic)", () => {
  const S = scenario().slice(0, -2);
  S.push(m => ({ p: 147, vm: m < 30 ? 8 : 0.2, nz: 0, gapOpen: 147 }));   // 122.5 → 147 = +20% band, locked all day
  const bars = build(S);
  for (const cfg of [{ upperCircuit: 147 }, {}]) {
    const s = triggered(scanBases(bars, { preset: "swing_30m", ...cfg }))[0];
    assert.ok(s, "triggered");
    assert.equal(s.trigger!.kind, "uc_locked");
    assert.equal(s.flags!.ucLocked, true);
    assert.ok(states(s).includes("CONFIRMED"));
  }
});
test("gap trigger: session opens above the base on heavy volume → kind gap", () => {
  const S = scenario().slice(0, -2);
  S.push(m => ({ p: T0 * (1.04 + 0.01 * Math.min(1, m / 120)), vm: m < 30 ? 8 : 1.5, nz: 0.0003, gapOpen: T0 * 1.035 }));
  S.push(flat(T0 * 1.05, 1.2, 0.0005));
  const s = triggered(scanBases(build(S), { preset: "swing_30m" }))[0];
  assert.ok(s, "triggered");
  assert.equal(s.trigger!.kind, "gap");
  assert.equal(s.flags!.gap, true);
});
test("relative strength: stock up while the benchmark falls → positive RS points and RS in score", () => {
  const sess = scenario();
  const bench = build(sess.map((_, k) => (k < sess.length - 2 ? flat(1000, 1, 0.0003) : lin(1000, 998, 1, 0.0003))), 3);
  const s = triggered(scanBases(base, { preset: "swing_30m", benchmark: bench }))[0]!;
  assert.ok(s.rsVsBenchmarkPts! > 3, String(s.rsVsBenchmarkPts));
  assert.ok(s.scoreParts!.rs! > 0);
  assert.equal(triggered(rB)[0]!.scoreParts!.rs, undefined, "RS omitted (and score re-normalised) when no benchmark");
});

// ---------- intraday 5m preset ----------
test("intraday 5m: morning push, tight midday base, breakout at 14:05", () => {
  const S: Sess[] = [];
  for (let k = 0; k < 7; k++) S.push(flat(200, 1, 0.0015));
  S.push(m => {
    if (m < 60) return { p: 200 + (4 * m) / 60, vm: 1.5, nz: 0.0008 };                       // 09:15-10:15 push to 204
    if (m < 75) return { p: 204, vm: 0.6, nz: 0.0002 };
    if (m < 290) { const g = (m - 75) / 215, amp = 0.01 - 0.0075 * g;                          // 10:30-14:05 base
      return { p: 204.4 * (1 - amp * (0.5 - 0.5 * Math.cos(2 * Math.PI * 3 * g))), vm: 0.3, nz: 0.00015 }; }
    if (m < 295) return { p: 204.4 * (1 + (0.012 * (m - 289)) / 5), vm: 9, nz: 0.0002 };       // 14:05 breakout bar
    return { p: 204.4 * 1.012 * (1 + 0.004 * Math.min(1, (m - 295) / 30)), vm: 1.5, nz: 0.0002 };
  });
  const s = triggered(scanBases(build(S, 11), { preset: "intraday_5m" }))[0];
  assert.ok(s, "triggered");
  assert.ok(s.trigger!.time.endsWith("14:05"), s.trigger!.time);
  assert.ok(states(s).includes("CONFIRMED"), states(s).join(","));
  assert.ok(s.base.start.split(" ")[1]! >= "10:00" && s.base.bars >= 24 && s.base.bars <= 48);
});
