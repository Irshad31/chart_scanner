/// <reference types="node" />
// Run: node --test src/lib/sector-charts/rs-strength.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { rsStrongRanges } from "./rs-strength.ts";

// Day keys 2026-01-01, 2026-01-02, ... (calendar days are fine: only the order matters)
const days = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));

test("a flat RS line is never strong", () => {
  const d = days(200);
  assert.deepEqual(rsStrongRanges(d, d.map(() => 1)), []);
});

test("a steady climb after a flat base is one strong period that runs to the last session", () => {
  const d = days(200);
  const rs = d.map((_, i) => (i < 100 ? 1 : 1 + (i - 99) * 0.01));
  const out = rsStrongRanges(d, rs);
  assert.equal(out.length, 1);
  const r = out[0]!;
  assert.equal(r.to, d[199]);
  // after a dead-flat base the average turns up on the first up day, so it starts right at day 100
  assert.equal(r.from, d[100]);
  assert.ok(r.pct > 2);
});

test("too little history (under 60 sessions) gives nothing", () => {
  const d = days(55);
  assert.deepEqual(rsStrongRanges(d, d.map((_, i) => 1 + i * 0.01)), []);
});

test("a short blip under 10 sessions is dropped", () => {
  const d = days(200);
  // flat, then a 6-session pop, then flat again
  const rs = d.map((_, i) => (i >= 120 && i < 126 ? 1.2 : 1));
  assert.deepEqual(rsStrongRanges(d, rs), []);
});

test("two runs with a gap of 5 sessions or fewer join into one", () => {
  const d = days(260);
  // rising, a 3-session dip under the average, rising again
  const rs: number[] = [];
  let v = 1;
  for (let i = 0; i < 260; i++) {
    if (i >= 100 && i < 160) v *= 1.01;
    else if (i >= 160 && i < 163) v *= 0.97;
    else if (i >= 163) v *= 1.01;
    rs.push(v);
  }
  const out = rsStrongRanges(d, rs);
  assert.equal(out.length, 1, JSON.stringify(out));
});

test("a period that did not beat the benchmark by 2% is dropped unless it is still running", () => {
  const d = days(200);
  // climbs, then gives it all back over a long fall: the run that started the climb ends lower
  const rs = d.map((_, i) => (i < 100 ? 1 : i < 115 ? 1 + (i - 99) * 0.02 : Math.max(0.5, 1.3 - (i - 114) * 0.01)));
  for (const r of rsStrongRanges(d, rs)) assert.ok(r.pct >= 2, JSON.stringify(r));
});

test("null sessions (no benchmark bar) are skipped, not treated as zero", () => {
  const d = days(200);
  const rs = d.map((_, i) => (i % 17 === 0 ? null : i < 100 ? 1 : 1 + (i - 99) * 0.01));
  const out = rsStrongRanges(d, rs);
  assert.equal(out.length, 1);
});
