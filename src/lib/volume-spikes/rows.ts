// Turn downloaded candles into the Volume spikes table. Pure, so `node --test` can run it.
import type { RawStock } from "../base-scanner/types.ts";
import { findSpike, finishedEnd, onGrid, type Spike, type VolTf } from "./detect.ts";

export type SpikeRow = Spike & { symbol: string; name: string; sector: string; marketCapCr: number | null; pe: number | null };
type Fundamentals = { marketCapCr: number | null; pe: number | null } | undefined;

/**
 * `downloadedAt`: when the candles were fetched (not "now"). A candle that was still
 * forming then has only part of its volume, even if it has closed since (cached data).
 */
export function buildScan(stocks: RawStock[], tf: VolTf, opts: { multiple: number; lastN: number; downloadedAt: number }, info: Map<string, Fundamentals>): { rows: SpikeRow[]; asOf: string; asOfLive: boolean } {
  // Daily: today's candle counts while it forms (the 1D tab would otherwise show yesterday until 15:30).
  const includeLive = tf === "1d";
  let asOf = "", asOfLive = false;
  const rows: SpikeRow[] = [];
  for (const raw of stocks) {
    const s = { ...raw, candles: onGrid(raw.candles, tf) };
    const done = finishedEnd(s.candles, tf, opts.downloadedAt), end = includeLive ? s.candles.length : done;
    const last = s.candles[end - 1]?.date ?? "";
    if (last > asOf) { asOf = last; asOfLive = end > done; }
    const spike = findSpike(s.candles, tf, { multiple: opts.multiple, lastN: opts.lastN, nowMs: opts.downloadedAt, includeLive });
    if (!spike) continue;
    const i = info.get(s.symbol);
    rows.push({ ...spike, symbol: s.symbol, name: s.name, sector: s.sector, marketCapCr: i?.marketCapCr ?? null, pe: i?.pe ?? null });
  }
  rows.sort((a, b) => b.ratio - a.ratio);
  return { rows, asOf, asOfLive };
}
