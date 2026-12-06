/// <reference types="node" />
// Run: node --test src/lib/base-scanner/engine.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { scan } from "./engine.ts";
import type { Candle } from "./types.ts";

// Daily bars on consecutive calendar days, stamped at the 9:15 open like Yahoo's daily bars.
const dated = (bars: Omit<Candle, "date">[]): Candle[] =>
  bars.map((b, i) => ({ ...b, date: `${new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10)} 09:15` }));
// Quiet bars around 100: about 1 point high-to-low, normal volume.
const flat = (n: number, at = 100) => Array.from({ length: n }, (_, i) => ({ open: at, close: at + (i % 2 ? 0.2 : -0.2), high: at + 0.5, low: at - 0.5, volume: 1000 }));
// Five big green bars, +2 each, on heavy volume: 100 → 110.
const pole = (from = 100) => Array.from({ length: 5 }, (_, k) => ({ open: from + 2 * k, close: from + 2 * k + 2, high: from + 2 * k + 2.2, low: from + 2 * k - 0.2, volume: 3000 }));
// Four small bars at the top of the pole on light volume.
const flag = Array.from({ length: 4 }, (_, k) => ({ open: 109.6, close: k % 2 ? 109.7 : 109.4, high: 110, low: 109, volume: 500 }));
// Upside-down copy of a bar (prices reflected around 200) for the short side.
const flip = (b: Omit<Candle, "date">) => ({ open: 200 - b.open, close: 200 - b.close, high: 200 - b.low, low: 200 - b.high, volume: b.volume });

const run = (candles: Candle[]) => scan({ stocks: [{ symbol: "TEST", name: "Test", sector: "Test", candles }], nifty: [], timeframe: "1d" });
const flags = (setups: ReturnType<typeof run>["forming"]) => setups.filter(s => s.pattern === "FLAG");

test("a sharp pole followed by a small flag is a forming long flag", () => {
  const found = flags(run(dated([...flat(80), ...pole(), ...flag])).forming);
  assert.equal(found.length, 1);
  const s = found[0]!;
  assert.equal(s.direction, "LONG");
  assert.equal(s.trigger, 110);
  assert.equal(s.stop, 109);
  assert.equal(s.zone.bars, 4);
  assert.ok(s.pole, "the setup carries its pole");
  assert.equal(s.pole!.low, 99.8);
  assert.equal(s.pole!.high, 110.2);
});

test("the mirror image (sharp drop, small pause) is a forming short flag", () => {
  const found = flags(run(dated([...flat(80), ...pole(), ...flag].map(flip))).forming);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.direction, "SHORT");
  assert.equal(found[0]!.trigger, 90);
  assert.equal(found[0]!.stop, 91);
});

test("a close above the flag high is a flag breakout", () => {
  const breakout = { open: 109.8, close: 111.5, high: 111.8, low: 109.6, volume: 2500 };
  const found = flags(run(dated([...flat(80), ...pole(), ...flag, breakout])).breakouts);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.direction, "LONG");
  assert.equal(found[0]!.entry, 111.5);
});

test("a slow climb with no pole is not a flag", () => {
  // +0.15 a bar: 8 bars cover about 2× ATR, well short of a pole.
  const climb = Array.from({ length: 60 }, (_, k) => ({ open: 100 + k * 0.15, close: 100.15 + k * 0.15, high: 100.6 + k * 0.15, low: 99.7 + k * 0.15, volume: 1000 }));
  const top = 109;
  const pause = Array.from({ length: 4 }, (_, k) => ({ open: top, close: top + (k % 2 ? 0.1 : -0.1), high: top + 0.3, low: top - 0.3, volume: 800 }));
  assert.equal(flags(run(dated([...flat(60), ...climb, ...pause])).forming).length, 0);
});

// ─── Level breakout (5-min) ──────────────────────────────────────────────────
// 5-min sessions on consecutive weekdays from 1 Jan 2026, 75 bars from 9:15 to 15:25.
const FIVE_MIN = Array.from({ length: 75 }, (_, k) => { const m = 555 + 5 * k; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; });
const weekdays = (n: number) => { const out: string[] = []; for (let d = new Date(Date.UTC(2026, 0, 1)); out.length < n; d = new Date(d.getTime() + 86400000)) if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); return out; };
const sessions5m = (days: Omit<Candle, "date">[][]): Candle[] => { const dates = weekdays(days.length); return days.flatMap((bars, d) => bars.map((b, k) => ({ ...b, date: `${dates[d]} ${FIVE_MIN[k]}` }))); };
// An active session: a slow swing between about 103 and 107 (a 4-point day), well above the base.
const activeDay = () => Array.from({ length: 75 }, (_, k) => { const mid = 105 + 1.8 * Math.sin((k / 75) * 2 * Math.PI); return { open: mid, close: mid + 0.05, high: mid + 0.2, low: mid - 0.2, volume: 10000 }; });
// A quiet session under a flat ceiling at 101: 0.4-point bars that wick up to 101 three
// times (bars 5, 30 and 60) and once down to 99.5.
const quietDay = (n = 75) => Array.from({ length: n }, (_, k) => ({ open: 100.2, close: k % 2 ? 100.3 : 100.15, high: [5, 30, 60].includes(k) ? 101 : 100.45, low: k === 9 ? 99.5 : 100.05, volume: 10000 }));
const lvRun = (candles: Candle[]) => scan({ stocks: [{ symbol: "TEST", name: "Test", sector: "Test", candles }], nifty: [], timeframe: "5m" });
const levels = (setups: ReturnType<typeof lvRun>["breakouts"], dir = "LONG") => setups.filter(s => s.pattern === "LEVEL" && s.direction === dir);
const state = (s: { filters: { key: string; state: string }[] }, key: string) => s.filters.find(f => f.key === key)?.state;
const strong = { open: 100.8, close: 101.8, high: 102, low: 100.7, volume: 50000 };
// Eight active days, then two quiet ones, then a quiet morning and the breakout candle at 11:15.
const lvDays = (breakout: Omit<Candle, "date">, morning = 24) => [...Array.from({ length: 8 }, activeDay), quietDay(), quietDay(), [...quietDay(morning), breakout]];

