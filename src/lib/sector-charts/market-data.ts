// Market data for the Sector Charts screen (server-side only).
//
// - Bars: Yahoo Finance chart API. NSE stocks use the ".NS" suffix, BSE stocks ".BO".
// - Live quote: NSE's own quote API (www.nseindia.com) for NSE stocks and BSE's
//   own API (api.bseindia.com) for BSE stocks, each falling back to the quote
//   Yahoo returns with the bars. Both exchanges sit behind Akamai and may refuse
//   requests from cloud servers; from a home or office connection they usually work.
import type { Bar, Exchange, Period, Quote, StockChart, Timeframe } from "./types";
import { EMA_PERIODS, PERIOD_SPAN, YAHOO_FETCH, isIntraday } from "./types";
import { searchIndianTickers } from "@/lib/yahoo-lookup";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const IST_OFFSET_S = 5.5 * 3600;
const SESSION_OPEN = 9 * 60 + 15, SESSION_CLOSE = 15 * 60 + 30;
const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v.replace(/,/g, ""))) ? Number(v.replace(/,/g, "")) : null);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctrl.signal }); } finally { clearTimeout(timer); }
}

// ---------------------------------------------------------------- Yahoo

// "RELIANCE" → "RELIANCE.NS" / "RELIANCE.BO"; indices and suffixed tickers are kept.
export const yahooTicker = (symbol: string, exchange: Exchange) =>
  symbol.startsWith("^") || symbol.includes(".") ? symbol : `${symbol}.${exchange === "BSE" ? "BO" : "NS"}`;

type YahooMeta = Partial<Record<"regularMarketPrice" | "chartPreviousClose" | "previousClose" | "regularMarketDayHigh" | "regularMarketDayLow" | "fiftyTwoWeekHigh" | "fiftyTwoWeekLow" | "regularMarketVolume" | "regularMarketTime", number>>;
type YahooQuote = Partial<Record<"open" | "high" | "low" | "close" | "volume", Array<number | null>>>;
type YahooChart = {
  chart?: {
    error?: { description?: string } | null;
    result?: Array<{
      meta?: YahooMeta;
      timestamp?: number[];
      indicators?: { quote?: YahooQuote[] };
    }>;
  };
};

const YAHOO_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];

