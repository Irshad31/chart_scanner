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

test("a flag that gives back most of the pole is not a flag", () => {
  const deep = Array.from({ length: 4 }, (_, k) => ({ open: 104, close: k % 2 ? 104.5 : 103.5, high: 110, low: 103, volume: 500 }));
  assert.equal(flags(run(dated([...flat(80), ...pole(), ...deep])).forming).length, 0);
});