test("a close above a flat ceiling touched several times over two sessions is a level breakout", () => {
  const found = levels(lvRun(sessions5m(lvDays(strong))).breakouts);
  assert.equal(found.length, 1);
  const s = found[0]!;
  assert.equal(s.trigger, 101);
  assert.equal(s.stop, 99.5);
  assert.equal(s.entry, 101.8);
  assert.ok(s.zone.bars >= 150, `base spans the quiet sessions (${s.zone.bars} bars)`);
  assert.equal(state(s, "force"), "pass");
  assert.equal(state(s, "extended"), "pass");
});

test("a weak level breakout (small candle, ordinary volume) is still listed, with a failed force check", () => {
  const weak = { open: 100.95, close: 101.2, high: 101.25, low: 100.9, volume: 15000 };
  const found = levels(lvRun(sessions5m(lvDays(weak))).breakouts);
  assert.equal(found.length, 1);
  assert.equal(state(found[0]!, "force"), "fail");
});

test("a close only a hair above the level (under 0.1%) is not a breakout", () => {
  const poke = { open: 100.9, close: 101.05, high: 101.1, low: 100.85, volume: 50000 };
  assert.equal(levels(lvRun(sessions5m(lvDays(poke))).breakouts).length, 0);
});

test("a gap above the level is judged at 9:20 on both candles (Yahoo's 9:15 bar has no volume)", () => {
  const b915 = { open: 100.5, close: 101.2, high: 101.3, low: 100.4, volume: 0 }, b920 = { open: 101.2, close: 101.8, high: 102, low: 101.1, volume: 50000 };
  const found = levels(lvRun(sessions5m([...Array.from({ length: 8 }, activeDay), quietDay(), quietDay(), [b915, b920]])).breakouts);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.time, "09:20");
  assert.equal(found[0]!.entry, 101.8);
});

test("a breakout after 3:00 is listed but marked too late to enter", () => {
  const found = levels(lvRun(sessions5m(lvDays(strong, 73))).breakouts);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.time, "15:20");
  assert.equal(state(found[0]!, "timing"), "fail");
  assert.ok(found[0]!.evidence.some(e => e.startsWith("After 3:00")));
});

test("a new base after an earlier breakout the same day is a second level breakout", () => {
  // After the 11:15 breakout, 30 bars under a new ceiling at 102.5, then a close at 103.3.
  const base2 = Array.from({ length: 30 }, (_, k) => ({ open: 102.1, close: k % 2 ? 102.2 : 102.05, high: [3, 14, 26].includes(k) ? 102.5 : 102.3, low: 101.95, volume: 10000 }));
  const second = { open: 102.4, close: 103.3, high: 103.4, low: 102.3, volume: 50000 };
  const days = lvDays(strong);
  days[days.length - 1]!.push(...base2, second);
  const found = levels(lvRun(sessions5m(days)).breakouts);
  assert.deepEqual(found.map(s => s.trigger).sort(), [101, 102.5]);
});

test("an older, higher level still breaks after a lower one, even if it was poked in between (Ola, 4 Dec)", () => {
  // Two quiet days under 101, then a morning under 100.6 broken at 100.8; after it the price
  // pokes 101.02 (just above the old level) and later closes at 101.6.
  const morning = Array.from({ length: 30 }, (_, k) => ({ open: 100.2, close: k % 2 ? 100.3 : 100.15, high: [3, 12, 24].includes(k) ? 100.6 : 100.45, low: 100.05, volume: 10000 }));
  const inner = { open: 100.4, close: 100.8, high: 100.85, low: 100.35, volume: 50000 };
  const after = Array.from({ length: 8 }, (_, k) => ({ open: 100.8, close: 100.85, high: k === 2 ? 101.02 : 100.9, low: 100.7, volume: 10000 }));
  const outer = { open: 100.9, close: 101.6, high: 101.7, low: 100.85, volume: 50000 };
  const found = levels(lvRun(sessions5m([...Array.from({ length: 8 }, activeDay), quietDay(), quietDay(), [...morning, inner, ...after, outer]])).breakouts);
  assert.deepEqual(found.map(s => s.trigger).sort(), [100.6, 101.02]);
});