async function yahooChartJson(ticker: string, tf: Timeframe): Promise<YahooChart> {
  const r = YAHOO_FETCH[tf], interval = tf;
  let lastError = "Yahoo Finance did not answer";
  for (let attempt = 0; attempt < 3; attempt++) {
    const host = YAHOO_HOSTS[attempt % YAHOO_HOSTS.length];
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(ticker)}?range=${r}&interval=${interval}&includePrePost=false`;
    try {
      const res = await fetchWithTimeout(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
      if (res.status === 429) { lastError = "Yahoo Finance is rate-limiting requests"; await sleep(600 * (attempt + 1)); continue; }
      if (res.status === 404) throw new Error(`${ticker} is not listed on Yahoo Finance`);
      if (!res.ok) { lastError = `Yahoo Finance returned ${res.status}`; continue; }
      return (await res.json()) as YahooChart;
    } catch (e) {
      if (e instanceof Error && e.message.includes("not listed")) throw e;
      lastError = e instanceof Error && e.name === "AbortError" ? "Yahoo Finance timed out" : lastError;
    }
  }
  throw new Error(lastError);
}

function minutesIst(t: number) {
  const d = new Date((t + IST_OFFSET_S) * 1000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

// EMA of the close, seeded with the simple average of the first `period` closes.
function ema(closes: number[], period: number): Array<number | null> {
  const k = 2 / (period + 1), out: Array<number | null> = [];
  let prev: number | null = null, sum = 0;
  closes.forEach((c, i) => {
    if (prev == null) { sum += c; if (i === period - 1) prev = sum / period; out.push(prev); return; }
    prev = c * k + prev * (1 - k); out.push(prev);
  });
  return out.map(v => (v == null ? null : round2(v)));
}

const istDay = (t: number) => new Date((t + IST_OFFSET_S) * 1000).toISOString().slice(0, 10);

// Index of the first bar inside the visible window.
function windowStart(bars: Array<{ t: number }>, tf: Timeframe, period: Period) {
  const span = PERIOD_SPAN[period];
  if (isIntraday(tf)) {
    const days = [...new Set(bars.map(b => istDay(b.t)))];
    const first = days[Math.max(0, days.length - span)];
    return bars.findIndex(b => istDay(b.t) === first);
  }
  const last = new Date(bars.at(-1)!.t * 1000);
  last.setUTCMonth(last.getUTCMonth() - span);
  const cut = last.getTime() / 1000;
  const i = bars.findIndex(b => b.t > cut);
  return i < 0 ? 0 : i;
}

// Symbol → the Yahoo ticker that last worked when the plain guess did not, so the
// fallback chain runs once per stock.
const resolvedTicker = new Map<string, string>();
const isMissing = (e: unknown) => e instanceof Error && /not listed|No data|No \S+ bars|delisted|not found/i.test(e.message);
const exchangeOf = (ticker: string): Exchange => (ticker.endsWith(".BO") ? "BSE" : "NSE");

/**
 * Bars for a stock on the chosen exchange. If Yahoo has no data for it there,
 * try the other exchange (".NS" ⇄ ".BO"), then whatever ticker Yahoo's search
 * lists for the symbol (e.g. NSE SME stocks are "SYMBOL-SM.NS"). The returned
 * `exchange`/`ticker` say which one answered.
 */
export async function fetchYahooChart(symbol: string, exchange: Exchange, timeframe: Timeframe, period: Period): Promise<StockChart> {
  const primary = yahooTicker(symbol, exchange);
  // Indices keep the chosen exchange; "SYMBOL.BO" / "SYMBOL.NS" (e.g. BSE-only stocks from Screener) report their own.
  if (symbol.startsWith("^")) return fetchTickerChart(symbol, primary, timeframe, period, exchange);
  if (symbol.includes(".")) return fetchTickerChart(symbol, primary, timeframe, period);
  const cached = resolvedTicker.get(`${symbol}|${exchange}`);
  if (cached) return fetchTickerChart(symbol, cached, timeframe, period);
  let first: unknown;
  try {
    return await fetchTickerChart(symbol, primary, timeframe, period);
  } catch (e) {
    // Only when the stock has no data there; not on rate limits or timeouts.
    if (!isMissing(e)) throw e;
    first = e;
  }
  const tried = new Set([primary]);
  const attempt = async (ticker: string) => {
    if (tried.has(ticker)) return null;
    tried.add(ticker);
    try {
      const chart = await fetchTickerChart(symbol, ticker, timeframe, period);
      resolvedTicker.set(`${symbol}|${exchange}`, ticker);
      return chart;
    } catch (e) {
      if (!isMissing(e)) throw e;
      return null;
    }
  };
  const other = await attempt(yahooTicker(symbol, exchange === "NSE" ? "BSE" : "NSE"));
  if (other) return other;
  for (const ticker of await searchIndianTickers(symbol, exchange)) {
    const hit = await attempt(ticker);
    if (hit) return hit;
  }
  throw first;
}

/** Yahoo chart JSON → candles (+ meta). */
function yahooCandles(json: YahooChart, ticker: string, timeframe: Timeframe) {
  const result = json.chart?.result?.[0];
  if (!result) throw new Error(json.chart?.error?.description || `No data for ${ticker}`);
  const meta: YahooMeta = result.meta ?? {}, q: YahooQuote = result.indicators?.quote?.[0] ?? {};
  const ts = result.timestamp ?? [];
  // Yahoo often leaves the latest daily candle's close empty until it is finalised
  // (open/high/low/volume are there). Fill it with Yahoo's last price when that price
  // is from the same day, so daily charts do not stop a day early. (Intraday candles
  // are complete; the empty one there is an extra closing tick, so it is skipped.)
  const livePrice = num(meta.regularMarketPrice), liveTime = num(meta.regularMarketTime);
  const raw = ts.flatMap((t, i) => {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i];
    const c = q.close?.[i] ?? (!isIntraday(timeframe) && i === ts.length - 1 && livePrice != null && liveTime != null && istDay(liveTime) === istDay(t) ? livePrice : null);
    return o == null || h == null || l == null || c == null ? [] : [{ t, o, h: Math.max(h, c), l: Math.min(l, c), c, v: q.volume?.[i] ?? 0 }];
  });
  return { meta, raw };
}

async function fetchTickerChart(symbol: string, ticker: string, timeframe: Timeframe, period: Period, exchange: Exchange = exchangeOf(ticker)): Promise<StockChart> {
  const { meta, raw: own } = yahooCandles(await yahooChartJson(ticker, timeframe), ticker, timeframe);
  // Recently listed on this exchange but long listed on the other: join the older history.
  let raw = own, joined: StockChart["joined"];
  if (!isIntraday(timeframe) && !symbol.startsWith("^") && own.length < SHORT_DAILY_HISTORY && /\.(NS|BO)$/.test(ticker)) {
    const base = ticker.replace(/\.(NS|BO)$/, "").replace(/-(SM|ST|BE)$/, ""), other = `${base}.${ticker.endsWith(".BO") ? "NS" : "BO"}`;
    try {
      const j = joinHistory(own, yahooCandles(await yahooChartJson(other, timeframe), other, timeframe).raw);
      if (j) { raw = j.bars; joined = { from: exchangeOf(other), until: j.until }; }
    } catch { /* the other exchange has no data: keep this one's */ }
  }
  const range = joined ? range52(raw) : null;
  const chart = buildChart(symbol, ticker, exchange, timeframe, period, raw, {
    price: num(meta.regularMarketPrice), previousClose: num(meta.previousClose), chartPreviousClose: num(meta.chartPreviousClose),
    dayHigh: num(meta.regularMarketDayHigh), dayLow: num(meta.regularMarketDayLow),
    // with a joined history, Yahoo's 52-week range only covers this exchange's trading
    high52: range ? Math.max(range.hi, num(meta.fiftyTwoWeekHigh) ?? 0) : num(meta.fiftyTwoWeekHigh),
    low52: range ? Math.min(range.lo, num(meta.fiftyTwoWeekLow) ?? Infinity) : num(meta.fiftyTwoWeekLow),
    volume: num(meta.regularMarketVolume), asOf: num(meta.regularMarketTime), source: "Yahoo",
  });
  return joined ? { ...chart, joined } : chart;
}

// ---------------------------------------------------------------- joining exchange histories

/** Daily history shorter than this (~14 months) is treated as a recent listing. */
export const SHORT_DAILY_HISTORY = 300;

/** 52-week high / low from the last 250 daily candles. */
export function range52(bars: RawBar[]) {
  const last = bars.slice(-250);
  return { hi: Math.max(...last.map(b => b.h)), lo: Math.min(...last.map(b => b.l)) };
}

/**
 * A stock recently listed on one exchange (`primary`) but long listed on the other:
 * put the other exchange's candles before the primary's first day. Volume is scaled
 * by the two exchanges' volume ratio on the days both traded (BSE volume is often a
 * fraction of NSE's). Returns null when there is nothing to add or the prices do not
 * agree within 5% (so two different companies sharing a symbol are never merged).
 */
export function joinHistory(primary: RawBar[], other: RawBar[]): { bars: RawBar[]; until: string } | null {
  if (!primary.length || !other.length) return null;
  const first = istDay(primary[0]!.t), before = other.filter(b => istDay(b.t) < first);
  if (before.length < 20) return null;
  const byDay = new Map(primary.map(b => [istDay(b.t), b]));
  const overlap = other.filter(b => byDay.has(istDay(b.t)) && b.c > 0);
  if (overlap.length >= 3) {
    const ratios = overlap.map(b => byDay.get(istDay(b.t))!.c / b.c).sort((a, b) => a - b), med = ratios[ratios.length >> 1]!;
    if (med < 0.95 || med > 1.05) return null;
  } else {
    const step = primary[0]!.o / before.at(-1)!.c;
    if (step < 0.85 || step > 1.15) return null;
  }
  const pv = overlap.reduce((a, b) => a + byDay.get(istDay(b.t))!.v, 0), ov = overlap.reduce((a, b) => a + b.v, 0);
  const factor = overlap.length >= 5 && pv > 0 && ov > 0 ? pv / ov : 1;
  return { bars: [...before.map(b => ({ ...b, v: Math.round(b.v * factor) })), ...primary], until: istDay(before.at(-1)!.t) };
}

// ---------------------------------------------------------------- chart building (any source)

/** One OHLCV candle as a data source returns it; t is unix seconds. */
export type RawBar = { t: number; o: number; h: number; l: number; c: number; v: number };
/** What a source knows beyond the candles (null where it does not say). */
export type ChartMeta = {
  price: number | null; previousClose: number | null; chartPreviousClose: number | null;
  dayHigh: number | null; dayLow: number | null; high52: number | null; low52: number | null;
  volume: number | null; asOf: number | null; source: Quote["source"];
};

/** Candles → chart: session filter, EMAs on the whole download, cut to the period, quote and % changes. */
export function buildChart(symbol: string, ticker: string, exchange: Exchange, timeframe: Timeframe, period: Period, candles: RawBar[], meta: ChartMeta): StockChart {
  const intraday = isIntraday(timeframe);
  const seen = new Set<number>();
  const raw = candles.flatMap(b => {
    if (seen.has(b.t)) return [];
    if (intraday) { const m = minutesIst(b.t); if (m < SESSION_OPEN || m >= SESSION_CLOSE) return []; }
    seen.add(b.t);
    return [{ t: b.t, o: round2(b.o), h: round2(b.h), l: round2(b.l), c: round2(b.c), v: b.v }];
  });
  if (!raw.length) throw new Error(`No ${timeframe} bars for ${ticker}`);

  // EMAs over the whole download, then cut to the visible window.
  const closes = raw.map(b => b.c);
  const [e10, e21, e50] = EMA_PERIODS.map(p => ema(closes, p)) as [Array<number | null>, Array<number | null>, Array<number | null>];
  const start = windowStart(raw, timeframe, period);
  const bars: Bar[] = raw.map((b, i) => ({ ...b, e10: e10[i] ?? null, e21: e21[i] ?? null, e50: e50[i] ?? null })).slice(start);

  const price = meta.price ?? bars.at(-1)!.c;
  // Close just before the window is the base of the period % change. Yesterday's
  // close comes from the last bar of the previous session (intraday) or the
  // previous daily bar.
  const before = start > 0 ? raw[start - 1]?.c ?? null : null;
  // For "Today" use the source's official previous close: the last intraday bar can
  // differ from it (for indices by a lot).
  const baseClose = (period === "1S" ? meta.previousClose : null) ?? before ?? meta.chartPreviousClose;
  const today = bars.filter(b => istDay(b.t) === istDay(bars.at(-1)!.t));
  const firstToday = raw.findIndex(b => istDay(b.t) === istDay(bars.at(-1)!.t));
  // Daily: the close of the last bar before the day of the current price. (Yahoo can
  // leave today's daily bar empty until it is final, so "the bar before the last" would
  // be two days back.)
  const priceDay = istDay(meta.asOf ?? raw.at(-1)!.t);
  const dailyPrev = [...raw].reverse().find(b => istDay(b.t) < priceDay)?.c ?? null;
  const prevClose = meta.previousClose ?? (intraday ? (firstToday > 0 ? raw[firstToday - 1]?.c ?? null : null) : dailyPrev);
  const quote: Quote = {
    price,
    prevClose,
    change: prevClose ? round2(price - prevClose) : null,
    changePct: prevClose ? round2(((price - prevClose) / prevClose) * 100) : null,
    open: intraday ? today[0]?.o ?? null : null,
    dayHigh: meta.dayHigh,
    dayLow: meta.dayLow,
    high52: meta.high52,
    low52: meta.low52,
    volume: meta.volume ?? (intraday ? today.reduce((a, b) => a + b.v, 0) : bars.at(-1)!.v),
    asOf: meta.asOf,
    source: meta.source,
  };
  return {
    symbol, ticker, exchange, timeframe, period, bars, baseClose,
    periodChangePct: baseClose ? round2(((price - baseClose) / baseClose) * 100) : null,
    quote,
  };
}

// ---------------------------------------------------------------- NSE

// NSE's API needs the cookies its website sets, so visit a page first and
// reuse the cookies for a few minutes.
let nseCookies: { value: string; at: number } | null = null;
const NSE_HEADERS = { "User-Agent": UA, Accept: "*/*", "Accept-Language": "en-US,en;q=0.9", Referer: "https://www.nseindia.com/" };

function cookieHeader(res: Response) {
  const raw = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : (res.headers.get("set-cookie") ?? "").split(/,(?=\s*\w+=)/);
  return raw.map(c => (c.split(";")[0] ?? "").trim()).filter(Boolean).join("; ");
}

async function nseSession(force = false) {
  if (!force && nseCookies && Date.now() - nseCookies.at < 4 * 60 * 1000) return nseCookies.value;
  const res = await fetchWithTimeout("https://www.nseindia.com/get-quotes/equity?symbol=SBIN", { headers: { ...NSE_HEADERS, Accept: "text/html" } }, 6000);
  const value = cookieHeader(res);
  if (!res.ok || !value) throw new Error(`NSE website returned ${res.status}`);
  nseCookies = { value, at: Date.now() };
  return value;
}

type NseQuote = {
  priceInfo?: { lastPrice?: number; change?: number; pChange?: number; previousClose?: number; open?: number; intraDayHighLow?: { min?: number; max?: number }; weekHighLow?: { min?: number; max?: number } };
  metadata?: { lastUpdateTime?: string };
  preOpenMarket?: { totalTradedVolume?: number };
};

export async function fetchNseQuote(symbol: string): Promise<Quote> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const cookie = await nseSession(attempt > 0);
    const res = await fetchWithTimeout(`https://www.nseindia.com/api/quote-equity?symbol=${encodeURIComponent(symbol)}`, { headers: { ...NSE_HEADERS, Cookie: cookie } }, 6000);
    if (res.status === 401 || res.status === 403) continue; // cookies expired: refresh once
    if (!res.ok) throw new Error(`NSE returned ${res.status}`);
    const j = (await res.json()) as NseQuote, p = j.priceInfo;
    if (!p?.lastPrice) throw new Error("NSE quote had no price");
    return {
      price: p.lastPrice, prevClose: p.previousClose ?? null, change: p.change != null ? round2(p.change) : null, changePct: p.pChange != null ? round2(p.pChange) : null,
      open: p.open ?? null, dayHigh: p.intraDayHighLow?.max ?? null, dayLow: p.intraDayHighLow?.min ?? null,
      high52: p.weekHighLow?.max ?? null, low52: p.weekHighLow?.min ?? null, volume: null,
      asOf: j.metadata?.lastUpdateTime ? Math.floor(Date.parse(`${j.metadata.lastUpdateTime} GMT+0530`) / 1000) || null : null,
      source: "NSE",
    };
  }
  throw new Error("NSE refused the request");
}

