// Types for the Stage 2 page. The detection itself is src/lib/stage2/stage2.ts (port of the spec's stage2.js).
import type { Stage, Stage2Event, TimelineRun } from "./stage2";
export type { Stage, Stage2Event, TimelineRun };

/** Timeframes in minutes; 375 = one session (1 day), as on the VCP page. */
export type Stage2Tf = 1 | 5 | 30 | 375;
export const STAGE2_TFS: readonly Stage2Tf[] = [1, 5, 30, 375];
export const INTRADAY_TFS: readonly Stage2Tf[] = [1, 5, 30];
export const tfLabel = (tf: number) => (tf === 375 ? "1 day" : `${tf}-min`);
export const tfShort = (tf: number) => (tf === 375 ? "1D" : `${tf}m`);

/** One Stage 2 event, with the stock it belongs to. */
export type Stage2Row = Stage2Event & { id: string; symbol: string; name: string; sector: string; tf: Stage2Tf; session: string };

/** Per stock: price on the session and the stage now (last bar of the data) on each timeframe. */
export type Stage2Stock = { symbol: string; name: string; sector: string; price: number; changePct: number; stage: Record<Stage2Tf, Stage>; timeline: Record<Stage2Tf, TimelineRun[]> };

export type Stage2Result = {
  session: string; sessions: string[]; asOf: string;
  rows: Stage2Row[]; stocks: Stage2Stock[];
  scanned: number; requested: number; generatedAt: string;
};

export type Stage2Bar = { date: string; ts: number; open: number; high: number; low: number; close: number; volume: number; ma: number | null; rising: boolean | null; stage: Stage };
export type Stage2Chart = { symbol: string; tf: Stage2Tf; session: string; bars: Stage2Bar[] };

export const STAGE_NAMES: Record<Stage, string> = { 0: "Warming up", 1: "Stage 1 · Basing", 2: "Stage 2 · Advancing", 3: "Stage 3 · Topping", 4: "Stage 4 · Declining" };

/** Section 8 of the spec: what a score means. */
export function scoreBand(score: number) {
  if (score >= 80) return { label: "Strong", note: "Tight, long base; strong volume breakout; clean advance. Show first; still confirm on the chart." };
  if (score >= 60) return { label: "Valid", note: "Valid breakout with one weaker element (wide base, modest slope). Review the chart." };
  if (score >= 40) return { label: "Watchlist", note: "Turned, but no volume breakout yet, or a weak one. Watchlist only." };
  return { label: "Weak", note: "A failed turn or a marginal event. Hidden by default." };
}
