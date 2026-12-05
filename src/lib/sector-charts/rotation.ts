// Sector rotation (a relative rotation graph): where a sector or index stands against a
// benchmark, week by week. Pure calculations, no downloads.

/** RS = line ÷ benchmark. x (RS-Ratio) = 100 × its 4-week EMA ÷ its 13-week EMA; y (RS-Momentum) = 100 × x ÷ x 4 weeks earlier. */
export const FAST_W = 4, SLOW_W = 13, MOM_W = 4;

export const QUADRANTS = ["Leading", "Weakening", "Lagging", "Improving"] as const;
export type Quadrant = (typeof QUADRANTS)[number];
export const quadrantOf = (x: number, y: number): Quadrant => (x >= 100 ? (y >= 100 ? "Leading" : "Weakening") : (y >= 100 ? "Improving" : "Lagging"));

/** The Nifty sector indices of the second chart. symbol: Yahoo's; kite: Zerodha's name. Yahoo has no history for some. */
export const NIFTY_SECTORS = [
  { name: "Nifty Auto", symbol: "^CNXAUTO", kite: "NIFTY AUTO" },
  { name: "Nifty Bank", symbol: "^NSEBANK", kite: "NIFTY BANK" },
  { name: "Nifty Private Bank", symbol: "NIFTY_PVT_BANK.NS", kite: "NIFTY PVT BANK" },
  { name: "Nifty PSU Bank", symbol: "^CNXPSUBANK", kite: "NIFTY PSU BANK" },
  { name: "Nifty Financial Services", symbol: "NIFTY_FIN_SERVICE.NS", kite: "NIFTY FIN SERVICE" },
  { name: "Nifty IT", symbol: "^CNXIT", kite: "NIFTY IT" },
  { name: "Nifty Pharma", symbol: "^CNXPHARMA", kite: "NIFTY PHARMA" },
  { name: "Nifty Healthcare", symbol: "NIFTY_HEALTHCARE.NS", kite: "NIFTY HEALTHCARE" },
  { name: "Nifty FMCG", symbol: "^CNXFMCG", kite: "NIFTY FMCG" },
  { name: "Nifty Consumption", symbol: "^CNXCONSUM", kite: "NIFTY CONSUMPTION" },
  { name: "Nifty Consumer Durables", symbol: "NIFTY_CONSR_DURBL.NS", kite: "NIFTY CONSR DURBL" },
  { name: "Nifty Media", symbol: "^CNXMEDIA", kite: "NIFTY MEDIA" },
  { name: "Nifty Metal", symbol: "^CNXMETAL", kite: "NIFTY METAL" },
  { name: "Nifty Energy", symbol: "^CNXENERGY", kite: "NIFTY ENERGY" },
  { name: "Nifty Oil & Gas", symbol: "NIFTY_OIL_AND_GAS.NS", kite: "NIFTY OIL AND GAS" },
  { name: "Nifty Commodities", symbol: "^CNXCMDT", kite: "NIFTY COMMODITIES" },
  { name: "Nifty Infra", symbol: "^CNXINFRA", kite: "NIFTY INFRA" },
  { name: "Nifty Realty", symbol: "^CNXREALTY", kite: "NIFTY REALTY" },
  { name: "Nifty PSE", symbol: "^CNXPSE", kite: "NIFTY PSE" },
  { name: "Nifty MNC", symbol: "^CNXMNC", kite: "NIFTY MNC" },
] as const;

const weekNo = (d: string) => Math.floor((Date.parse(`${d}T00:00:00Z`) / 864e5 + 3) / 7); // weeks start on Monday
/** Index of the last trading day of each week. */
export const weekEnds = (dates: string[]) => dates.flatMap((d, i) => (i === dates.length - 1 || weekNo(dates[i + 1]!) !== weekNo(d) ? [i] : []));

/** Prices on the given dates; a missing day takes the price before it, null before the first. */
export function onDates(prices: Map<string, number>, dates: string[]): Array<number | null> {
  let last: number | null = null;
  return dates.map(d => (last = prices.get(d) ?? last));
}

export type RotationPoint = { x: number; y: number } | null;

/** One point per week, null until the line has SLOW_W + MOM_W weeks. line and bench: weekly, same length. */
export function rotation(line: Array<number | null>, bench: number[]): RotationPoint[] {
  const kf = 2 / (FAST_W + 1), ks = 2 / (SLOW_W + 1), ratio: number[] = [];
  let fast = NaN, slow = NaN, n = 0;
  return line.map((v, i) => {
    if (v == null || !bench[i]) return null;
    const rs = v / bench[i]!;
    fast = n ? rs * kf + fast * (1 - kf) : rs;
    slow = n ? rs * ks + slow * (1 - ks) : rs;
    const x = (100 * fast) / slow;
    ratio.push(x);
    n++;
    return n < SLOW_W + MOM_W ? null : { x: round(x), y: round((100 * x) / ratio[n - 1 - MOM_W]!) };
  });
}
const round = (v: number) => Math.round(v * 1000) / 1000;

/** The first week with a point, or -1. */
export const firstPoint = (pts: RotationPoint[]) => pts.findIndex(p => p !== null);
