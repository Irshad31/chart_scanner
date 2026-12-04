// Server-only: daily and intraday charts with a short shared cache, used by every
// page's server functions (kept out of *.functions.ts so client bundles never pull in
// the Yahoo/Zerodha clients).
import { fetchYahooChart } from "./market-data";
import { fetchZerodhaChart } from "@/lib/zerodha/chart";
import { isIntraday, type DataSource, type Exchange, type Period, type StockChart, type Timeframe } from "./types";


// Short server cache so several tabs, or flipping back to a sector, do not
// re-download: 45 seconds for 1-min bars, 1 minute for other intraday bars, 10 minutes for daily.
const cache = new Map<string, { at: number; data: StockChart }>();
const loading = new Map<string, Promise<StockChart>>(); // a chart asked for twice at once is downloaded once
const ttl = (tf: Timeframe) => (tf === "1m" ? 45_000 : isIntraday(tf) ? 60_000 : 600_000);
export async function getChart(sym: string, exchange: Exchange, tf: Timeframe, period: Period, refresh = false, source: DataSource = "yahoo") {
  const key = `${source}|${sym}|${exchange}|${tf}|${period}`, hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.at < ttl(tf)) return hit.data;
  const busy = loading.get(key);
  if (busy) return busy;
  const job = source === "zerodha" ? fetchZerodhaChart(sym, exchange, tf, period) : fetchYahooChart(sym, exchange, tf, period);
  loading.set(key, job);
  const chart = await job.finally(() => loading.delete(key));
  cache.set(key, { at: Date.now(), data: chart });
  if (cache.size > 4000) cache.delete(cache.keys().next().value!);
  return chart;
}