// ---------------------------------------------------------------- BSE

// BSE's API is keyed by its numeric scrip code, so look the symbol up first.
const BSE_HEADERS = { "User-Agent": UA, Accept: "application/json, text/plain, */*", Origin: "https://www.bseindia.com", Referer: "https://www.bseindia.com/" };
const bseCodes = new Map<string, string | null>();

async function bseScripCode(symbol: string): Promise<string | null> {
  if (bseCodes.has(symbol)) return bseCodes.get(symbol)!;
  const res = await fetchWithTimeout(`https://api.bseindia.com/BseIndiaAPI/api/PeerSmartSearch/w?Type=SS&text=${encodeURIComponent(symbol)}`, { headers: BSE_HEADERS }, 6000);
  if (!res.ok) throw new Error(`BSE search returned ${res.status}`);
  // The answer is an HTML fragment of <li> rows; each row carries the symbol and a 6-digit scrip code.
  const text = await res.text();
  const rows = text.split(/<li/i);
  const want = symbol.toUpperCase();
  let code: string | null = null;
  for (const row of rows) {
    const plain = row.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").toUpperCase();
    const m = plain.match(/\b(\d{6})\b/);
    if (m && new RegExp(`(^|[^A-Z0-9&])${want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Z0-9&]|$)`).test(plain)) { code = m[1] ?? null; break; }
  }
  bseCodes.set(symbol, code);
  return code;
}

