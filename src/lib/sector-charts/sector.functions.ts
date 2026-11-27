import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isKnownStock, sectorGroups } from "@/lib/stock-list";
import { fetchLiveQuote, fetchYahooChart } from "./market-data";
import { BENCHMARK_SYMBOLS, EXCHANGES, PERIODS, TIMEFRAMES, fitPeriod, isIntraday, type Exchange, type Period, type StockChart, type Timeframe } from "./types";

// Short server cache so several tabs, or flipping back to a sector, do not
// re-download: 45 seconds for 1-min bars, 1 minute for other intraday bars, 10 minutes for daily.
const cache = new Map<string, { at: number; data: StockChart }>();
const ttl = (tf: Timeframe) => (tf === "1m" ? 45_000 : isIntraday(tf) ? 60_000 : 600_000);
async function getChart(sym: string, exchange: Exchange, tf: Timeframe, period: Period, refresh = false) {
  const key = `${sym}|${exchange}|${tf}|${period}`, hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.at < ttl(tf)) return hit.data;
  const chart = await fetchYahooChart(sym, exchange, tf, period);
  cache.set(key, { at: Date.now(), data: chart });
  if (cache.size > 4000) cache.delete(cache.keys().next().value!);
  return chart;
}
const symbol = z.string().trim().min(1).max(25).regex(/^[A-Z0-9.&^-]+$/);

export const listSectors = createServerFn({ method: "GET" }).handler(async () => sectorGroups());

export const loadStockChart = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; exchange?: string; timeframe?: string; period?: string; refresh?: boolean }) =>
    z.object({ symbol, exchange: z.enum(EXCHANGES).default("NSE"), timeframe: z.enum(TIMEFRAMES).default("5m"), period: z.enum(PERIODS).default("1S"), refresh: z.boolean().default(false) }).parse(input))
  .handler(async ({ data }) => {
    if (!isKnownStock(data.symbol) && !data.symbol.startsWith("^") && !BENCHMARK_SYMBOLS.has(data.symbol)) throw new Error(`${data.symbol} is not in the stock list`);
    return getChart(data.symbol, data.exchange, data.timeframe, fitPeriod(data.timeframe, data.period), data.refresh);
  });

// The exchange's own quote for one stock (used by the Focus view's quote panel).
export const loadLiveQuote = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; exchange?: string }) => z.object({ symbol, exchange: z.enum(EXCHANGES).default("NSE") }).parse(input))
  .handler(async ({ data }) => {
    if (!isKnownStock(data.symbol)) throw new Error(`${data.symbol} is not in the stock list`);
    const base = await getChart(data.symbol, data.exchange, "5m", "1S");
    // Use the exchange that actually served the bars (it may have fallen back to the other one).
    // Exchange APIs want the bare symbol ("SCAGRO", not "SCAGRO.BO").
    return fetchLiveQuote(data.symbol.replace(/.(NS|BO)$/, ""), base.exchange, base.quote);
  });
