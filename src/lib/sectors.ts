import type { Setup, StockSummary } from "@/lib/intraday/types";

export type Period = "today" | "hour";
export type SectorRow = { sector: string; stocks: number; avg: number; up: number; down: number; setups: number; best: string; worst: string };

export const fmt = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;

// Equal-weighted average % change of each sector's stocks, best first.
export function sectorRows(stocks: StockSummary[], setups: Setup[], period: Period): SectorRow[] {
  const setupCount = new Map<string, number>();
  for (const s of setups) setupCount.set(s.sector || "Other", (setupCount.get(s.sector || "Other") ?? 0) + 1);
  const groups = new Map<string, StockSummary[]>();
  for (const s of stocks) { const k = s.sector || "Other"; const g = groups.get(k); if (g) g.push(s); else groups.set(k, [s]); }
  return [...groups.entries()].map(([sector, g]) => {
    const vals = g.map(s => ({ symbol: s.symbol, v: period === "today" ? s.changePct : s.hourChangePct })).sort((a, b) => b.v - a.v);
    return {
      sector, stocks: g.length, avg: vals.reduce((a, x) => a + x.v, 0) / vals.length,
      up: vals.filter(x => x.v > 0).length, down: vals.filter(x => x.v < 0).length,
      setups: setupCount.get(sector) ?? 0, best: vals[0]?.symbol ?? "", worst: vals.at(-1)?.symbol ?? "",
    };
  }).sort((a, b) => b.avg - a.avg);
}

