/// <reference types="node" />
// Run: node --test src/lib/theme-signals/signals.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { improving, themeSignals, yoy, type DailyBar, type StockInput } from "./signals.ts";

// 9 consecutive quarter-ends; YoY for index i compares with index i - 4.
const DATES = ["2024-09-30", "2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"];
/** Quarters where the listed indexes grew 20% YoY (sales and profit); the rest flat at 100. */
const quarters = (up: number[], count = 9) => DATES.slice(0, count).map((q, i) => ({ q, sales: up.includes(i) ? 120 : 100, pat: up.includes(i) ? 120 : 100 }));
const flatBars = (n: number): DailyBar[] => Array.from({ length: n }, () => ({ c: 100, h: 100, v: 1000 }));
/** n bars flat at 100, then the last `k` bars climb evenly to `to`. */
const climb = (n: number, k: number, to: number): DailyBar[] =>
  Array.from({ length: n }, (_, i) => { const c = i < n - k ? 100 : 100 + ((to - 100) * (i - (n - k) + 1)) / k; return { c, h: c, v: 1000 }; });
const stock = (symbol: string, sector: string, over: Partial<StockInput> = {}): StockInput => {
  const bars = over.bars === undefined ? flatBars(100) : over.bars;
  return {
    symbol, name: symbol, sector, quarters: [], latestSalesYoY: null, latestPatYoY: null, bars,
    price: bars?.at(-1)?.c ?? null, high52: bars ? Math.max(...bars.map(b => b.h)) : null, ...over,
  };
};
const IDX = { r1w: 0, r1m: 0, r3m: 0 };

test("yoy: growth in %, null without a positive base", () => {
  assert.equal(yoy(110, 100), 10);
  assert.equal(yoy(5, 0), null);
  assert.equal(yoy(5, -2), null);
  assert.equal(yoy(null, 100), null);
});

test("improving: sales and profit both up 15%+, or a loss turning into a profit", () => {
  assert.equal(improving(20, 5, -3, null), true);
  assert.equal(improving(20, -1, -3, null), false);
  assert.equal(improving(14, 50, 10, 400), false);
  assert.equal(improving(null, 50, 10, 400), null);
});

test("earnings pass: 3 of 4 improving in the latest quarter, up from 1 of 4", () => {
  const t = themeSignals([
    stock("A", "X", { quarters: quarters([7, 8]) }), stock("B", "X", { quarters: quarters([8]) }),
    stock("C", "X", { quarters: quarters([8]) }), stock("D", "X", { quarters: quarters([]) }),
  ], IDX)[0]!;
  assert.equal(t.earnings.history, true);
  assert.deepEqual(t.earnings.byQuarter.at(-1), { q: DATES[8], hit: 3, of: 4 });
  assert.equal(t.earnings.byQuarter.length, 4);
  assert.equal(t.earnings.quarter, DATES[8]);
  assert.equal(t.earnings.pass, true);
});

test("earnings: a quarter only 2 stocks have reported is not judged; the quarter before is", () => {
  const latestPartial = (bc: number[]) => themeSignals([
    stock("A", "X", { quarters: quarters([7, 8]) }), stock("B", "X", { quarters: quarters([...bc, 8]) }),
    stock("C", "X", { quarters: quarters(bc, 8) }), stock("D", "X", { quarters: quarters([], 8) }),
  ], IDX)[0]!;
  const weak = latestPartial([]); // previous quarter: 1 of 4
  assert.deepEqual(weak.earnings.byQuarter.at(-1), { q: DATES[8], hit: 2, of: 2 });
  assert.equal(weak.earnings.quarter, DATES[7]);
  assert.equal(weak.earnings.pass, false);
  const strong = latestPartial([7]); // previous quarter: 3 of 4, the one before: 0 of 4
  assert.equal(strong.earnings.quarter, DATES[7]);
  assert.equal(strong.earnings.pass, true);
});

test("earnings without quarterly history: uses the latest-quarter figures, never passes", () => {
  const t = themeSignals([
    stock("A", "X", { latestSalesYoY: 30, latestPatYoY: 40 }), stock("B", "X", { latestSalesYoY: 30, latestPatYoY: 40 }), stock("C", "X"),
  ], IDX)[0]!;
  assert.equal(t.earnings.history, false);
  assert.equal(t.earnings.pass, false);
  assert.deepEqual(t.earnings.byQuarter, []);
  assert.equal(t.earnings.hit, 2);
  assert.equal(t.members.find(m => m.symbol === "A")!.salesYoY, 30);
});

test("a stock with under 64 daily bars counts in the theme but not in the price clues", () => {
  const t = themeSignals([stock("A", "X"), stock("B", "X"), stock("C", "X", { bars: flatBars(30) }), stock("D", "X", { bars: null })], IDX)[0]!;
  assert.equal(t.stocks, 4);
  assert.equal(t.nearHighs.of, 2);
  assert.equal(t.joining.of, 2);
});

test("near highs: within 10% of the high with a small 3-month gain", () => {
  const t = themeSignals([stock("A", "X"), stock("B", "X"), stock("C", "X", { bars: climb(100, 60, 160) })], IDX)[0]!;
  assert.equal(t.nearHighs.hit, 2); // C is at its high but up 60% in 3 months
  assert.equal(t.nearHighs.pass, true);
});

test("volume before price: 5-session volume 1.5x the yearly average while price stays flat", () => {
  const loud = flatBars(250).map((b, i) => (i >= 245 ? { ...b, v: 4000 } : b));
  const t = themeSignals([stock("A", "X", { bars: loud }), stock("B", "X"), stock("C", "X")], IDX)[0]!;
  assert.equal(t.volume.hit, 1);
  assert.equal(t.volume.pass, true); // 1 of 3 ≥ 30%
  assert.ok(t.members.find(m => m.symbol === "A")!.volX! > 3);
});

test("joining in: most stocks up over 5 sessions and the theme beats the index", () => {
  const theme = () => [stock("A", "X", { bars: climb(100, 5, 105) }), stock("B", "X", { bars: climb(100, 5, 105) }), stock("C", "X", { bars: climb(100, 5, 105) })];
  assert.equal(themeSignals(theme(), IDX)[0]!.joining.pass, true);
  assert.equal(themeSignals(theme(), { ...IDX, r1w: 50 })[0]!.joining.pass, false);
});

test("check the news: theme joining in while median sales growth is under 10%", () => {
  const up = (s: string, g: number) => stock(s, "X", { bars: climb(100, 5, 105), latestSalesYoY: g, latestPatYoY: g });
  assert.equal(themeSignals([up("A", 4), up("B", 4), up("C", 30)], IDX)[0]!.checkNews, true);
  assert.equal(themeSignals([up("A", 20), up("B", 20), up("C", 30)], IDX)[0]!.checkNews, false);
});

test("already running: 3M return 15+ points over the index, listed after the rest", () => {
  const ran = (s: string) => stock(s, "Ran", { bars: climb(100, 63, 140) });
  const out = themeSignals([ran("A"), ran("B"), ran("C"), stock("D", "Flat"), stock("E", "Flat"), stock("F", "Flat")], { r1w: 0, r1m: 0, r3m: 5 });
  assert.deepEqual(out.map(t => t.theme), ["Flat", "Ran"]);
  assert.equal(out[1]!.running, true);
  assert.equal(out[0]!.running, false);
});

test("themes under the minimum stock count are left out", () => {
  const two = [stock("A", "X"), stock("B", "X")];
  assert.equal(themeSignals(two, IDX).length, 0);
  assert.equal(themeSignals(two, IDX, 2).length, 1);
});