test("the mirror image (a close below a flat floor) is a short level breakout, with a caution", () => {
  const found = levels(lvRun(sessions5m(lvDays(strong).map(d => d.map(flip)))).breakouts, "SHORT");
  assert.equal(found.length, 1);
  assert.equal(found[0]!.trigger, 99);
  assert.equal(found[0]!.stop, 100.5);
  assert.ok(found[0]!.evidence.some(e => e.startsWith("Caution")));
});

test("a forming base is measured against the nearest level, not an older, higher one (Eicher, 4 Dec)", () => {
  // Two quiet days under 101, then 40 bars under a lower ceiling at 100.7, closing at 100.6.
  const inner = Array.from({ length: 40 }, (_, k) => ({ open: 100.3, close: k === 39 ? 100.6 : k % 2 ? 100.4 : 100.25, high: [5, 18, 32].includes(k) ? 100.7 : 100.5, low: 100.1, volume: 10000 }));
  const found = levels(lvRun(sessions5m([...Array.from({ length: 8 }, activeDay), quietDay(), quietDay(), inner])).forming);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.trigger, 100.7);
});

test("a base just under its level at the end of the session is a forming level breakout", () => {
  const top = Array.from({ length: 6 }, () => ({ open: 100.8, close: 100.85, high: 100.95, low: 100.7, volume: 8000 }));
  const found = levels(lvRun(sessions5m([...Array.from({ length: 8 }, activeDay), quietDay(), quietDay(), [...quietDay(24), ...top]])).forming);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.trigger, 101);
  assert.equal(state(found[0]!, "force"), "na");
  assert.equal(state(found[0]!, "timing"), "na", "timing is judged at the breakout, not at the closing bar");
});

// ─── Quiet base (5-min, long only) ───────────────────────────────────────────
const quiets = (setups: ReturnType<typeof lvRun>["breakouts"]) => setups.filter(s => s.pattern === "QUIET_BASE");

test("a quiet base over two sessions, then a big candle on heavy volume, is a quiet-base breakout", () => {
  const found = quiets(lvRun(sessions5m(lvDays(strong))).breakouts);
  assert.equal(found.length, 1);
  const s = found[0]!;
  assert.equal(s.direction, "LONG");
  assert.equal(s.trigger, 101);
  assert.equal(s.stop, 99.5);
  assert.equal(s.entry, 101.8);
  assert.ok(s.zone.bars >= 150, `base spans the quiet sessions (${s.zone.bars} bars)`);
  assert.equal(state(s, "force"), "pass");
});

test("a quiet-base breakout that closes more than 2% above the base is skipped", () => {
  assert.equal(quiets(lvRun(sessions5m(lvDays({ open: 100.8, close: 103.5, high: 103.6, low: 100.7, volume: 50000 }))).breakouts).length, 0);
});

test("a quiet-base breakout on ordinary volume is skipped", () => {
  assert.equal(quiets(lvRun(sessions5m(lvDays({ open: 100.8, close: 101.8, high: 102, low: 100.7, volume: 15000 }))).breakouts).length, 0);
});

test("a quiet-base breakout in the first candle is judged at 9:20 on both candles", () => {
  const b915 = { open: 100.5, close: 101.2, high: 101.3, low: 100.4, volume: 0 }, b920 = { open: 101.2, close: 101.8, high: 102, low: 101.1, volume: 50000 };
  const found = quiets(lvRun(sessions5m([...Array.from({ length: 8 }, activeDay), quietDay(), quietDay(), [b915, b920]])).breakouts);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.time, "09:20");
});

test("quiet bases are not scanned on the short side", () => {
  const r = lvRun(sessions5m(lvDays(strong).map(d => d.map(flip))));
  assert.equal(quiets(r.breakouts).length, 0);
  assert.equal(quiets(r.forming).length, 0);
});

test("a quiet base near its high at the end of the session is a forming quiet base", () => {
  const top = Array.from({ length: 6 }, () => ({ open: 100.8, close: 100.85, high: 100.95, low: 100.7, volume: 8000 }));
  const found = quiets(lvRun(sessions5m([...Array.from({ length: 8 }, activeDay), quietDay(), quietDay(), [...quietDay(24), ...top]])).forming);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.trigger, 101);
});

test("a flag that gives back most of the pole is not a flag", () => {
  const deep = Array.from({ length: 4 }, (_, k) => ({ open: 104, close: k % 2 ? 104.5 : 103.5, high: 110, low: 103, volume: 500 }));
  assert.equal(flags(run(dated([...flat(80), ...pole(), ...deep])).forming).length, 0);
});
