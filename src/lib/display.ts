// Formatting and market-status helpers shared by the UI.

export const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

// NSE session status from the current time in IST (exchange holidays are not modelled).
export function marketPhase(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000), dow = ist.getUTCDay(), m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const at = (h: number, min: number) => h * 60 + min;
  if (dow === 0 || dow === 6) return { label: "Market closed (weekend)", open: false };
  if (m >= at(9, 0) && m < at(9, 15)) return { label: "Pre-market", open: false };
  if (m >= at(9, 15) && m < at(15, 30)) return { label: "Market open", open: true };
  return { label: "Market closed", open: false };
}
