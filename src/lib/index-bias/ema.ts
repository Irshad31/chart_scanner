// EMA 10 vs EMA 21 on the NIFTY 500 index's 5-minute closes: which side the market favours.
// Pure, no I/O. Standard EMA (k = 2 / (n + 1)), seeded with the first close and run straight
// through the session breaks, as most charting tools do.

export type Bias = "long" | "short";
export type BiasResult = {
  bias: Bias; ema10: number; ema21: number; close: number; at: string;
  /** Time of the bar where EMA 10 last crossed EMA 21 (start of the current bias), if in the data. */
  since: string | null;
  bars: number;
};

export function ema(values: number[], n: number): number[] {
  const k = 2 / (n + 1), out: number[] = [];
  values.forEach((v, i) => out.push(i ? v * k + out[i - 1]! * (1 - k) : v));
  return out;
}

/** bars: ascending { date: "YYYY-MM-DD HH:MM", close }. Needs a few dozen bars for EMA 21 to settle; null without any. */
export function indexBias(bars: Array<{ date: string; close: number }>): BiasResult | null {
  if (bars.length < 2) return null;
  const closes = bars.map(b => b.close), f = ema(closes, 10), s = ema(closes, 21), last = bars.length - 1;
  const side = (i: number): Bias => (f[i]! > s[i]! ? "long" : "short"), bias = side(last);
  let since: string | null = null;
  for (let i = last; i > 21; i--) if (side(i - 1) !== bias) { since = bars[i]!.date; break; }
  const r = (x: number) => +x.toFixed(2);
  return { bias, ema10: r(f[last]!), ema21: r(s[last]!), close: r(closes[last]!), at: bars[last]!.date, since, bars: bars.length };
}
