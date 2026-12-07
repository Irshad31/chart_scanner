/// <reference types="node" />
// Run: node --test src/lib/index-bias/ema.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { ema, indexBias } from "./ema.ts";

const bars = (closes: number[]) => closes.map((close, i) => ({ date: `2026-12-04 ${String(9 + Math.floor((15 + i) / 60)).padStart(2, "0")}:${String((15 + i) % 60).padStart(2, "0")}`, close }));

test("ema: seeded with the first value, k = 2 / (n + 1)", () => {
  const e = ema([10, 11, 12], 3); // k = 0.5
  assert.deepEqual(e, [10, 10.5, 11.25]);
});

test("rising index: EMA 10 above EMA 21, longs favoured; falling: shorts", () => {
  assert.equal(indexBias(bars(Array.from({ length: 60 }, (_, i) => 100 + i * 0.1)))!.bias, "long");
  assert.equal(indexBias(bars(Array.from({ length: 60 }, (_, i) => 100 - i * 0.1)))!.bias, "short");
});

test("since: the bar where EMA 10 crossed EMA 21", () => {
  const closes = [...Array.from({ length: 40 }, (_, i) => 100 - i * 0.1), ...Array.from({ length: 40 }, (_, i) => 96 + i * 0.2)];
  const r = indexBias(bars(closes))!;
  assert.equal(r.bias, "long");
  assert.ok(r.since && r.since > bars(closes)[40]!.date, `crossed after the turn, at ${r.since}`);
});
