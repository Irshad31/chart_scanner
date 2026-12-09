/// <reference types="node" />
// Run: node --test src/lib/stage2/stage2.test.ts
// The unit tests of "Stage 2 Intraday Detector" spec v1.0, Section 9.1, with its Appendix B harness.
// The expected numbers are the harness's printed output (scores 54 / 47, volume 5.48x / 3.69x).
import { test } from "node:test";
import assert from "node:assert/strict";
import { scanStage2, type Bar } from "./stage2.ts";

const d3 = 1796269500, d4 = 1796355900; // 3 Dec 2026 09:15 IST, 4 Dec 2026 09:15 IST (UTC seconds)
let seed = 1;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };

function build(knots: Array<[number, number]>, volFn: (k: number) => number, s: number): Bar[] {
  seed = s; const bars: Bar[] = []; let price = knots[0]![1];
  const target = (k: number) => { for (let j = 1; j < knots.length; j++) { if (k <= knots[j]![0]) { const [a, pa] = knots[j - 1]!, [b, pb] = knots[j]!; return pa + (pb - pa) * (k - a) / (b - a); } } return knots[knots.length - 1]![1]; };
  for (let k = 0; k < 750; k++) {
    const t = k < 375 ? d3 + k * 60 : d4 + (k - 375) * 60;
    const c = target(k) + rnd() * 0.06, o = price;
    const h = Math.max(o, c) + Math.abs(rnd()) * 0.04, l = Math.min(o, c) - Math.abs(rnd()) * 0.04;
    bars.push([t, o, h, l, c, Math.round(volFn(k) * (1 + rnd() * 0.5))]); price = c;
  }
  return bars;
}

// Decline 100 -> 95 (day 3 morning), sideways base 95-96 into day 4, breakout at bar 560 on 6x volume, then advance.
const knots: Array<[number, number]> = [[0, 100], [180, 95], [260, 95.9], [330, 95.1], [400, 95.8], [470, 95.2], [540, 95.7], [559, 95.8], [561, 96.6], [749, 99]];

test("synthetic Stage 4 -> base -> Stage 2 breakout on 1 and 5 min (the harness's printed results)", () => {
  const res = scanStage2(build(knots, k => (k >= 560 && k < 563 ? 6000 : 1000), 1), { winStart: d3, focusStart: d4 });
  const expected = { 1: { events: 4, score: 54, volX: 5.48 }, 5: { events: 3, score: 47, volX: 3.69 } } as Record<number, { events: number; score: number; volX: number }>;
  for (const r of res) {
    const t = r.top[0]!, e = expected[r.tf]!;
    assert.equal(r.events, e.events);
    assert.equal(r.current.stage, 2);
    assert.equal(t.status, "breakout");
    assert.equal(t.score, e.score);
    assert.equal(t.turnTime, "12/04 12:20");
    assert.equal(t.baseLow, 95.01);
    assert.equal(t.baseHigh, 95.93);
    assert.equal(t.breakoutTime, "12/04 12:20");
    assert.equal(t.breakoutVolX, e.volX);
  }
});

test("purity: the same input gives the same output, and the input is not changed", () => {
  const bars = build(knots, k => (k >= 560 && k < 563 ? 6000 : 1000), 1), frozen = JSON.stringify(bars);
  const a = JSON.stringify(scanStage2(bars, { winStart: d3, focusStart: d4 }));
  assert.equal(JSON.stringify(bars), frozen);
  assert.equal(JSON.stringify(scanStage2(bars, { winStart: d3, focusStart: d4 })), a);
});

test("downtrend control: a steady decline gives no breakout and current stage 4 on both timeframes", () => {
  const res = scanStage2(build([[0, 110], [749, 98]], () => 1000, 7), { winStart: d3, focusStart: d4 });
  for (const r of res) {
    assert.equal(r.top.filter(e => e.status === "breakout").length, 0);
    assert.equal(r.current.stage, 4);
  }
});

test("no-volume control: price leaves the base without volume -> turned, price break 12/04 12:21, no breakout", () => {
  const t = scanStage2(build(knots, () => 1000, 1), { winStart: d3, focusStart: d4, tfs: [1] })[0]!.top[0]!;
  assert.equal(t.status, "turned");
  assert.equal(t.priceBreakTime, "12/04 12:21");
  assert.equal(t.breakoutTime, null);
});

test("aggregation: two sessions of 375 one-minute bars give 150 five-minute bars", () => {
  const r = scanStage2(build(knots, k => (k >= 560 && k < 563 ? 6000 : 1000), 1), { winStart: d3, focusStart: d4, tfs: [5] })[0]!;
  assert.equal(r.bars, 150);
});
