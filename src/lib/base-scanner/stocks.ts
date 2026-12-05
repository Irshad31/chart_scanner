// The stocks the Base scanner scans: the shared list (rewritten by Sync from Screener) plus
// src/data/extra-stocks.csv (symbol,name,sector), which the sync never touches. Add a row
// there for any NSE stock you want scanned that the Screener list leaves out.
import extraCsv from "@/data/extra-stocks.csv?raw";
import { getStocks, parseStockCsv } from "@/lib/stock-list";
import type { StockSource } from "@/lib/stock-types";

const EXTRA: StockSource[] = parseStockCsv(extraCsv);

export function scannerStocks(): StockSource[] {
  const list = getStocks(), have = new Set(list.map(s => s.symbol));
  return [...list, ...EXTRA.filter(s => !have.has(s.symbol))];
}
