import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isKnownStock, sectorGroups } from "@/lib/stock-list";
import { fetchLiveQuote, fetchYahooChart } from "./market-data";
import { fetchZerodhaChart } from "@/lib/zerodha/chart";
import { BENCHMARK_SYMBOLS, DAILY_PERIODS, DATA_SOURCES, EXCHANGES, PERIODS, TIMEFRAMES, downFromHigh, fitPeriod, isIntraday, type DataSource, type Exchange, type Period, type StockChart, type Timeframe } from "./types";

// Short server cache so several tabs, or flipping back to a sector, do not
// re-download: 45 seconds for 1-min bars, 1 minute for other intraday bars, 10 minutes for daily.
const cache = new Map<string, { at: number; data: StockChart }>();
const ttl = (tf: Timeframe) => (tf === "1m" ? 45_000 : isIntraday(tf) ? 60_000 : 600_000);
async function getChart(sym: string, exchange: Exchange, tf: Timeframe, period: Period, refresh = false, source: DataSource = "yahoo") {
  const key = `${source}|${sym}|${exchange}|${tf}|${period}`, hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.at < ttl(tf)) return hit.data;
  const chart = source === "zerodha" ? await fetchZerodhaChart(sym, exchange, tf, period) : await fetchYahooChart(sym, exchange, tf, period);
  cache.set(key, { at: Date.now(), data: chart });
  if (cache.size > 4000) cache.delete(cache.keys().next().value!);
  return chart;
}
const symbol = z.string().trim().min(1).max(25).regex(/^[A-Z0-9.&^-]+$/);

export const listSectors = createServerFn({ method: "GET" }).handler(async () => sectorGroups());

export const loadStockChart = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; exchange?: string; timeframe?: string; period?: string; refresh?: boolean; source?: string }) =>
    z.object({ symbol, exchange: z.enum(EXCHANGES).default("NSE"), timeframe: z.enum(TIMEFRAMES).default("5m"), period: z.enum(PERIODS).default("1S"), refresh: z.boolean().default(false), source: z.enum(DATA_SOURCES).default("yahoo") }).parse(input))
  .handler(async ({ data }) => {
    if (!isKnownStock(data.symbol) && !data.symbol.startsWith("^") && !BENCHMARK_SYMBOLS.has(data.symbol)) throw new Error(`${data.symbol} is not in the stock list`);
    return getChart(data.symbol, data.exchange, data.timeframe, fitPeriod(data.timeframe, data.period), data.refresh, data.source);
  });

// The exchange's own quote for one stock (used by the Focus view's quote panel).
export const loadLiveQuote = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; exchange?: string; source?: string }) => z.object({ symbol, exchange: z.enum(EXCHANGES).default("NSE"), source: z.enum(DATA_SOURCES).default("yahoo") }).parse(input))
  .handler(async ({ data }) => {
    if (!isKnownStock(data.symbol)) throw new Error(`${data.symbol} is not in the stock list`);
    const base = await getChart(data.symbol, data.exchange, "5m", "1S", false, data.source);
    // Use the exchange that actually served the bars (it may have fallen back to the other one).
    // Exchange APIs want the bare symbol ("SCAGRO", not "SCAGRO.BO").
    return fetchLiveQuote(data.symbol.replace(/\.(NS|BO)$/, ""), base.exchange, base.quote);
  });

/** Per-stock figures for the Sector overview page. */
export type StockStat = { symbol: string; chg: number | null; day: number | null; off52: number | null };

// Daily period change and today's change for up to 50 stocks per call (the page
// sends batches). Uses the same cache as the charts, so opening a sector after is instant.
export const loadSectorStats = createServerFn({ method: "POST" })
  .inputValidator((input: { symbols: string[]; exchange?: string; period?: string; source?: string }) =>
    z.object({ symbols: z.array(symbol).min(1).max(50), exchange: z.enum(EXCHANGES).default("NSE"), period: z.enum(DAILY_PERIODS).default("1Y"), source: z.enum(DATA_SOURCES).default("yahoo") }).parse(input))
  .handler(async ({ data }) => {
    const todo = data.symbols.filter(isKnownStock);
    const out: StockStat[] = [];
    let next = 0;
    const worker = async () => {
      while (next < todo.length) {
        const sym = todo[next++]!;
        try {
          const c = await getChart(sym, data.exchange, "1d", data.period, false, data.source);
          out.push({ symbol: sym, chg: c.periodChangePct, day: c.quote.changePct, off52: downFromHigh(c.quote.price, c.quote.high52) });
        } catch {
          out.push({ symbol: sym, chg: null, day: null, off52: null });
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker)); // 8 Yahoo requests at a time
    return out;
  });
