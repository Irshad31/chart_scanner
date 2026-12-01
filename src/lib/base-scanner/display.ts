// Formatting and trading-window helpers for the Base scanner page.
import type { Outcome } from "@/lib/base-scanner/types";

export const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const rupees0 = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
export const signed = (n: number, suffix = "%") => `${n > 0 ? "+" : ""}${n.toFixed(2)}${suffix}`;

export const outcomeLabel: Record<Outcome, string> = { OPEN: "Open", TARGET: "Target hit", STOP: "Stopped", CLOSED: "Squared off" };

// Intraday trading window from the current time in IST (exchange holidays are not modelled).
// Finer than the header's market status: it says when same-day entries are worth taking.
export function tradingWindow(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000), dow = ist.getUTCDay(), m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const at = (h: number, min: number) => h * 60 + min;
  if (dow === 0 || dow === 6) return { label: "Market closed (weekend)", tone: "neutral", open: false };
  if (m < at(8, 45)) return { label: "Market closed", tone: "neutral", open: false };
  if (m < at(9, 15)) return { label: "Pre-market", tone: "watch", open: false };
  if (m < at(9, 20)) return { label: "First 5 min: choppy, wait", tone: "failed", open: true };
  if (m < at(9, 30)) return { label: "Early session: bases still forming", tone: "watch", open: true };
  if (m < at(11, 30)) return { label: "Prime window 9:30–11:30", tone: "positive", open: true };
  if (m < at(12, 0)) return { label: "Late morning", tone: "neutral", open: true };
  if (m < at(13, 30)) return { label: "Midday: often sideways", tone: "watch", open: true };
  if (m < at(15, 0)) return { label: "Afternoon session", tone: "neutral", open: true };
  if (m < at(15, 15)) return { label: "No new entries after 3:00", tone: "failed", open: true };
  if (m < at(15, 30)) return { label: "MIS square-off (3:15–3:20)", tone: "failed", open: true };
  return { label: "Market closed", tone: "neutral", open: false };
}
