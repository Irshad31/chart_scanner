/// <reference types="node" />
// Run: node --test src/lib/intraday/engine.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { onList, scanIntraday, watchItem } from "./engine.ts";
import type { Candle } from "./types.ts";

type Bar = Omit<Candle, "date">;
const FIVE_MIN = Array.from({ length: 75 }, (_, k) => { const m = 555 + 5 * k; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; });
const weekdays = (n: number) => { const out: string[] = []; for (let d = new Date(Date.UTC(2026, 0, 1)); out.length < n; d = new Date(d.getTime() + 86400000)) if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); return out; };
const sessions5m = (days: Bar[][]): Candle[] => { const dates = weekdays(days.length); return days.flatMap((bars, d) => bars.map((b, k) => ({ ...b, date: `${dates[d]} ${FIVE_MIN[k]}` }))); };
// A quiet bar inside 100.0–100.6 on ordinary volume.
const quiet = (n: number): Bar[] => Array.from({ length: n }, (_, k) => ({ open: 100.3, close: k % 2 ? 100.4 : 100.2, high: k % 5 === 0 ? 100.6 : 100.5, low: k % 7 === 0 ? 100 : 100.1, volume: 10000 }));
const run = (days: Bar[][]) => scanIntraday({ stocks: [{ symbol: "TEST", name: "Test", sector: "Test", candles: sessions5m(days), daily: [] }], nifty: [], scope: "all" });
// Two quiet days, then a quiet morning (30 bars to 11:40) and the breakout candle at 11:45.
const trigger: Bar = { open: 100.5, close: 101.5, high: 101.6, low: 100.45, volume: 60000 };
const withBreakout = (after: Bar[], brk: Bar = trigger) => [quiet(75), quiet(75), [...quiet(30), brk, ...after]];
const flat = (n: number, at = 103.9): Bar[] => Array.from({ length: n }, () => ({ open: at - 0.05, close: at + 0.05, high: at + 0.1, low: at - 0.1, volume: 10000 }));

test("a dead-flat base broken by a big green candle on 5× volume above VWAP is a signal", () => {
  const r = run(withBreakout(flat(44, 101.6)));
  assert.equal(r.signals.length, 1);
  const s = r.signals[0]!;
  assert.equal(s.time, "11:45");
  assert.equal(s.entry, 101.5);
  assert.equal(s.base.high, 100.6);
  assert.equal(s.stop, 100.45, "stop: the trigger candle's low, closer than the base midpoint (100.3)");
  assert.ok(s.base.bars >= 18 && s.base.fromPrevSession);
  assert.equal(s.volMult, 6);
});

test("the same breakout on only 3× volume is not a signal", () => {
  assert.equal(run(withBreakout(flat(44, 101.6), { ...trigger, volume: 30000 })).signals.length, 0);
});

test("layered exit: 25% at 2R, stop to breakeven at 1R, the rest out at 15:15", () => {
  const climb: Bar[] = [
    { open: 101.5, close: 102.0, high: 102.1, low: 101.4, volume: 10000 },
    { open: 102.0, close: 102.8, high: 102.9, low: 101.9, volume: 10000 },
    { open: 102.8, close: 103.7, high: 103.75, low: 102.7, volume: 10000 },
  ];
  const s = run(withBreakout([...climb, ...flat(41)])).signals[0]!;
  assert.deepEqual(s.events.map(e => e.kind), ["BREAKEVEN", "SLICE1", "CLOSE"]);
  assert.equal(s.events[1]!.price, 103.6, "2R = 101.5 + 2 × 1.05");
  assert.equal(s.events[2]!.time, "15:15");
  assert.equal(s.resultR, 2.25, "0.25 × 2R + 0.75 × (103.95 − 101.5) / 1.05");
  assert.equal(s.fixed2R, 2);
});

test("a close back inside the base before 1R exits everything", () => {
  const back: Bar = { open: 101.0, close: 100.5, high: 101.1, low: 100.48, volume: 10000 };
  const s = run(withBreakout([back, ...flat(43, 100.5)])).signals[0]!;
  assert.deepEqual(s.events.map(e => e.kind), ["BASE"]);
  assert.equal(s.resultR, -0.95);
});

test("evening watchlist: a tight, quiet, strong-closing day in an uptrend near its highs scores 6/6", () => {
  const days = Array.from({ length: 70 }, (_, i) => { const c = 100 + i * 0.5; return { date: `2026-0${1 + Math.floor(i / 28)}-${String((i % 28) + 1).padStart(2, "0")} 09:15`, open: c - 0.5, high: c + 1.5, low: c - 1.5, close: c, volume: 1_000_000 }; });
  const last = days.at(-1)!; days[days.length - 1] = { ...last, open: last.close - 0.2, low: last.close - 0.3, high: last.close + 0.1, volume: 500_000 };
  const w = watchItem(days, last.date.slice(0, 10), { symbol: "T", name: "T", sector: "T" });
  assert.ok(w);
  assert.equal(w.score, 6, JSON.stringify(w.checks));
  assert.ok(onList(w), "₹5 cr+ turnover, score 4+");
});