type BseHeader = { CurrRate?: { LTP?: string; Chg?: string; PcChg?: string }; Header?: { PrevClose?: string; Open?: string; High?: string; Low?: string; Ason?: string } };

export async function fetchBseQuote(symbol: string): Promise<Quote> {
  const code = await bseScripCode(symbol);
  if (!code) throw new Error(`${symbol} not found on BSE`);
  const res = await fetchWithTimeout(`https://api.bseindia.com/BseIndiaAPI/api/getScripHeaderData/w?Debtflag=&scripcode=${code}&seriesid=`, { headers: BSE_HEADERS }, 6000);
  if (!res.ok) throw new Error(`BSE returned ${res.status}`);
  const j = (await res.json()) as BseHeader;
  const price = num(j.CurrRate?.LTP);
  if (!price) throw new Error("BSE quote had no price");
  return {
    price, prevClose: num(j.Header?.PrevClose), change: num(j.CurrRate?.Chg), changePct: num(j.CurrRate?.PcChg),
    open: num(j.Header?.Open), dayHigh: num(j.Header?.High), dayLow: num(j.Header?.Low),
    high52: null, low52: null, volume: null, asOf: null, source: "BSE",
  };
}

/** Exchange's own live quote, merged over Yahoo's for the fields the exchange left out. */
export async function fetchLiveQuote(symbol: string, exchange: Exchange, fallback: Quote): Promise<{ quote: Quote; note: string | null }> {
  try {
    const live = exchange === "NSE" ? await fetchNseQuote(symbol) : await fetchBseQuote(symbol);
    const merged = { ...fallback } as Quote;
    for (const [k, v] of Object.entries(live) as Array<[keyof Quote, Quote[keyof Quote]]>) if (v != null) (merged as Record<string, unknown>)[k] = v;
    return { quote: merged, note: null };
  } catch (e) {
    return { quote: fallback, note: `${exchange} quote unavailable (${e instanceof Error ? e.message : "error"}), showing Yahoo Finance` };
  }
}
