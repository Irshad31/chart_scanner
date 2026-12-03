// Shared types for the opening range page.
import type { Candle, StockSource } from "../base-scanner/types.ts";

export const RANGES = [5, 15, 30] as const; // minutes after the 9:15 open
export type RangeMinutes = (typeof RANGES)[number];
/** What the breakout is from: the first minutes, or a quiet 1-min base in a stock that opened near yesterday's close. */
export const MODES = [...RANGES, "BASE"] as const;
export type Mode = (typeof MODES)[number];
export const TARGETS = [1, 1.5, 2] as const; // multiples of the risk
export type TargetR = (typeof TARGETS)[number];
export type Side = "LONG" | "SHORT";

export const CHECKS = ["first", "gap", "early", "width", "open", "sector"] as const; // opening range
export const BASE_CHECKS = ["first", "volume", "length"] as const; // quiet base
export type CheckKey = (typeof CHECKS)[number] | (typeof BASE_CHECKS)[number];
export const checkLabels: Record<CheckKey, string> = {
  first: "First side to break", gap: "Not already gapped", early: "Before 10:30",
  width: "Range not tiny", open: "Opening move agrees", sector: "Sector agrees",
  volume: "Breakout volume", length: "Long base",
};
export type Check = { key: CheckKey; ok: boolean; note: string };

export type Outcome = "OPEN" | "TARGET" | "STOP" | "CLOSED";
/** Result for one target. `r` is after trading costs. */
export type Result = { outcome: Outcome; exit: number; exitTime: string; r: number };

export type OrbSetup = {
  id: string; symbol: string; name: string; sector: string;
  session: string; range: Mode; side: Side;
  kind: "WAITING" | "BREAKOUT";
  prevClose: number; // yesterday's close
  high: number; low: number; // the opening range or base
  from: string; to: string; // its first and last candle
  time: string; // breakout candle's start (waiting: the last finished candle)
  price: number; // last finished close
  entry: number; stop: number; risk: number; riskPct: number;
  distancePct: number; // waiting: % from the last price to the trigger
  turnoverCr: number;
  checks: Check[]; passed: number;
  results: Result[]; // one per TARGETS entry; empty while waiting
};

export type StatRow = { signals: number; wins: number; winRate: number; avgR: number };
/** One stats line: `results` holds one StatRow per TARGETS entry. */
export type StatGroup = { range: RangeMinutes; group: "ALL" | Side | "LOW" | "MID" | "FULL"; results: StatRow[] };

export type OrbScan = {
  session: string; sessions: string[]; asOf: string;
  nifty: { changePct: number; aboveVwap: boolean } | null;
  waiting: OrbSetup[]; breakouts: OrbSetup[];
  waitingTotal: Record<RangeMinutes, number>; // before the list is cut to the closest ones
  stats: StatGroup[]; statsSessions: number;
  requested: number; loaded: number;
};
export type OrbBar = Candle & { vwap: number };

/** A stock that opened near yesterday's close, with what the quiet-base scan needs to know about it. */
export type NearClose = StockSource & { prevClose: number; gapPct: number; dailyRange: number; turnoverCr: number };
export type QuietScan = {
  session: string; asOf: string;
  watched: number; // stocks that opened near yesterday's close
  loaded: number; // of those, how many had 1-min bars for the session
  waiting: OrbSetup[]; breakouts: OrbSetup[];
};
export type QuietBar = Candle & { ema21: number; ema50: number };
