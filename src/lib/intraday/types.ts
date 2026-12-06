// Shared types for the Intraday page: the base-breakout playbook (evening watchlist, live
// 5-min trigger, layered exits).
import type { Candle } from "@/lib/base-scanner/types";

export type { Candle };

/** Pass 1: the six evening checks on the daily chart (1 point each). */
export const WATCH_CHECKS = ["nr7", "tight", "dryUp", "strongClose", "uptrend", "nearHigh"] as const;
export type WatchCheck = (typeof WATCH_CHECKS)[number];
export const watchCheckLabels: Record<WatchCheck, string> = {
  nr7: "Narrowest range of 7 days", tight: "Day range under 3%", dryUp: "Volume under 70% of average",
  strongClose: "Closed in the top 30% of the range", uptrend: "Close > EMA 20 > EMA 50", nearHigh: "Within 5% of the 20-day high",
};

export type WatchItem = {
  symbol: string; name: string; sector: string;
  /** The daily bar the checks were run on (the evening before `forSession`). */
  day: string; forSession: string | null;
  score: number; checks: Record<WatchCheck, boolean>;
  rangePct: number; volVsAvg: number; closePos: number; turnoverCr: number;
  /** Trigger levels: that day's high, and the round number above it. */
  high: number; close: number; round: number;
};

export type SetupType = "OPENING" | "MIDDAY" | "LATE";
export const setupTypeLabels: Record<SetupType, string> = { OPENING: "Opening drive", MIDDAY: "Midday base break", LATE: "Late breakout" };

export type ExitEvent = { time: string; date: string; kind: "BREAKEVEN" | "SLICE1" | "SLICE2" | "STOP" | "BASE" | "TRAIL" | "RUNNER" | "CLOSE"; share: number; price: number; note: string };

export type Signal = {
  id: string; symbol: string; name: string; sector: string;
  session: string; time: string; date: string; type: SetupType; onWatchlist: boolean;
  base: { startDate: string; endDate: string; high: number; low: number; bars: number; widthPct: number; fromPrevSession: boolean };
  candle: { open: number; high: number; low: number; close: number };
  entry: number; stop: number; stopKind: string; risk: number; riskPct: number;
  volMult: number; dayRvol: number | null; vwapPct: number; dayChangePct: number;
  /** Nice-to-haves from Pass 2 step 5. */
  tags: string[];
  /** No-trade filters that apply (each is a reason to skip or size down). */
  warnings: string[];
  traded: boolean;
  /** Layered exit plan (25% at 2R, 50% on the first exhaustion signal, 25% trailed). */
  events: ExitEvent[]; resultR: number; resultPct: number; maxR: number;
  /** The same entry and stop, managed two simpler ways, for comparison. */
  holdR: number; fixed2R: number;
  exhaustion: string | null; btst: boolean;
};

export type StatRow = { label: string; trades: number; winRate: number; layeredR: number; holdR: number; fixed2R: number; layeredPct: number };

export type IntradayResult = {
  session: string; sessions: string[]; asOf: string; sessionComplete: boolean;
  scope: "watchlist" | "all";
  nifty: { changePct: number; aboveVwap: boolean } | null;
  watchlist: WatchItem[]; nextWatchlist: WatchItem[] | null;
  signals: Signal[];
  stats: StatRow[]; statsSessions: number;
  stocks: Array<{ symbol: string; name: string; sector: string; price: number; changePct: number }>;
  loaded: number; requested: number; generatedAt: string;
};

export type IntradayBar = Candle & { session: string; vwap: number | null; ema9: number; ema21: number };
export type IntradayChart = { symbol: string; session: string; bars: IntradayBar[]; prevHigh: number | null };
