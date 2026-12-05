/// <reference types="node" />
// Run: node --test src/lib/sector-charts/rotation.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { MOM_W, SLOW_W, firstPoint, onDates, quadrantOf, rotation, weekEnds } from "./rotation.ts";

test("a week ends on its last trading day, Monday to Friday", () => {
  // Thu 26 Nov, Fri 27 Nov | Mon 30 Nov, Tue 1 Dec, Wed 2 Dec (holiday Thu, Fri)
  assert.deepEqual(weekEnds(["2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01", "2026-12-02"]), [1, 4]);
  assert.deepEqual(weekEnds([]), []);
});

test("a missing day takes the price before it", () => {
  const m = new Map([["2026-01-02", 10], ["2026-01-05", 12]]);
  assert.deepEqual(onDates(m, ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-05"]), [null, 10, 10, 12]);
});

test("the four quadrants around 100", () => {
  assert.equal(quadrantOf(101, 101), "Leading");
  assert.equal(quadrantOf(101, 99), "Weakening");
  assert.equal(quadrantOf(99, 99), "Lagging");
  assert.equal(quadrantOf(99, 101), "Improving");
});

const weeks = <T,>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));

test("moving with the benchmark sits in the centre", () => {
  const bench = weeks(40, i => 100 * 1.01 ** i), pts = rotation(bench.map(v => v * 3), bench);
  assert.equal(pts.at(-1)!.x, 100);
  assert.equal(pts.at(-1)!.y, 100);
});

test("no point until there are enough weeks", () => {
  const bench = weeks(40, () => 100), line = weeks<number | null>(40, i => (i < 5 ? null : 100 + i));
  const pts = rotation(line, bench), first = firstPoint(pts);
  assert.equal(first, 5 + SLOW_W + MOM_W - 1);
  assert.ok(pts.slice(0, first).every(p => p === null));
});

test("beating the benchmark more and more is leading, then fading is weakening", () => {
  const bench = weeks(60, () => 100);
  const up = rotation(weeks(60, i => 100 * 1.02 ** i), bench).at(-1)!;
  assert.equal(quadrantOf(up.x, up.y), "Leading");
  const fading = rotation(weeks(60, i => 100 * 1.02 ** Math.min(i, 40) * 0.99 ** Math.max(0, i - 40)), bench);
  assert.equal(quadrantOf(fading[44]!.x, fading[44]!.y), "Weakening");
});
