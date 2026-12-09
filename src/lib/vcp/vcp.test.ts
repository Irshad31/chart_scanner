/// <reference types="node" />
// Run: node --test src/lib/vcp/vcp.test.ts
// The unit tests of "VCP Scanner Spec" Section 9.1, with its Appendix B harness.
import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregate, scanVCP, type Bar } from "./vcp.ts";
import { scanVCPShort } from "./short.ts";

const d3 = 1796269500, d4 = 1796355900; // 3 and 4 Dec 2026, 09:15 IST
function seeded(seed: number) { return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; }; }
function series(knots: Array<[number, number]>) { return (k: number) => { for (let j = 1; j < knots.length; j++) if (k <= knots[j]![0]) { const [a, pa] = knots[j - 1]!, [b, pb] = knots[j]!; return pa + ((pb - pa) * (k - a)) / (b - a); } return knots.at(-1)![1]; }; }
const knots: Array<[number, number]> = [[0, 100], [200, 104], [300, 103], [375, 104], [420, 106], [480, 103.6], [530, 105.8], [570, 104.7], [610, 105.7], [640, 105.2], [665, 105.75], [700, 107.5], [749, 107]];

function synthetic(): Bar[] {
  const rnd = seeded(1), target = series(knots), bars: Bar[] = [];
  let price = 100;
  for (let k = 0; k < 750; k++) {
    const t = k < 375 ? d3 + k * 60 : d4 + (k - 375) * 60, c = target(k) + rnd() * 0.06, o = price;
    const h = Math.max(o, c) + Math.abs(rnd()) * 0.04, l = Math.min(o, c) - Math.abs(rnd()) * 0.04;
    let v = 1000 * (1 + rnd() * 0.5); if (k >= 530 && k < 665) v *= 0.5; if (k >= 665 && k < 670) v *= 3;
    bars.push([t, o, h, l, c, Math.round(v)]); price = c;
  }
  return bars;
}
function downtrend(): Bar[] {
  // The same base, reached by falling into it.
  const rnd = seeded(7), target = series(knots.map(([k, p]) => [k, k <= 420 ? 110 - (k / 420) * 4 : p] as [number, number])), bars: Bar[] = [];
  let price = 110;
  for (let k = 0; k < 750; k++) {
    const t = k < 375 ? d3 + k * 60 : d4 + (k - 375) * 60, c = target(k) + rnd() * 0.06, o = price;
    bars.push([t, o, Math.max(o, c) + 0.02, Math.min(o, c) - 0.02, c, 1000]); price = c;
  }
  return bars;
}

test("synthetic VCP: a breakout with contractions 2.25% > 1.10% > 0.52%, pivot 105.71, on 1, 5 and 10 min", () => {
  const res = scanVCP(synthetic(), { winStart: d3, focusStart: d4 });
  const expected: Record<number, string> = { 1: "12/04 14:04", 5: "12/04 14:00", 10: "12/04 13:55" };
  for (const r of res) {
    const t = r.top[0];
    assert.ok(t, `${r.tf}m has a candidate`);
    assert.equal(t.status, "breakout");
    assert.deepEqual(t.contractions.map(c => c.depthPct), [2.25, 1.1, 0.52]);
    assert.equal(t.pivot, 105.71);
    assert.equal(t.breakoutTime, expected[r.tf]);
  }
});

test("downtrend control: the same base reached by falling into it gives nothing on 5 and 10 min (R8)", () => {
  const res = scanVCP(downtrend(), { winStart: d3, focusStart: d4 });
  assert.equal(res.find(r => r.tf === 5)!.top.length, 0);
  assert.equal(res.find(r => r.tf === 10)!.top.length, 0);
});

test("aggregation: 09:15–09:24 make one 10-min bar stamped 09:15; buckets never span two sessions", () => {
  const bars: Bar[] = Array.from({ length: 10 }, (_, k) => [d4 + k * 60, 100 + k, 101 + k, 99 + k, 100.5 + k, 10] as Bar);
  bars.push([d3 + 375 * 60 - 60, 50, 51, 49, 50, 5]); // 15:29 the day before
  bars.sort((a, b) => a[0] - b[0]);
  const ten = aggregate(bars, 10);
  assert.equal(ten.length, 2);
  assert.deepEqual(ten[1], [d4, 100, 110, 99, 109.5, 100]);
});

test("purity: the same input gives the same output, and the input is not changed", () => {
  const bars = synthetic(), copy = JSON.stringify(bars);
  const a = JSON.stringify(scanVCP(bars, { winStart: d3, focusStart: d4 })), b = JSON.stringify(scanVCP(bars, { winStart: d3, focusStart: d4 }));
  assert.equal(a, b);
  assert.equal(JSON.stringify(bars), copy);
});

// Short side (this app's addition, src/lib/vcp/short.ts): the long pattern turned upside down.
const mirror = (bars: Bar[]): Bar[] => bars.map(b => [b[0], 10000 / b[1], 10000 / b[3], 10000 / b[2], 10000 / b[4], b[5]] as Bar);

