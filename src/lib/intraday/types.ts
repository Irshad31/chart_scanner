// Shared types for the intraday base scanner.

export type Candle = { date: string; open: number; high: number; low: number; close: number; volume: number };
/** Fundamentals saved by "Sync from Screener" (absent for a list that was not synced). */
export type StockInfo = {
  marketCapCr: number | null; // market cap, ₹ crore
  salesQtrVarPct: number | null; // quarterly sales vs the same quarter a year ago, %
  profitQtrVarPct: number | null; // quarterly net profit (PAT) vs a year ago, %
  upcomingResult: string; // e.g. "12 Dec 2026", "" if none announced
  sme: boolean;
};
export type StockSource = { symbol: string; name: string; sector: string; info?: StockInfo | undefined };
export type RawStock = StockSource & { candles: Candle[] };

export const TIMEFRAMES = ["1m", "5m"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
export const timeframeLabels: Record<Timeframe, string> = { "1m": "1-min", "5m": "5-min" };
export const barMinutes: Record<Timeframe, number> = { "1m": 1, "5m": 5 };

export type Direction = "LONG" | "SHORT";
export const PATTERNS = ["FLAT_BASE", "TIGHT_CONSOLIDATION"] as const;
export type Pattern = (typeof PATTERNS)[number];
export const patternLabels: Record<Pattern, string> = { FLAT_BASE: "Flat base", TIGHT_CONSOLIDATION: "Tight consolidation" };
export const patternShort: Record<Pattern, string> = { FLAT_BASE: "Flat base", TIGHT_CONSOLIDATION: "Tight cons." };
export const patternRules: Record<Pattern, { LONG: string; SHORT: string }> = {
  FLAT_BASE: {
    LONG: "A long sideways stretch (20–60 bars on 5-min, 30–120 on 1-min) near the session's highs after a rise of at least 4× ATR. Range stays within 5× ATR (tighter for shorter bases), price holds above a rising 50 EMA and volume is at or below normal. Trigger: close above the base high.",
    SHORT: "The mirror image near the lows: a long sideways stretch after a fall of at least 4× ATR, below a falling 50 EMA, on quiet volume. Trigger: close below the base low.",
  },
  TIGHT_CONSOLIDATION: {
    LONG: "A short range (5–15 bars on 5-min, 10–30 on 1-min) of at most 1.5× ATR, near the highs after a rise of at least 3× ATR, riding a rising 21 EMA that is above a rising 50 EMA. Trigger: close above the range high.",
    SHORT: "The mirror image: a very narrow short range near the lows, under a falling 21 EMA below a falling 50 EMA. Trigger: close below the range low.",
  },
};

export type ScoreItem = { label: string; value: number; max: number };
export type FilterKey = "market" | "sector" | "rs" | "volume" | "timing" | "room" | "liquidity" | "circuit";
export type FilterState = "pass" | "fail" | "warn" | "na";
export type FilterResult = { key: FilterKey; label: string; state: FilterState; note: string };
export const filterLabels: Record<FilterKey, string> = {
  market: "With the market", sector: "Sector agrees", rs: "Relative strength", volume: "Breakout volume",
  timing: "Timing", room: "Room to target", liquidity: "Liquid stock", circuit: "Circuit risk",
};

export type Outcome = "OPEN" | "TARGET" | "STOP" | "CLOSED";
export type Grade = "A" | "B" | "C";
export type SetupKind = "FORMING" | "BREAKOUT";

export type Zone = { startTime: string; endTime: string; startDate: string; endDate: string; high: number; low: number; bars: number; depthPct: number };

export type Setup = {
  id: string;
  symbol: string; name: string; sector: string;
  timeframe: Timeframe; session: string;
  pattern: Pattern; direction: Direction; kind: SetupKind;
  zone: Zone;
  trigger: number; stop: number; target: number; risk: number; riskPct: number;
  // Breakouts only:
  time: string; entry: number; relVolume: number; volumeConfirmed: boolean;
  outcome: Outcome; exitPrice: number; exitTime: string; resultR: number; maxR: number; reached1R: boolean;
  distancePct: number; // forming: % from last price to the trigger
  score: number; breakdown: ScoreItem[]; evidence: string[];
  filters: FilterResult[]; grade: Grade;
};

export type Levels = { pdh: number; pdl: number; pdc: number; pwh: number | null; pwl: number | null };

export type StockSummary = StockSource & { price: number; changePct: number; hourChangePct: number; vwap: number; aboveVwap: boolean; turnoverCr: number; levels: Levels };

export type MarketState = { symbol: string; name: string; price: number; changePct: number; hourChangePct: number; aboveVwap: boolean; bias: Direction | "MIXED" };

export type PatternStat = {
  pattern: Pattern; direction: Direction;
  signals: number; targets: number; stops: number; closed: number; winRate: number; avgR: number;
  gradeA: number; gradeAWinRate: number; gradeAAvgR: number;
};

export type ScanResult = {
  timeframe: Timeframe;
  session: string; sessions: string[]; asOf: string; sessionComplete: boolean;
  market: MarketState[];
  stocks: StockSummary[];
  forming: Setup[]; breakouts: Setup[];
  stats: PatternStat[]; statsSessions: number;
  requested: number; loaded: number; generatedAt: string;
};

export type ChartBar = Candle & { ema21: number; ema50: number; vwap: number; session: string };
export type ChartData = { symbol: string; timeframe: Timeframe; session: string; bars: ChartBar[]; levels: Levels | null };
