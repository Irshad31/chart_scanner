// Shared types for the base scanner.

export type Candle = { date: string; open: number; high: number; low: number; close: number; volume: number };
export type StockSource = { symbol: string; name: string; sector: string };
export type RawStock = StockSource & { candles: Candle[] };

export const TIMEFRAMES = ["1m", "5m", "10m", "30m", "1h", "2h", "4h", "1d", "1wk"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
export const timeframeLabels: Record<Timeframe, string> = {
  "1m": "1-min", "5m": "5-min", "10m": "10-min", "30m": "30-min", "1h": "1-hr", "2h": "2-hr", "4h": "4-hr", "1d": "1-day", "1wk": "1-week",
};
// Minutes per bar; a day is one 375-minute NSE session (9:15–15:30), a week five.
export const barMinutes: Record<Timeframe, number> = { "1m": 1, "5m": 5, "10m": 10, "30m": 30, "1h": 60, "2h": 120, "4h": 240, "1d": 375, "1wk": 1875 };
// 1m, 5m and 10m are traded same-day (base inside one session, squared off at
// 3:15). 30-min and up are swing: bases may span sessions and trades are held
// overnight until the stop or the 2R target.
export const isSwing = (tf: Timeframe) => !(tf === "1m" || tf === "5m" || tf === "10m");
// What one entry in the session picker is on this timeframe.
export const sessionNoun = (tf: Timeframe, plural = false) => (tf === "1wk" ? (plural ? "weeks" : "week") : plural ? "sessions" : "session");
// On swing timeframes VWAP (a one-session line) is replaced by the 21 EMA.
export const trendLineLabel = (tf: Timeframe) => (isSwing(tf) ? "21 EMA" : "VWAP");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1] ?? ""}`;
// How to name one bar ("YYYY-MM-DD HH:MM"): the time on 1- to 10-min charts, date
// and time on 30-min to 4-hr, the date on daily, the week on weekly.
export function barLabel(tf: Timeframe, date: string) {
  if (!isSwing(tf)) return date.slice(11, 16);
  if (tf === "1d") return shortDate(date);
  if (tf === "1wk") return `Wk of ${shortDate(date)}`;
  return `${shortDate(date)} ${date.slice(11, 16)}`;
}

export type Direction = "LONG" | "SHORT";
export const PATTERNS = ["FLAT_BASE", "TIGHT_CONSOLIDATION", "FLAG", "LEVEL", "QUIET_BASE"] as const;
export type Pattern = (typeof PATTERNS)[number];
export const patternLabels: Record<Pattern, string> = { FLAT_BASE: "Flat base", TIGHT_CONSOLIDATION: "Tight consolidation", FLAG: "Flag", LEVEL: "Level breakout", QUIET_BASE: "Quiet base" };
export const patternShort: Record<Pattern, string> = { FLAT_BASE: "Flat base", TIGHT_CONSOLIDATION: "Tight cons.", FLAG: "Flag", LEVEL: "Level break", QUIET_BASE: "Quiet base" };
// What the shaded zone is called on the chart.
export const zoneLabels: Record<Pattern, string> = { FLAT_BASE: "Flat base", TIGHT_CONSOLIDATION: "Tight range", FLAG: "Flag", LEVEL: "Base", QUIET_BASE: "Quiet base" };
// Level breakouts and quiet bases are built and checked on 5-min bars only; the quiet base
// is long only (its short side lost money in the backtest).
export const LEVEL_TIMEFRAMES: readonly Timeframe[] = ["5m"];
export const scansPattern = (p: Pattern, tf: Timeframe, dir: Direction) =>
  p === "LEVEL" ? LEVEL_TIMEFRAMES.includes(tf) : p === "QUIET_BASE" ? LEVEL_TIMEFRAMES.includes(tf) && dir === "LONG" : true;
export const patternRules: Record<Pattern, { LONG: string; SHORT: string }> = {
  FLAT_BASE: {
    LONG: "A long sideways stretch (20–60 bars on 5-min and 30-min to daily, 30–120 on 1-min, 10–30 on 10-min, 10–40 on weekly) near the highs after a rise of at least 4× ATR. Range stays within 5× ATR (tighter for shorter bases), price holds above a rising 50 EMA and volume is at or below normal. Trigger: close above the base high.",
    SHORT: "The mirror image near the lows: a long sideways stretch after a fall of at least 4× ATR, below a falling 50 EMA, on quiet volume. Trigger: close below the base low.",
  },
  TIGHT_CONSOLIDATION: {
    LONG: "A short range (5–15 bars on 5-min and 30-min to daily, 10–30 on 1-min, 4–8 on 10-min, 3–8 on weekly) of at most 1.5× ATR, near the highs after a rise of at least 3× ATR, riding a rising 21 EMA that is above a rising 50 EMA. Trigger: close above the range high.",
    SHORT: "The mirror image: a very narrow short range near the lows, under a falling 21 EMA below a falling 50 EMA. Trigger: close below the range low.",
  },
  FLAG: {
    LONG: "A sharp pole, a rise of at least 3× ATR in a few bars (up to 8 on 5-min and 30-min to daily, 20 on 1-min, 6 on 10-min and weekly) of mostly green candles, then a short flag (3–8 bars; 6–20 on 1-min, 3–6 on 10-min and weekly) at most half the pole's height that stays in the top half of the pole on lighter volume than the pole. No moving-average rule, so it also catches the first leg out of a downtrend. Trigger: close above the flag high.",
    SHORT: "The mirror image: a sharp drop in a few mostly red candles, then a short, quiet pause in the bottom half of the drop. Trigger: close below the flag low.",
  },
  LEVEL: {
    LONG: "5-min only. A flat ceiling: price moves sideways under one level for at least 24 bars (2 hours; it may start on earlier days), touching it at least twice, with the base no more than 3% deep. No trend rule. Trigger: any close at least 0.1% above the level, including a gap at the open (a 9:15 breakout is judged at 9:20, as Yahoo gives the 9:15 bar no volume) and breakouts after 3:00 (listed, but too late to enter that day). After a breakout, a new base must form before the next one counts. Candle size, volume, how far it closed beyond the level and the stop distance are graded, not required: in the backtest the strongest breakouts closed 0.5–2% beyond on a candle 2.5× the base's average and 3× its volume.",
    SHORT: "The mirror image: a flat floor touched at least twice, broken by a close at least 0.1% below it. Caution: in the backtest (Oct–Dec 2026, a rising market) breakdowns from quiet bases lost money under every filter tried.",
  },
  QUIET_BASE: {
    LONG: "5-min only. A long, dead-quiet stretch: at least 48 bars (4 hours, may start on earlier days) within 2.5% and within 0.8× a normal day's range, with no trend rule. Trigger: a candle closes 0.5–2% above the base, at least 2.5× the base's average candle on at least 3× its volume (a 9:15 breakout is judged at 9:20, as Yahoo gives the 9:15 bar no volume). The stop (base low) must be 1–4% away and the stock must trade at least ₹5 cr a day. After a breakout the next one needs a new base. Backtest on this list (39 sessions, Oct–Dec 2026): +0.04R to +0.07R a trade after costs, a small edge: treat it as a watchlist.",
    SHORT: "Not scanned: in the same backtest quiet-base breakdowns lost money under every filter tried (the market rose about 14% in that period).",
  },
};

export type ScoreItem = { label: string; value: number; max: number };
export type FilterKey = "market" | "sector" | "rs" | "volume" | "force" | "extended" | "stopRoom" | "timing" | "room" | "liquidity" | "circuit";
export type FilterState = "pass" | "fail" | "warn" | "na";
export type FilterResult = { key: FilterKey; label: string; state: FilterState; note: string };
export const filterLabels: Record<FilterKey, string> = {
  market: "With the market", sector: "Sector agrees", rs: "Relative strength", volume: "Breakout volume",
  force: "Breakout force", extended: "Not extended", stopRoom: "Stop room",
  timing: "Timing", room: "Room to target", liquidity: "Liquid stock", circuit: "Circuit risk",
};

export type Outcome = "OPEN" | "TARGET" | "STOP" | "CLOSED";
export type Grade = "A" | "B" | "C";
export type SetupKind = "FORMING" | "BREAKOUT";

export type Zone = { startTime: string; endTime: string; startDate: string; endDate: string; high: number; low: number; bars: number; depthPct: number };
// The sharp move a flag rests on (flags only).
export type Pole = { startDate: string; endDate: string; high: number; low: number; bars: number; heightAtr: number };

export type Setup = {
  id: string;
  symbol: string; name: string; sector: string;
  timeframe: Timeframe; session: string;
  pattern: Pattern; direction: Direction; kind: SetupKind;
  zone: Zone;
  pole: Pole | null; // flags only
  trigger: number; stop: number; target: number; risk: number; riskPct: number;
  // Breakouts only:
  time: string; entry: number; relVolume: number; volumeConfirmed: boolean;
  outcome: Outcome; exitPrice: number; exitTime: string; resultR: number; maxR: number; reached1R: boolean;
  distancePct: number; // forming: % from last price to the trigger
  score: number; breakdown: ScoreItem[]; evidence: string[];
  filters: FilterResult[]; grade: Grade;
};

export type Levels = { pdh: number; pdl: number; pdc: number; pwh: number | null; pwl: number | null };

export type StockSummary = StockSource & { price: number; changePct: number; vwap: number; aboveVwap: boolean; turnoverCr: number; levels: Levels };

export type MarketState = { symbol: string; name: string; price: number; changePct: number; aboveVwap: boolean; bias: Direction | "MIXED" };

export type PatternStat = {
  pattern: Pattern; direction: Direction;
  signals: number; targets: number; stops: number; closed: number; winRate: number; avgR: number;
  gradeA: number; gradeAWinRate: number; gradeAAvgR: number;
};

export type ScanResult = {
  timeframe: Timeframe; swing: boolean;
  breakoutSessions: number; // breakouts are listed from this many sessions (weeks on 1-week) up to the chosen one
  session: string; sessions: string[]; asOf: string; sessionComplete: boolean;
  market: MarketState[];
  stocks: StockSummary[];
  forming: Setup[]; breakouts: Setup[];
  stats: PatternStat[]; statsSessions: number;
  requested: number; loaded: number; generatedAt: string;
};

export type ChartBar = Candle & { ema21: number; ema50: number; vwap: number; session: string };
export type ChartData = { symbol: string; timeframe: Timeframe; session: string; bars: ChartBar[]; levels: Levels | null };
