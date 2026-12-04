/// <reference types="node" />
// Run: node --test src/lib/sector-charts/stages.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { SLOW, ema, holdStages, sectorLine, stageHistory, stageMembers, stageOf, type Stage } from "./stages.ts";

const L: Record<string, Stage> = { I: "Improving", S: "Strong", W: "Weakening", X: "Weak" };
const raw = (s: string) => [...s].map(c => L[c]!);
const held = (s: string) => holdStages(raw(s)).stages.map(x => Object.keys(L).find(k => L[k] === x)).join("");
const days = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));

test("a stage is the sector's price against its own 10-day and 50-day average", () => {
  assert.equal(stageOf(100, 95, 105), "Improving");
  assert.equal(stageOf(100, 95, 90), "Strong");
  assert.equal(stageOf(100, 105, 90), "Weakening");
  assert.equal(stageOf(100, 105, 110), "Weak");
});

test("the EMA starts from a simple average", () => {
  const e = ema([1, 2, 3, 5], 3);
  assert.ok(Number.isNaN(e[1]!));
  assert.deepEqual(e.slice(2), [2, 3.5]);
});

test("a stage needs 3 days in a row, then counts from its first day", () => {
  assert.equal(held("IIISSIII"), "IIIIIIII");
  assert.equal(held("IIISSSII"), "IIISSSSS");
  assert.equal(held("IIISSWWSSS"), "IIIIIIISSS");
});

test("a newer stage that has not held yet is reported apart", () => {
  assert.deepEqual(holdStages(raw("IIISS")), { stages: raw("IIIII"), next: { stage: "Strong", days: 2 } });
  assert.equal(holdStages(raw("IIISSS")).next, null);
  assert.equal(holdStages(raw("IIISSI")).next, null);
});

test("past stages only change in the last 2 days when a day is added", () => {
  const s = raw("IISSSWXWWWSISSSXXIXXXIIISWSWSSS");
  for (let n = 4; n < s.length; n++) assert.deepEqual(holdStages(s.slice(0, n + 1)).stages.slice(0, n - 2), holdStages(s.slice(0, n)).stages.slice(0, n - 2));
});

test("the sector line averages the members that traded", () => {
  const d = days(3), a = new Map([[d[0]!, 100], [d[1]!, 110], [d[2]!, 110]]), b = new Map([[d[1]!, 50], [d[2]!, 60]]);
  const { line, from } = sectorLine([a, b], d);
  assert.equal(from, 0);
  assert.ok(Math.abs(line[1]! - 110) < 1e-9); // only a traded on both days
  assert.ok(Math.abs(line[2]! - 121) < 1e-9); // average of 0% and +20%
});

test("history becomes dated ranges with no gaps, and says where its start is unknown", () => {
  // up for 90 days, down for 40, up again for 25
  const d = days(155), p = new Map<string, number>(); let v = 100;
  d.forEach((x, i) => { v *= i < 90 ? 1.01 : i < 130 ? 0.99 : 1.01; p.set(x, v); });
  const { runs, next } = stageHistory(sectorLine([p], d), d);
  assert.deepEqual(runs.map(r => r.stage), ["Strong", "Weakening", "Weak", "Improving", "Strong"]);
  assert.deepEqual(runs.map(r => r.cut), [true, false, false, false, false]);
  assert.equal(runs[0]!.from, d[SLOW]);
  assert.equal(runs.at(-1)!.to, d.at(-1));
  for (let i = 1; i < runs.length; i++) assert.equal(d.indexOf(runs[i]!.from), d.indexOf(runs[i - 1]!.to) + 1);
  assert.equal(runs.reduce((a, r) => a + r.days, 0), d.length - SLOW);
  const weak = runs[2]!, before = d[d.indexOf(weak.from) - 1]!;
  assert.ok(Math.abs(weak.chg - (p.get(weak.to)! / p.get(before)! - 1) * 100) < 0.01);
  assert.equal(next, null);
});

test("a sector whose stocks listed under 50 days ago has no stages", () => {
  const d = days(120), young = new Map(d.slice(80).map(x => [x, 100]));
  assert.deepEqual(stageHistory(sectorLine([young], d), d), { runs: [], next: null });
  assert.deepEqual(stageHistory(sectorLine([], d), d), { runs: [], next: null });
});

test("SME stocks do not count in a sector's stages, unless it has nothing else", () => {
  const big = { sme: false, id: 1 }, unknown = { sme: undefined, id: 2 }, small = { sme: true, id: 3 };
  assert.deepEqual(stageMembers([big, small, unknown]), [big, unknown]);
  assert.deepEqual(stageMembers([small]), [small]);
  assert.deepEqual(stageMembers([]), []);
});

test("one rising SME stock does not hide a falling sector", () => {
  const dates = Array.from({ length: 90 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
  const path = (after: number) => new Map(dates.map((d, i) => [d, 100 * 1.005 ** Math.min(i, 60) * after ** Math.max(0, i - 60)]));
  const stocks = [{ sme: false, c: path(0.99) }, { sme: false, c: path(0.99) }, { sme: true, c: path(1.04) }];
  const now = (s: typeof stocks) => stageHistory(sectorLine(s.map(x => x.c), dates), dates).runs.at(-1)!.stage;
  assert.equal(now(stocks), "Strong");
  assert.equal(now(stageMembers(stocks)), "Weak");
});
