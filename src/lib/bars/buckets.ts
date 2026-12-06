// Shared time bucketing for the VCP and Breakout Base scanners: bars grouped into tf-minute
// buckets aligned to the 09:15 open, never spanning two days. O = first open, H = max,
// L = min, C = last close, V = sum. Both specs require identical buckets.
export type Bar = [ts: number, open: number, high: number, low: number, close: number, volume: number];
export type Bucket = { ts: number; o: number; h: number; l: number; c: number; v: number; day: number; slot: number };
export type BucketCfg = { tzOffsetSec: number; sessionStartSec: number; sessionEndSec?: number };

/** Bars (ts = bar open, UTC seconds, ascending) to tf-minute buckets. With sessionEndSec, bars outside the regular session are dropped. */
export function bucketBars(bars: Bar[], tf: number, cfg: BucketCfg): Bucket[] {
  const OFF = cfg.tzOffsetSec, SOD = cfg.sessionStartSec, EOD = cfg.sessionEndSec;
  const out: Bucket[] = []; let cur: Bucket | null = null, key: number | null = null;
  for (const b of bars) {
    const day = Math.floor((b[0] + OFF) / 86400), sod = b[0] + OFF - day * 86400;
    if (EOD != null && (sod < SOD || sod >= EOD)) continue;
    const slot = Math.floor((sod - SOD) / (tf * 60)), k = day * 100000 + slot;
    if (k !== key) {
      if (cur) out.push(cur);
      key = k;
      cur = { ts: day * 86400 - OFF + SOD + slot * tf * 60, o: b[1], h: b[2], l: b[3], c: b[4], v: b[5], day, slot };
    } else if (cur) { cur.h = Math.max(cur.h, b[2]); cur.l = Math.min(cur.l, b[3]); cur.c = b[4]; cur.v += b[5]; }
  }
  if (cur) out.push(cur);
  return out;
}
