/// <reference types="node" />
// Run: node --test src/lib/volume-spikes/detect.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Candle } from "../base-scanner/types.ts";
import { avgBefore, findSpike, finishedEnd, onGrid, slotRatio } from "./detect.ts";

const pad = (n: number) => String(n).padStart(2, "0");
// 15-min bars on one session from 09:15 (up to 25 bars), then the next calendar day, and so on.
function bars(vols: number[], startDay = 14, minutes = 15): Candle[] {
  const perDay = Math.ceil(375 / minutes);
  return vols.map((volume, i) => {
    const day = startDay + Math.floor(i / perDay), m = 9 * 60 + 15 + (i % perDay) * minutes;
    return { date: `2026-12-${pad(day)} ${pad(Math.floor(m / 60))}:${pad(m % 60)}`, open: 100, high: 102, low: 99, close: 101, volume };
  });
}
// IST wall-clock time → epoch ms.
const ist = (date: string) => Date.parse(`${date.replace(" ", "T")}:00+05:30`);
const LATER = ist("2026-12-31 18:00");
const opts = (o: Partial<{ multiple: number; lastN: number; nowMs: number }> = {}) => ({ multiple: 3, lastN: 1, nowMs: LATER, ...o });

test("avgBefore skips zero volumes", () => {
  const c = bars([0, ...Array(20).fill(100), 500]);
  assert.equal(avgBefore(c, 21), 100);
  const short = bars([0, ...Array(19).fill(100), 500]);
  assert.equal(avgBefore(short, 20), null);
  const gaps = bars([...Array(10).fill(100), 0, 0, ...Array(10).fill(100), 500]);
  assert.equal(avgBefore(gaps, 22), 100);
});

test("avgBefore returns null when the mean is 0", () => {
  assert.equal(avgBefore(bars(Array(25).fill(0)), 24), null);
});

test("findSpike flags 3x", () => {
  const s = findSpike(bars([...Array(20).fill(100), 300]), "15m", opts());
  assert.equal(s?.index, 20);
  assert.equal(s?.ratio, 3);
  assert.equal(s?.avg, 100);
  assert.equal(s?.up, true);
  assert.equal(findSpike(bars([...Array(20).fill(100), 299]), "15m", opts()), null);
});

test("findSpike ignores the forming candle", () => {
  const c = bars([...Array(20).fill(100), 300]);
  const last = c.at(-1)!.date;
  assert.equal(findSpike(c, "15m", opts({ nowMs: ist(last) + 10 * 60_000 })), null);
  assert.equal(findSpike(c, "15m", opts({ nowMs: ist(last) + 15 * 60_000 }))?.index, 20);
});

test("findSpike lastN", () => {
  const c = bars([...Array(20).fill(100), 400, 100, 100]);
  assert.equal(findSpike(c, "15m", opts({ lastN: 1 })), null);
  assert.equal(findSpike(c, "15m", opts({ lastN: 3 }))?.index, 20);
});

test("findSpike never flags a zero-volume candle", () => {
  const c = bars([...Array(20).fill(100), 0]);
  assert.equal(findSpike(c, "15m", opts({ multiple: 1.5, lastN: 1 })), null);
});

test("findSpike with fewer than 20 bars returns null", () => {
  assert.equal(findSpike(bars([100, 100, 900]), "15m", opts({ lastN: 3 })), null);
  assert.equal(findSpike([], "15m", opts()), null);
});

test("findSpike changePct is against the previous close", () => {
  const c = bars([...Array(20).fill(100), 300]);
  c[19]!.close = 100; c[20]!.close = 105; c[20]!.open = 106;
  const s = findSpike(c, "15m", opts());
  assert.equal(s?.changePct, 5);
  assert.equal(s?.up, false);
});

test("finishedEnd daily", () => {
  const c: Candle[] = [{ date: "2026-12-17 09:15", open: 1, high: 1, low: 1, close: 1, volume: 1 }, { date: "2026-12-18 09:15", open: 1, high: 1, low: 1, close: 1, volume: 1 }];
  assert.equal(finishedEnd(c, "1d", ist("2026-12-18 15:29")), 1);
  assert.equal(finishedEnd(c, "1d", ist("2026-12-18 15:30")), 2);
});

test("finishedEnd 1h: the 15:15 bar ends at 15:30", () => {
  const c = bars([1, 1, 1, 1, 1, 1, 1], 14, 60); // 09:15 … 15:15
  assert.equal(c.at(-1)!.date, "2026-12-14 15:15");
  assert.equal(finishedEnd(c, "1h", ist("2026-12-14 15:29")), 6);
  assert.equal(finishedEnd(c, "1h", ist("2026-12-14 15:30")), 7);
});

test("slotRatio vs the same slot on earlier sessions", () => {
  const vols: number[] = [];
  for (let d = 0; d < 11; d++) for (let k = 0; k < 25; k++) vols.push(k === 1 ? (d === 10 ? 600 : 200) : 50);
  const c = bars(vols, 1);
  const i = 10 * 25 + 1;
  assert.equal(c[i]!.date.slice(11), "09:30");
  assert.equal(slotRatio(c, i), 3);
  assert.equal(slotRatio(c, 1), null);
});

test("onGrid drops Yahoo's off-grid live point", () => {
  const c = bars([100, 100, 100], 14, 60); // 09:15, 10:15, 11:15
  c.push({ date: "2026-12-14 11:48", open: 1, high: 1, low: 1, close: 1, volume: 0 });
  assert.deepEqual(onGrid(c, "1h").map(b => b.date.slice(11)), ["09:15", "10:15", "11:15"]);
  const two = bars([1, 1, 1], 14, 2); // 09:15, 09:17, 09:19
  two.push({ date: "2026-12-14 09:20", open: 1, high: 1, low: 1, close: 1, volume: 0 });
  assert.equal(onGrid(two, "2m").length, 3);
  assert.equal(onGrid(c, "1d").length, 4); // daily bars are all labelled 09:15
});

test("finishedEnd on 1m, 2m and 5m", () => {
  const c = bars([1, 1], 14, 2); // 09:15, 09:17
  assert.equal(finishedEnd(c, "2m", ist("2026-12-14 09:18")), 1);
  assert.equal(finishedEnd(c, "2m", ist("2026-12-14 09:19")), 2);
  const one = bars([1], 14, 1);
  assert.equal(finishedEnd(one, "1m", ist("2026-12-14 09:16")), 1);
  const five = bars([1], 14, 5);
  assert.equal(finishedEnd(five, "5m", ist("2026-12-14 09:19")), 0);
});

test("findSpike includeLive checks the forming candle and marks it live", () => {
  const c: Candle[] = Array.from({ length: 21 }, (_, i) => ({ date: `2026-11-${pad(i + 1)} 09:15`, open: 100, high: 101, low: 99, close: 100, volume: i === 20 ? 250 : 100 }));
  const midday = ist("2026-11-21 12:00");
  assert.equal(findSpike(c, "1d", { multiple: 2, lastN: 1, nowMs: midday }), null);
  const s = findSpike(c, "1d", { multiple: 2, lastN: 1, nowMs: midday, includeLive: true });
  assert.equal(s?.index, 20);
  assert.equal(s?.live, true);
  assert.equal(findSpike(c, "1d", { multiple: 2, lastN: 1, nowMs: ist("2026-11-21 15:30"), includeLive: true })?.live, false);
});
