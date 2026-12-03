/// <reference types="node" />
// Run: node --test src/lib/opening-range/quiet-base.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { openedNearClose } from "./engine.ts";
import { quietChart, scanQuietBases } from "./quiet-base.ts";
import type { Candle } from "../base-scanner/types.ts";
import type { NearClose } from "./types.ts";

type B = [o: number, h: number, l: number, c: number, v?: number];
const at = (i: number, step = 1) => { const m = 555 + i * step; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const bars = (date: string, list: B[], step = 1): Candle[] => list.map(([open, high, low, close, volume = 1000], i) => ({ date: `${date} ${at(i, step)}`, open, high, low, close, volume }));
const TODAY = "2026-01-12";
const info: NearClose = { symbol: "T", name: "T", sector: "X", prevClose: 100, gapPct: 0, dailyRange: 4, turnoverCr: 50 };
// Quiet 1-min bars between 99.8 and 100.2 (a tenth of the normal day's range of 4).
const quiet = (n: number): B[] => Array.from({ length: n }, (_, i): B => [100, 100.2, 99.8, i % 2 ? 100.05 : 99.95]);
const before = bars("2026-01-09", quiet(375));
const run = (today: B[], now = `${TODAY} 16:00`) => scanQuietBases([{ ...info, candles: [...before, ...bars(TODAY, today)] }], TODAY, now);
const pad = (list: B[], p: number): B[] => [...list, ...Array.from({ length: 375 - list.length }, (): B => [p, p + 0.02, p - 0.02, p])];

test("a close above a 45-min quiet base is a long with the stop at the base low", () => {
  const s = run(pad([...quiet(45), [100.1, 100.7, 100.1, 100.6, 5000]], 100.6)).breakouts;
  assert.equal(s.length, 1);
  assert.deepEqual([s[0]!.side, s[0]!.time, s[0]!.entry, s[0]!.stop, s[0]!.from, s[0]!.to], ["LONG", "10:00", 100.6, 99.8, "09:15", "09:59"]);
  assert.deepEqual(s[0]!.checks.map(c => c.ok), [true, true, true]);
});

test("a close below it is a short", () => {
  const s = run(pad([...quiet(45), [99.9, 99.9, 99.3, 99.4]], 99.4)).breakouts[0]!;
  assert.equal(s.side, "SHORT"); assert.equal(s.stop, 100.2);
  assert.equal(s.checks.find(c => c.key === "volume")!.ok, false);
});

test("under 30 quiet minutes is not a base", () => {
  assert.equal(run(pad([...quiet(25), [100.1, 100.7, 100.1, 100.6]], 100.6)).breakouts.length, 0);
});

test("a range wider than a fifth of a normal day is not quiet", () => {
  const wide = quiet(45).map(([o, , , c]): B => [o, 100.6, 99.4, c]);
  assert.equal(run(pad([...wide, [100.5, 101.2, 100.5, 101.1]], 101.1)).breakouts.length, 0);
});

test("a base must start by 10:00", () => {
  // Choppy until the base starts, then 40 quiet minutes and a breakout.
  const late = (start: number) => pad([...Array.from({ length: start }, (_, i): B => (i % 2 ? [100, 101.5, 100, 100] : [100, 100, 98.5, 100])), ...quiet(40), [100.1, 100.7, 100.1, 100.6]], 100.6);
  const s = run(late(45)).breakouts;
  assert.equal(s.length, 1); assert.equal(s[0]!.from, "10:00");
  assert.equal(run(late(46)).breakouts.length, 0);
});

test("a base more than 1% from yesterday's close is left out", () => {
  const go = (prevClose: number) => scanQuietBases([{ ...info, prevClose, candles: [...before, ...bars(TODAY, pad([...quiet(45), [100.1, 100.7, 100.1, 100.6]], 100.6))] }], TODAY, `${TODAY} 16:00`).breakouts.length;
  assert.equal(go(99), 1); // base low 99.8 is 0.8% above
  assert.equal(go(98.7), 0); // 1.1% above
  assert.equal(go(101.1), 1); // base high 100.2 is 0.9% below
  assert.equal(go(101.5), 0);
});

test("the chart starts with yesterday's last 30 candles", () => {
  const c = quietChart([...before, ...bars(TODAY, quiet(50))], TODAY, `${TODAY} 16:00`);
  assert.equal(c.length, 80);
  assert.equal(c[0]!.date, "2026-01-09 15:00"); assert.equal(c[30]!.date, `${TODAY} 09:15`);
});

test("breakouts from 12:00 on are ignored", () => {
  assert.equal(run(pad([...quiet(165), [100.1, 100.7, 100.1, 100.6]], 100.6)).breakouts.length, 0);
  assert.equal(run(pad([...quiet(164), [100.1, 100.7, 100.1, 100.6]], 100.6)).breakouts.length, 1);
});

test("a base with no breakout yet is waiting; the candle still building is ignored", () => {
  const live: B[] = [...quiet(46), [100.1, 100.7, 100.1, 100.6]];
  const s = run(live, `${TODAY} 10:01`);
  assert.equal(s.breakouts.length, 0); assert.equal(s.waiting.length, 1);
  assert.equal(s.waiting[0]!.side, "LONG"); assert.equal(s.waiting[0]!.entry, 100.2);
  assert.equal(run(live, `${TODAY} 10:02`).breakouts.length, 1);
});

test("only stocks that opened within 0.5% of yesterday's close are watched", () => {
  const dates = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09"];
  const day: B[] = Array.from({ length: 75 }, (): B => [100, 102, 98, 100, 1e6]);
  const stock = (open: number) => ({ symbol: `S${open}`, name: "S", sector: "X", candles: [...dates.flatMap(d => bars(d, day, 5)), ...bars(TODAY, [[open, open + 1, open - 1, open]], 5)] });
  const got = openedNearClose([100.4, 100.6, 99.6, 99.4].map(stock), TODAY, [...dates, TODAY], `${TODAY} 16:00`, 0.5);
  assert.deepEqual(got.map(x => x.symbol), ["S100.4", "S99.6"]);
  assert.equal(got[0]!.dailyRange, 4); assert.equal(got[0]!.prevClose, 100);
});
