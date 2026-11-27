// Position sizing from section 4 of the PDF: risk a fixed % of capital per
// trade, size = risk amount ÷ risk per share, first target = 2 × risk.
export type RiskSettings = { capital: number; riskPct: number; dailyLossPct: number; lossToday: number };
export const DEFAULT_RISK: RiskSettings = { capital: 100000, riskPct: 1, dailyLossPct: 2, lossToday: 0 };
export const MIS_LEVERAGE = 5; // typical intraday (MIS) margin for liquid stocks; check your broker

export function positionSize(settings: RiskSettings, entry: number, stop: number, targetR = 2) {
  const riskAmount = (settings.capital * settings.riskPct) / 100;
  const riskPerShare = Math.abs(entry - stop);
  const qty = riskPerShare > 0 ? Math.floor(riskAmount / riskPerShare) : 0;
  const exposure = qty * entry;
  const direction = stop < entry ? 1 : -1;
  return {
    riskAmount, riskPerShare, qty, exposure,
    actualRisk: qty * riskPerShare,
    target: entry + direction * targetR * riskPerShare,
    reward: qty * targetR * riskPerShare,
    marginNeeded: exposure / MIS_LEVERAGE,
    needsLeverage: exposure > settings.capital,
    tooBigForMargin: exposure / MIS_LEVERAGE > settings.capital,
  };
}

export function dailyLimit(settings: RiskSettings) {
  const limit = (settings.capital * settings.dailyLossPct) / 100;
  return { limit, remaining: Math.max(0, limit - settings.lossToday), hit: settings.lossToday >= limit };
}
