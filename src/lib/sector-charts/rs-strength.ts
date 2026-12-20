/** Rules for "relatively strong" periods (green zones on daily charts). */
export const RS_MA = 50; // RS line vs its 50-session average
export const RS_SLOPE = 10; // ...and that average higher than 10 sessions earlier
export const RS_MIN_RUN = 10; // shorter periods are dropped
export const RS_MERGE_GAP = 5; // runs this close together (sessions) are joined
export const RS_MIN_EDGE = 2; // % the stock must beat the benchmark by over the period (unless still running)

/** One period of relative strength: first and last day (YYYY-MM-DD, IST) and how far the stock beat the benchmark over it (%). */
export type RsStrong = { from: string; to: string; pct: number };

/**
 * Periods when the RS line (stock ÷ benchmark) was strong: above its 50-session average while
 * that average was rising. `days` and `rs` line up (one per session); a null RS (no benchmark
 * bar that day) is skipped. Needs about 60 sessions before the first period can start.
 */
export function rsStrongRanges(days: string[], rs: Array<number | null>): RsStrong[] {
  const d: string[] = [], v: number[] = [];
  rs.forEach((x, i) => { if (x != null && Number.isFinite(x) && x > 0) { d.push(days[i]!); v.push(x); } });
  const n = v.length;
  if (n < RS_MA + RS_SLOPE) return [];
  // rolling 50-session average
  const ma: Array<number | null> = new Array(n).fill(null);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += v[i]!;
    if (i >= RS_MA) sum -= v[i - RS_MA]!;
    if (i >= RS_MA - 1) ma[i] = sum / RS_MA;
  }
  const strong = v.map((x, i) => {
    const m = ma[i], p = i >= RS_SLOPE ? ma[i - RS_SLOPE] : null;
    return m != null && p != null && x > m && m > p;
  });
  // runs of strong sessions, joined across short gaps
  const runs: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    if (i < n && strong[i]) { if (start < 0) start = i; continue; }
    if (start >= 0) {
      const prev = runs[runs.length - 1];
      if (prev && start - prev[1] - 1 <= RS_MERGE_GAP) prev[1] = i - 1;
      else runs.push([start, i - 1]);
      start = -1;
    }
  }
  return runs
    .filter(([a, z]) => z - a + 1 >= RS_MIN_RUN)
    .map(([a, z]) => ({ a, z, pct: Math.round((v[z]! / v[a]! - 1) * 1000) / 10 }))
    .filter(r => r.pct >= RS_MIN_EDGE || r.z === n - 1)
    .map(r => ({ from: d[r.a]!, to: d[r.z]!, pct: r.pct }));
}
