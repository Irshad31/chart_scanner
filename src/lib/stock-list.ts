// The stock list (src/data/nse-stocks.csv: symbol,name,sector[,extra columns]),
// shared by the Sector charts and Sector overview pages. The "Sync from
// Screener" button rewrites the file and swaps the list in with setStocks(), so
// the running server uses it at once.
import stockCsv from "@/data/nse-stocks.csv?raw";
import type { StockInfo, StockSource } from "@/lib/stock-types";

// Split one CSV line, honouring quoted fields such as "Gems, Jewellery And Watches".
export function csvFields(line: string) {
  const out: string[] = []; let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted; }
    else if (ch === "," && !quoted) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  return [...out, cur];
}

/**
 * Columns: symbol, name, sector, then (after a Screener sync) fundamentals found by
 * their header names: marketCapCr, pe, salesQtrVarPct, profitQtrVarPct, upcomingResult, sme.
 */
export function parseStockCsv(text: string): StockSource[] {
  const [head = "", ...lines] = text.trim().split(/\r?\n/);
  const cols = csvFields(head).map(h => h.trim());
  const at = (f: string[], name: string) => { const i = cols.indexOf(name); return i < 0 ? undefined : f[i]?.trim(); };
  const n = (v: string | undefined) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const hasInfo = cols.includes("marketCapCr");
  return lines.map(line => {
    const f = csvFields(line.trim());
    const [symbol = "", name = "", sector = ""] = f;
    const info: StockInfo | undefined = hasInfo ? {
      marketCapCr: n(at(f, "marketCapCr")), pe: n(at(f, "pe")), salesQtrVarPct: n(at(f, "salesQtrVarPct")), profitQtrVarPct: n(at(f, "profitQtrVarPct")),
      upcomingResult: at(f, "upcomingResult") ?? "", sme: at(f, "sme") === "YES",
    } : undefined;
    // Older syncs saved "M&M" as "M&AMP;M".
    return { symbol: symbol.trim().replace(/&AMP;/gi, "&"), name: name.trim(), sector: sector.trim() || "Other", info };
  }).filter(s => s.symbol);
}

let stocks: StockSource[] = parseStockCsv(stockCsv);
let version = 0;
let known = new Set(stocks.map(s => s.symbol));

export const getStocks = () => stocks;
/** Changes whenever the list is replaced, so caches keyed on it can reset. */
export const stocksVersion = () => version;
export const isKnownStock = (symbol: string) => known.has(symbol);
/** Swap in a new list (after a Screener sync) without restarting the server. */
export function setStocks(list: StockSource[]) {
  stocks = list;
  known = new Set(list.map(s => s.symbol));
  version++;
}

export type SectorGroup = { sector: string; stocks: Array<{ symbol: string; name: string; info?: StockInfo | undefined }> };

// Every sector with its stocks, sectors A–Z and stocks A–Z inside each.
export function sectorGroups(list: StockSource[] = stocks): SectorGroup[] {
  const map = new Map<string, SectorGroup>();
  for (const s of list) {
    const g = map.get(s.sector) ?? { sector: s.sector, stocks: [] };
    g.stocks.push({ symbol: s.symbol, name: s.name, info: s.info });
    map.set(s.sector, g);
  }
  return [...map.values()]
    .map(g => ({ ...g, stocks: g.stocks.sort((a, b) => a.symbol.localeCompare(b.symbol)) }))
    .sort((a, b) => a.sector.localeCompare(b.sector));
}
