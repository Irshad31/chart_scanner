/// <reference types="node" />
// Run: node --test src/lib/volume-spikes/rows.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { RawStock } from "../base-scanner/types.ts";
import { buildScan } from "./rows.ts";

const ist = (date: string) => Date.parse(`${date.replace(" ", "T")}:00+05:30`);
const pad = (n: number) => String(n).padStart(2, "0");
// 21 15-min bars from 09:15: 20 × 100, then 400 at 14:15.
const candles = Array.from({ length: 21 }, (_, i) => {
  const m = 9 * 60 + 15 + i * 15;
  return { date: `2026-12-18 ${pad(Math.floor(m / 60))}:${pad(m % 60)}`, open: 100, high: 101, low: 99, close: 100, volume: i === 20 ? 400 : 100 };
});
const stock: RawStock = { symbol: "ABC", name: "Abc Ltd", sector: "Tech", candles };
const info = new Map([["ABC", { marketCapCr: 1234, pe: 20 }]]);

test("a candle still forming when the data was downloaded is not checked", () => {
  const scan = buildScan([stock], "15m", { multiple: 3, lastN: 1, downloadedAt: ist("2026-12-18 14:29") }, info);
  assert.equal(scan.rows.length, 0);
  assert.equal(scan.asOf, "2026-12-18 14:00");
});

test("a candle finished at download time is flagged, with market cap and P/E", () => {
  const scan = buildScan([stock], "15m", { multiple: 3, lastN: 1, downloadedAt: ist("2026-12-18 14:30") }, info);
  assert.equal(scan.rows.length, 1);
  assert.equal(scan.rows[0]!.ratio, 4);
  assert.equal(scan.rows[0]!.marketCapCr, 1234);
  assert.equal(scan.rows[0]!.pe, 20);
  assert.equal(scan.asOf, "2026-12-18 14:15");
});

test("1D includes today's live candle and reports it as the latest", () => {
  const days = Array.from({ length: 21 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, "0")} 09:15`, open: 100, high: 101, low: 99, close: 100, volume: i === 20 ? 300 : 100 }));
  const scan = buildScan([{ ...stock, candles: days }], "1d", { multiple: 2, lastN: 1, downloadedAt: ist("2026-11-21 12:00") }, info);
  assert.equal(scan.rows.length, 1);
  assert.equal(scan.rows[0]!.live, true);
  assert.equal(scan.asOf, "2026-11-21 09:15");
  assert.equal(scan.asOfLive, true);
});
