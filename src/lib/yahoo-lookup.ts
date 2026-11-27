// Finds the Yahoo Finance ticker of an Indian stock when the plain "SYMBOL.NS" /
// "SYMBOL.BO" guess has no data (server-side only). Examples: NSE SME scrips are
// listed as "SYMBOL-SM.NS", trade-to-trade ones as "SYMBOL-BE.NS".
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const found = new Map<string, string[]>();

type SearchResult = { quotes?: Array<{ symbol?: string; quoteType?: string; exchange?: string }> };

/** Yahoo tickers on NSE/BSE whose base symbol matches, NSE first (or BSE first when preferred). */
export async function searchIndianTickers(symbol: string, prefer: "NSE" | "BSE" = "NSE"): Promise<string[]> {
  const key = `${symbol}|${prefer}`;
  if (found.has(key)) return found.get(key)!;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  let tickers: string[] = [];
  try {
    const res = await fetch(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=10&newsCount=0`, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: ctrl.signal });
    if (!res.ok) return [];
    const want = symbol.toUpperCase();
    tickers = (((await res.json()) as SearchResult).quotes ?? [])
      .filter(q => q.quoteType === "EQUITY" && q.symbol && /\.(NS|BO)$/.test(q.symbol))
      .map(q => q.symbol!)
      // "APSISAERO-SM.NS" → base "APSISAERO"
      .filter(t => t.toUpperCase().replace(/\.(NS|BO)$/, "").replace(/-[A-Z0-9]{1,3}$/, "") === want)
      .sort((a, b) => Number(a.endsWith(prefer === "BSE" ? ".NS" : ".BO")) - Number(b.endsWith(prefer === "BSE" ? ".NS" : ".BO")));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
  found.set(key, tickers);
  return tickers;
}
