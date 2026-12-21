// Shared types for the Sector Charts screen.

export const TIMEFRAMES = ["1m", "5m", "15m", "30m", "1d"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
export const TIMEFRAME_LABEL: Record<Timeframe, string> = { "1m": "1m", "5m": "5m", "15m": "15m", "30m": "30m", "1d": "Daily" };
export const isIntraday = (tf: Timeframe) => tf !== "1d";

export const INTRADAY_PERIODS = ["1S", "2S", "3S", "5S"] as const;
/** 30-min bars also offer 10 sessions (the 1-month download covers ~21). */
export const PERIODS_30M = [...INTRADAY_PERIODS, "10S", "15S"] as const;
export const DAILY_PERIODS = ["1M", "3M", "6M", "1Y"] as const;
export const PERIODS = [...PERIODS_30M, ...DAILY_PERIODS] as const;
export type Period = (typeof PERIODS)[number];
export const PERIOD_LABEL: Record<Period, string> = { "1S": "Today", "2S": "2 days", "3S": "3 days", "5S": "5 days", "10S": "10 days", "15S": "15 days", "1M": "1M", "3M": "3M", "6M": "6M", "1Y": "1Y" };
/** Sessions shown for intraday periods, months for daily ones. */
export const PERIOD_SPAN: Record<Period, number> = { "1S": 1, "2S": 2, "3S": 3, "5S": 5, "10S": 10, "15S": 15, "1M": 1, "3M": 3, "6M": 6, "1Y": 12 };
export const periodsFor = (tf: Timeframe): readonly Period[] => (tf === "30m" ? PERIODS_30M : isIntraday(tf) ? INTRADAY_PERIODS : DAILY_PERIODS);
/** Keep the period valid when the timeframe changes (10 days → 5 days off 30-min). */
export const fitPeriod = (tf: Timeframe, p: Period): Period =>
  periodsFor(tf).includes(p) ? p : !isIntraday(tf) ? "1Y" : p === "10S" || p === "15S" ? "5S" : "1S";

// How much history to ask Yahoo for. It is more than the window shown, so the
// 10/21/50 EMAs are settled on the first visible bar. Yahoo limits: 1-min bars
// for the last 7 days, 5/15/30-min for the last 60 days.
export const YAHOO_FETCH: Record<Timeframe, string> = { "1m": "5d", "5m": "1mo", "15m": "1mo", "30m": "1mo", "1d": "2y" };

/** Where candles come from. Zerodha needs KITE_* settings in .env and a daily login. */
export const DATA_SOURCES = ["yahoo", "zerodha"] as const;
export type DataSource = (typeof DATA_SOURCES)[number];
export const DATA_SOURCE_LABEL: Record<DataSource, string> = { yahoo: "Yahoo", zerodha: "Zerodha" };

export const EXCHANGES = ["NSE", "BSE"] as const;
export type Exchange = (typeof EXCHANGES)[number];
/** Benchmark used for relative strength. */
/** "50" = large-cap index (Nifty 50 / Sensex), "500" = broad market (Nifty 500 / BSE 500). */
export const BENCH_KEYS = ["50", "500"] as const;
export type BenchKey = (typeof BENCH_KEYS)[number];
export const BENCHMARKS: Record<Exchange, Record<BenchKey, { symbol: string; name: string }>> = {
  NSE: { "50": { symbol: "^NSEI", name: "Nifty 50" }, "500": { symbol: "^CRSLDX", name: "Nifty 500" } },
  BSE: { "50": { symbol: "^BSESN", name: "Sensex" }, "500": { symbol: "BSE-500.BO", name: "BSE 500" } },
};
export const BENCHMARK_SYMBOLS =new Set(Object.values(BENCHMARKS).flatMap(b => Object.values(b).map(x => x.symbol)));
export const LAYOUTS = ["grid", "focus", "list"] as const;
export type Layout = (typeof LAYOUTS)[number];
export const SORTS = ["leader", "rs", "rsWeak", "gain", "loss", "nearHigh", "offHigh", "az"] as const;
export type Sort = (typeof SORTS)[number];
export const SORT_LABEL: Record<Sort, string> = {
  leader: "Leadership score: highest first",
  rs: "Relative strength: strongest", rsWeak: "Relative strength: weakest", gain: "% change: top gainers", loss: "% change: top losers",
  nearHigh: "Down from 52W high: least", offHigh: "Down from 52W high: most", az: "Symbol A–Z",
};

/** % below the 52-week high (0 or negative); 0 when the price is at or above it. */
export function downFromHigh(price: number | null | undefined, high52: number | null | undefined) {
  if (price == null || !high52) return null;
  return Math.min(0, Math.round((price / high52 - 1) * 10000) / 100);
}

export const EMA_PERIODS = [10, 21, 50] as const;
export const EMA_COLORS = { e10: "#0891b2", e21: "#d97706", e50: "#7c3aed" } as const;

/** One OHLCV bar; t is unix seconds. e10/e21/e50 are EMAs of the close. */
export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number; e10: number | null; e21: number | null; e50: number | null };

export type Quote = {
  price: number;
  prevClose: number | null;
  change: number | null; // absolute, vs previous close
  changePct: number | null; // %, vs previous close
  open: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  high52: number | null;
  low52: number | null;
  volume: number | null;
  asOf: number | null; // unix seconds
  source: "NSE" | "BSE" | "Yahoo" | "Zerodha";
};

export type StockChart = {
  symbol: string;
  ticker: string; // e.g. RELIANCE.NS / RELIANCE.BO
  exchange: Exchange;
  timeframe: Timeframe;
  period: Period;
  bars: Bar[];
  /** Close before the first visible bar: the base of the period % change. */
  baseClose: number | null;
  /** % change of the last price over the visible period. */
  periodChangePct: number | null;
  quote: Quote;
  /** Daily history before `until` came from the other exchange (stock listed recently on this one). */
  joined?: { from: Exchange; until: string } | undefined;
};

/**
 * Relative strength vs the benchmark over the same period, in %:
 * (1 + stock %) / (1 + benchmark %) − 1. Positive = beating the index.
 */
export function relativeStrength(stockPct: number | null, benchPct: number | null) {
  if (stockPct == null || benchPct == null) return null;
  return Math.round(((1 + stockPct / 100) / (1 + benchPct / 100) - 1) * 10000) / 100;
}