test("short VCP: the synthetic pattern mirrored gives the same contractions, score and breakdown times; levels are real prices", () => {
  const long = scanVCP(synthetic(), { winStart: d3, focusStart: d4 }), short = scanVCPShort(mirror(synthetic()), { winStart: d3, focusStart: d4 });
  for (const r of short) {
    const s = r.top[0]!, l = long.find(x => x.tf === r.tf)!.top[0]!;
    assert.equal(s.status, "breakout");
    assert.equal(s.score, l.score);
    assert.deepEqual(s.contractions.map(c => c.depthPct), [2.25, 1.1, 0.52]);
    assert.equal(s.breakoutTime, l.breakoutTime);
    assert.ok(Math.abs(s.pivot - 10000 / 105.71) < 0.01, `${r.tf}m breakdown level ${s.pivot}`);
    assert.ok(s.lastLow > s.pivot && s.baseHigh < s.pivot, "stop above the breakdown level, base low below it");
    for (const c of s.contractions) assert.ok(c.high > c.low && c.lowTs < c.highTs, "each rally runs from its low up to its high");
    assert.ok(s.maxAfterBreakoutPct! > 0 && s.closeVsPivotPct < 0, "the move after a breakdown is down");
  }
});

test("short control: the long synthetic (an uptrend) gives no short pattern on 5 and 10 min (R8 mirrored)", () => {
  const res = scanVCPShort(synthetic(), { winStart: d3, focusStart: d4 });
  assert.equal(res.find(r => r.tf === 5)!.top.length, 0);
  assert.equal(res.find(r => r.tf === 10)!.top.length, 0);
});

// ---- Clean VCP (this app's stricter shape, vcp.ts cleanWhy; off by default, so the spec tests above are unchanged)
function shaped(k: Array<[number, number]>): Bar[] {
  const rnd = seeded(1), target = series(k), bars: Bar[] = [];
  let price = k[0]![1];
  for (let i = 0; i < 750; i++) {
    const t = i < 375 ? d3 + i * 60 : d4 + (i - 375) * 60, c = target(i) + rnd() * 0.06, o = price;
    const h = Math.max(o, c) + Math.abs(rnd()) * 0.04, l = Math.min(o, c) - Math.abs(rnd()) * 0.04;
    let v = 1000 * (1 + rnd() * 0.5); if (i >= 530 && i < 665) v *= 0.5; if (i >= 665 && i < 670) v *= 3;
    bars.push([t, o, h, l, c, Math.round(v)]); price = c;
  }
  return bars;
}
const withKnot = (at: number, p: number) => knots.map(([k, v]) => [k, k === at ? p : v] as [number, number]);

test("clean off (the default): candidates carry no clean fields, so the spec's output is unchanged", () => {
  for (const r of scanVCP(synthetic(), { winStart: d3, focusStart: d4 })) for (const c of r.top) { assert.equal("clean" in c, false); assert.equal("notClean" in c, false); }
});

test("clean on: the spec's synthetic VCP is clean, with the same best candidate as without", () => {
  const spec = scanVCP(synthetic(), { winStart: d3, focusStart: d4 }), clean = scanVCP(synthetic(), { winStart: d3, focusStart: d4, clean: true });
  for (const [i, r] of clean.entries()) {
    assert.equal(r.top[0]!.clean, true, `${r.tf}m`);
    assert.equal(r.top[0]!.notClean, null);
    assert.equal(r.top[0]!.score, spec[i]!.top[0]!.score);
    assert.equal(r.top[0]!.pivot, spec[i]!.top[0]!.pivot);
  }
});

test("clean on: a range (a later high above the base high) is not clean; the base from the higher high is", () => {
  for (const r of scanVCP(shaped(withKnot(530, 106.3)), { winStart: d3, focusStart: d4, clean: true })) {
    const wide = r.top.find(c => c.baseHigh === 105.98)!, fromTop = r.top.find(c => c.baseHigh === 106.34)!;
    assert.equal(wide.clean, false, `${r.tf}m`);
    assert.match(wide.notClean!, /later high is above the base high/);
    assert.equal(fromTop.clean, true, `${r.tf}m`);
    assert.deepEqual(fromTop.contractions.map(c => c.depthPct), [1.56, 0.52]);
  }
});

test("clean on: a rebound (a deep drop, then rallies starting low in the base) is not clean", () => {
  const rebound: Array<[number, number]> = [[0, 100], [200, 104], [300, 103], [375, 104], [420, 106], [480, 102], [530, 103.5], [570, 102.7], [610, 104.9], [640, 104.4], [665, 105.5], [700, 107.5], [749, 107]];
  for (const r of scanVCP(shaped(rebound), { winStart: d3, focusStart: d4, clean: true })) {
    assert.ok(r.top.length, `${r.tf}m has a candidate`);
    for (const c of r.top) { assert.equal(c.clean, false); assert.match(c.notClean!, /lower half of the base/); }
  }
});

test("clean on, short: the mirrored synthetic is clean and the reasons read as rallies", () => {
  for (const r of scanVCPShort(mirror(synthetic()), { winStart: d3, focusStart: d4, clean: true })) assert.equal(r.top[0]!.clean, true, `${r.tf}m`);
  for (const r of scanVCPShort(mirror(shaped(withKnot(530, 106.3))), { winStart: d3, focusStart: d4, clean: true })) {
    const wide = r.top.find(c => c.clean === false)!;
    assert.match(wide.notClean!, /later low is below the base low/);
  }
});
