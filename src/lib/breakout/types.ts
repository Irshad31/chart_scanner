// Types for the Base breakouts page. The detection is src/lib/breakout/bases.ts (port of the
// spec's base-breakout.js).
import type { PresetName, Setup, State } from "./bases";
import type { Candidate } from "@/lib/vcp/vcp";

export type { PresetName, State };
export const PRESET_LABEL: Record<PresetName, string> = { swing_30m: "30-min swing", intraday_5m: "5-min intraday" };
export const presetTf = (p: PresetName) => (p === "swing_30m" ? 30 : 5);

/** One setup with its stock. `open`: still running at the end of the session. */
export type BaseRow = Setup & { key: string; symbol: string; name: string; sector: string; preset: PresetName; open: boolean };

export type BaseScanResult = {
  session: string; sessions: string[]; asOf: string;
  rows: BaseRow[];
  stocks: Array<{ symbol: string; price: number; changePct: number }>;
  scanned: number; skipped: Record<PresetName, number>; requested: number;
  warnings: string[]; generatedAt: string;
};

export type BaseBar = { date: string; ts: number; open: number; high: number; low: number; close: number; volume: number };
export type BaseChart = { symbol: string; preset: PresetName; session: string; bars: BaseBar[] };
export type VcpMatch = { candidate: (Candidate & { tf: number }) | null; note: string };

/** Section 8 of the spec: what a score means. */
export function scoreBand(score: number) {
  if (score >= 85) return { label: "Textbook", note: "Tight, dry base with a clean high-volume close near the high. Show first; still review the chart." };
  if (score >= 70) return { label: "Good", note: "Good setup with one weak element (e.g. moderate volume, few touches). Alert; review the chart." };
  if (score >= 55) return { label: "Watchlist", note: "Two weak elements, or extended. Watchlist only." };
  return { label: "Weak", note: "Barely passes the rules, or a long upper wick. Hidden by default." };
}

export const STATE_TONE: Record<State, "positive" | "watch" | "failed" | "neutral"> = {
  WATCH: "neutral", ARMED: "watch", TRIGGERED: "positive", CONFIRMED: "positive", UNCONFIRMED: "watch", FAILED: "failed", INVALID: "neutral",
};
