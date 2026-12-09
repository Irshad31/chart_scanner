// Types for the stock list (src/data/nse-stocks.csv).

/** Fundamentals saved by "Sync from Screener" (absent for a list that was not synced). */
export type StockInfo = {
  marketCapCr: number | null; // market cap, ₹ crore
  pe: number | null; // price / earnings (Screener); null for loss-makers or a list synced before P/E was saved
  salesQtrVarPct: number | null; // quarterly sales vs the same quarter a year ago, %
  profitQtrVarPct: number | null; // quarterly net profit (PAT) vs a year ago, %
  upcomingResult: string; // e.g. "12 Dec 2026", "" if none announced
  sme: boolean;
};
export type StockSource = { symbol: string; name: string; sector: string; info?: StockInfo | undefined };
