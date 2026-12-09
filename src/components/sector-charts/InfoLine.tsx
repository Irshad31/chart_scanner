import type { StockInfo } from "@/lib/stock-types";

const pct = (v: number, d = 1) => `${v > 0 ? "+" : ""}${v.toFixed(d)}%`;
const tone = (v: number) => (v >= 0 ? "text-positive" : "text-failed");
/** ₹ crore, shortened past 1 lakh crore: "₹734 Cr", "₹18.6L Cr". */
/** P/E as Screener shows it: "45.1"; "–" when there is none (a loss-maker). */
export const peText = (v: number | null | undefined) => (v == null ? "–" : v.toFixed(1));
export const capCr = (v: number | null | undefined) =>
  v == null ? "–" : v >= 1e5 ? `₹${(v / 1e5).toFixed(1)}L Cr` : `₹${Math.round(v).toLocaleString("en-IN")} Cr`;

/** Screener fundamentals under a stock name: MCap, P/E, quarterly Sales and PAT growth, result date, SME (only after a Screener sync). */
export function InfoLine({ info, className }: { info?: StockInfo | undefined; className?: string }) {
  if (!info) return null;
  const g = (v: number | null) => (v == null ? <span>–</span> : <span className={tone(v)}>{pct(v)}</span>);
  return (
    <span className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-muted-foreground ${className ?? ""}`}>
      <span title="Market capitalisation (Screener)">MCap {capCr(info.marketCapCr)}</span>
      <span title="Price / earnings (Screener); – for a loss-maker">P/E {peText(info.pe)}</span>
      <span title="Quarterly sales vs the same quarter last year (Screener)">Sales {g(info.salesQtrVarPct)}</span>
      <span title="Quarterly net profit (PAT) vs the same quarter last year (Screener)">PAT {g(info.profitQtrVarPct)}</span>
      {info.upcomingResult && <span className="text-watch" title="Upcoming result date (Screener)">Result {info.upcomingResult}</span>}
      {info.sme && <span className="rounded bg-muted px-1" title="Listed on the SME platform">SME</span>}
    </span>
  );
}
