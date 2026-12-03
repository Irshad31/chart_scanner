/// <reference types="node" />
// Run: node --test src/lib/opening-range/engine.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { finishedBars, scanOrb } from "./engine.ts";
import type { Candle } from "../base-scanner/types.ts";

type B = [o: number, h: number, l: number, c: number];
const hhmm = (i: number) => { const m = 555 + i * 5; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const day = (date: string, bars: B[], volume = 1e6): Candle[] => bars.map(([open, high, low, close], i) => ({ date: `${date} ${hhmm(i)}`, open, high, low, close, volume }));
// Quiet earlier sessions: 4 points high to low, closing at 100.
const quiet: B[] = Array.from({ length: 75 }, (_, i): B => (i === 10 ? [100, 102, 100, 100] : i === 20 ? [100, 100, 98, 100] : [100, 100.2, 99.8, 100]));
const past = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09"].flatMap(d => day(d, quiet));
const TODAY = "2026-01-12";
const fill = (bars: B[], at: number): B[] => [...bars, ...Array.from({ length: 75 - bars.length }, (): B => [at, at + 0.1, at - 0.1, at])];
const run = (bars: B[], now = `${TODAY} 16:00`, symbol = "TEST") => scanOrb({ stocks: [{ symbol, name: symbol, sector: "X", candles: [...past, ...day(TODAY, bars)] }], nifty: [], now });
const open: B[] = [[100, 101, 99.5, 100.8]]; // 5-min range 99.5–101
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.011, `${a} ≈ ${b}`);

test("a close above the 5-min range is a long with the stop at the range low", () => {
  const s = run(fill([...open, [100.8, 101.6, 100.7, 101.5]], 101.5)).breakouts.find(x => x.range === 5)!;
  assert.equal(s.side, "LONG"); assert.equal(s.time, "09:20");
  assert.equal(s.entry, 101.5); assert.equal(s.stop, 99.5); assert.equal(s.risk, 2);
});

test("a close below the range is a short with the stop at the range high", () => {
  const s = run(fill([[100, 100.5, 99, 99.2], [99.2, 99.3, 98.4, 98.5]], 98.5)).breakouts.find(x => x.range === 5)!;
  assert.equal(s.side, "SHORT"); assert.equal(s.entry, 98.5); assert.equal(s.stop, 100.5);
});

test("a poke above the range that closes back inside is not a breakout", () => {
  assert.equal(run(fill([...open, [100.8, 102, 100.5, 100.9]], 100.9)).breakouts.length, 0);
});

test("15- and 30-min ranges use the first 3 and 6 candles", () => {
  const bars: B[] = [[100, 101, 99.5, 100], [100, 101.5, 99.8, 100], [100, 101, 99, 100], [100, 101.8, 99.9, 100], [100, 101, 99.9, 100], [100, 101, 98.8, 100], [100, 102.6, 100, 102.5]];
  const b = run(fill(bars, 102.5)).breakouts, of = (n: number) => b.find(x => x.range === n)!;
  assert.deepEqual([of(15).high, of(15).low, of(15).time], [101.5, 99, "09:45"]);
  assert.deepEqual([of(30).high, of(30).low, of(30).time], [101.8, 98.8, "09:45"]);
});

test("results per target: 1R hit, 2R not reached is closed at the 15:10 candle; costs come off", () => {
  // Entry 101.5, risk 2: 1R = 103.5, 1.5R = 104.5, 2R = 105.5. The high is 104.
  const s = run(fill([...open, [100.8, 101.6, 100.7, 101.5], [101.5, 104, 101.4, 103]], 103)).breakouts.find(x => x.range === 5)!;
  const cost = (0.001 * 101.5) / 2;
  assert.deepEqual(s.results.map(r => r.outcome), ["TARGET", "CLOSED", "CLOSED"]);
  near(s.results[0]!.r, 1 - cost); near(s.results[2]!.r, 0.75 - cost);
  assert.equal(s.results[2]!.exitTime, "15:10");
});

