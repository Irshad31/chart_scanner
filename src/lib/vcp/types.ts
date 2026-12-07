// Types for the VCP page. The detection itself is src/lib/vcp/vcp.ts (port of the spec's vcp.js).
import type { Candidate } from "./vcp";

/** Minutes per bar; 375 = one NSE session, i.e. daily bars. 1/5/10 follow the spec; 30/60/daily use this app's settings (src/lib/vcp/higher.ts). */
export type VcpTf = 1 | 5 | 10 | 30 | 60 | 375;
export const VCP_TFS: readonly VcpTf[] = [1, 5, 10, 30, 60, 375];
export const tfLabel = (tf: number) => (tf === 375 ? "1-day" : tf === 60 ? "1-hr" : `${tf}-min`);

/** long = the spec's VCP; short = the same pattern upside down (src/lib/vcp/short.ts), where baseHigh is the base low, pivot the breakdown level and lastLow the stop above. */
export type VcpSide = "long" | "short";
export const VCP_SIDES: readonly VcpSide[] = ["long", "short"];

/** One candidate from scanVCP / scanVCPShort, with the stock it belongs to. */
export type VcpRow = Candidate & { id: string; side: VcpSide; symbol: string; name: string; sector: string; tf: VcpTf; session: string };

export type VcpResult = {
  session: string; sessions: string[]; asOf: string;
  rows: VcpRow[];
  stocks: Array<{ symbol: string; price: number; changePct: number }>;
  scanned: number; requested: number; generatedAt: string;
};

export type VcpBar = { date: string; ts: number; open: number; high: number; low: number; close: number; volume: number };
export type VcpChart = { symbol: string; tf: VcpTf; session: string; bars: VcpBar[] };

/** Section 8 of the spec: what a score means. */
export function scoreBand(score: number) {
  if (score >= 85) return { label: "Textbook", note: "3+ shrinking contractions, dry volume, strong breakout. Show first; still confirm on the chart." };
  if (score >= 70) return { label: "Good shape", note: "One weaker element. Review the chart." };
  if (score >= 55) return { label: "Watchlist", note: "Two contractions or weak volume behaviour. Watchlist only." };
  return { label: "Weak", note: "Barely passes the rules. Hidden by default." };
}
