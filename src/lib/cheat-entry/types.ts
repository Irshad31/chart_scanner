// Shapes of the files the Python scanner writes (cheat-entry/report.py). All the rules
// live there; the page only shows its results.
export const CHEAT_TIMEFRAMES = ["1m", "5m", "10m", "15m", "30m", "1h", "1d", "1wk"] as const;
export type CheatTimeframe = (typeof CHEAT_TIMEFRAMES)[number];
export const cheatLabels: Record<CheatTimeframe, string> = { "1m": "1-min", "5m": "5-min", "10m": "10-min", "15m": "15-min", "30m": "30-min", "1h": "1-hr", "1d": "1-day", "1wk": "1-week" };

export const STATUSES = ["Triggered today", "Triggered in last 5 days", "Setting up", "Extended", "No setup"] as const;
export type Status = (typeof STATUSES)[number];
export const SIGNAL_TYPES = ["CHEAT", "CHEAT (repeat)", "BREAKOUT", "NEAR-MISS"] as const;
export type SignalType = (typeof SIGNAL_TYPES)[number];
export type SignalResult = "WORKED" | "FAILED" | "NEITHER" | "OPEN";
/** Where the stop goes: the trigger candle's low or the handle's low. */
export const STOPS = ["tl", "hl"] as const;
export type Stop = (typeof STOPS)[number];
export const stopLabels: Record<Stop, string> = { tl: "Trigger low", hl: "Handle low" };

type N = number | null;
export type TodayRow = {
  symbol: string; name: string; sector: string; status: Status; signal: "CHEAT" | "BREAKOUT" | null; signal_at: string | null; bar_at: string;
  close: number; ema21: number; ema50: number; handle_low: number; handle_top: number; handle_from: string; handle_to: string;
  trigger: number; to_trigger_pct: number; pivot: number; pivot_at: string; volume_x: N;
  trigger_low: N; risk_trigger_low_pct: N; risk_handle_low_pct: N; note: string;
};
export type SignalRow = {
  at: string; symbol: string; type: SignalType; result: SignalResult; close: number; volume_x: N;
  max_high: N; max_high_at: string | null; max_gain_pct: N; min_low: N; min_low_at: string | null; window_over: boolean; at_circuit: boolean; failed_rules: string;
  // Per target and stop, e.g. "2r_tl" (R made after costs) and "hit_2r_tl" (target reached before the stop).
  [result: `${number}r_${Stop}`]: N; [hit: `hit_${number}r_${Stop}`]: boolean | null;
};
export type RateRow = { group: string; stop: "trigger low" | "handle low"; signals: number; worked_pct: N; avg_max_gain_pct: N; trades: number; avg_risk_pct: N; [win: `win_${number}r`]: N; [avg: `avg_${number}r`]: N };
export type StockRow = { symbol: string; type: "CHEAT" | "BREAKOUT"; signals: number; finished: number; worked_pct: N; failed_pct: N; avg_max_gain_pct: N; [win: `win_${number}r`]: N };
export type Summary = {
  timeframe: CheatTimeframe; generatedAt: string; lastBar: string; from: string; to: string; hold: string; costPct: number; targets: number[]; handleBars: number;
  workedGainPct: number; minRiskPct: number; minTurnoverCr: number; requested: number; loaded: number; failed: Record<string, string>; young: string[];
  groups: Record<Status, number>; signals: number; winRates: RateRow[];
};
export type Mark = { i: number; type: SignalType; top: number; low: number; pivot: number; result: SignalResult; gain: N; why: string };
export type CheatBars = { t: string[]; o: number[]; h: number[]; l: number[]; c: number[]; x: N[]; e21: number[]; e50: number[]; marks: Mark[] };

export type ScanJob = { state: "idle" | "running" | "done" | "error"; timeframe: CheatTimeframe | null; step: string; done: number; total: number; error: string | null };
export type SignalPage = { rows: SignalRow[]; total: number; finished: number; worked: number; failed: number; trades: number; rates: Array<{ target: number; win: N; avg: N }> };