test("a candle that touches both the stop and the target counts as a stop", () => {
  const s = run(fill([...open, [100.8, 101.6, 100.7, 101.5], [101.5, 106, 99, 101]], 101)).breakouts.find(x => x.range === 5)!;
  assert.deepEqual(s.results.map(r => r.outcome), ["STOP", "STOP", "STOP"]);
});

test("a candle that opens beyond the stop fills at its open, losing more than 1R", () => {
  const s = run(fill([...open, [100.8, 101.6, 100.7, 101.5], [98.5, 98.6, 98, 98.2]], 98.2)).breakouts.find(x => x.range === 5 && x.side === "LONG")!;
  assert.equal(s.results[0]!.exit, 98.5); assert.ok(s.results[0]!.r < -1.5);
});

test("each side fires once; the later side fails the first-side check", () => {
  const b = run(fill([...open, [100.8, 101.6, 100.7, 101.5], [101.5, 101.5, 98.9, 99], [99, 101.9, 99, 101.8]], 101.8)).breakouts.filter(x => x.range === 5);
  assert.equal(b.length, 2);
  const ok = (side: string) => b.find(x => x.side === side)!.checks.find(c => c.key === "first")!.ok;
  assert.equal(ok("LONG"), true); assert.equal(ok("SHORT"), false);
});

test("a stock that gapped up more than 0.3% fails the gap check for a long", () => {
  const up = run(fill([[101, 102, 100.5, 101.8], [101.8, 102.6, 101.7, 102.5]], 102.5)).breakouts.find(x => x.range === 5)!;
  assert.equal(up.checks.find(c => c.key === "gap")!.ok, false);
});

test("the unfinished candle is ignored, and so are off-grid live bars", () => {
  const bars = day(TODAY, [...open, [100.8, 101.6, 100.7, 101.5]]);
  assert.equal(finishedBars(bars, `${TODAY} 09:24`).length, 1);
  assert.equal(finishedBars(bars, `${TODAY} 09:25`).length, 2);
  assert.equal(finishedBars([...bars, { ...bars[1]!, date: `${TODAY} 09:27` }], `${TODAY} 09:40`).length, 2);
  assert.equal(run([...open, [100.8, 101.6, 100.7, 101.5]], `${TODAY} 09:24`).breakouts.length, 0);
});

test("a range with no breakout yet is waiting, on the nearer side, with the distance", () => {
  const s = run([...open, [100.8, 100.9, 100.6, 100.8]], `${TODAY} 09:25`);
  const w = s.waiting.find(x => x.range === 5)!;
  assert.equal(w.side, "LONG"); assert.equal(w.entry, 101); near(w.distancePct, 0.2);
  assert.equal(s.waiting.some(x => x.range === 15), false); // not complete until 9:30
});

test("nothing is waiting after the last entry time, and later closes are not breakouts", () => {
  const bars = fill(open, 100.5); bars[60] = [100.5, 103, 100.5, 102.9]; // 14:15
  const s = run(bars);
  assert.equal(s.waiting.length, 0); assert.equal(s.breakouts.length, 0);
});

test("a stock missing an opening candle is skipped, and so is a thinly traded one", () => {
  const c = day(TODAY, fill([...open, [100.8, 101.6, 100.7, 101.5]], 101.5));
  const go = (candles: Candle[]) => scanOrb({ stocks: [{ symbol: "T", name: "T", sector: "X", candles }], nifty: [], now: `${TODAY} 16:00` });
  assert.equal(go([...past, ...c.slice(1)]).breakouts.length, 0);
  assert.equal(go([...past.map(b => ({ ...b, volume: 100 })), ...c]).breakouts.length, 0);
});

test("stats count finished sessions only and use the result after costs", () => {
  const bars = [...open, [100.8, 101.6, 100.7, 101.5], [101.5, 104, 101.4, 103]] as B[];
  const all = (s: ReturnType<typeof run>) => s.stats.find(x => x.range === 5 && x.group === "ALL")!.results[0]!;
  assert.equal(all(run(fill(bars, 103))).signals, 1); assert.equal(all(run(fill(bars, 103))).winRate, 100);
  assert.equal(all(run(bars, `${TODAY} 09:30`)).signals, 0);
});
