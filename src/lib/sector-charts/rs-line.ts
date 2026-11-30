import type { RsLine } from "@/components/sector-charts/CandleChart";
import type { Bar } from "./types";

const istDay = (t: number) => new Date((t + 5.5 * 3600) * 1000).toISOString().slice(0, 10);

/**
 * RS line for a chart: each bar's close ÷ the benchmark's close at the same time (or its
 * latest bar before it). `highs`: days (YYYY-MM-DD) of new 52-week RS highs, shown as dots
 * on daily charts only.
 */
export function buildRsLine(bars: Bar[] | undefined, benchBars: Bar[] | undefined, highs: string[] | undefined, daily: boolean, bench: string): RsLine | null {
  if (!bars?.length || !benchBars?.length) return null;
  let j = 0;
  const values = bars.map(b => {
    while (j + 1 < benchBars.length && benchBars[j + 1]!.t <= b.t) j++;
    const ic = benchBars[j]!.t <= b.t ? benchBars[j]!.c : null;
    return ic ? b.c / ic : null;
  });
  let dots: Set<number> | undefined;
  if (daily && highs?.length) {
    const want = new Set(highs);
    dots = new Set(bars.flatMap((b, i) => (want.has(istDay(b.t)) ? [i] : [])));
  }
  return { values, dots, bench };
}
