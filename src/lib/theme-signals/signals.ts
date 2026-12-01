// Theme signals: the clues a theme (sector) tends to show before a big move, worked out
// from Screener quarterly results and daily candles. Pure functions (no I/O), so they are
// tested with `node --test` and shared by the server function.
//
// 1. Earnings improving across the group  2. Near 52-week highs without much gain yet
// 3. Volume rising before price            4. More stocks joining in, theme beating the market
// 5. A trigger: not detectable from data; "check the news" flags a move earnings don't back.

/** Every threshold, in one place (the page shows them in tooltips). */
export const RULES = {
  growth: 15, // % YoY sales and net profit for a stock to count as improving
  earnPass: 0.4, // share of reporting stocks improving
  minReporters: 3, // a quarter is judged only once this many stocks (and half the theme) reported it
  nearDown: 10, // % below the 52-week high
  nearMaxGain3m: 15, // % 3-month return, at most
  nearPass: 0.4,
  volX: 1.5, // 5-session average volume ÷ 1-year average
  volFlat: 5, // |5-session % change|, at most
  volPass: 0.3,
  upPass: 0.7, // share of stocks up over 5 sessions
  newsSales: 10, // median sales growth % under which a move "isn't backed by earnings"
  running: 15, // 3-month return − index's, in points, from which a theme has "already run"
  minBars: 64, // daily bars needed for the price clues (63 sessions ≈ 3 months)
} as const;

export type Quarter = { q: string; sales: number | null; pat: number | null };
export type DailyBar = { c: number; h: number; v: number };
export type StockInput = {
  symbol: string; name: string; sector: string;
  quarters: Quarter[]; // oldest first
  latestSalesYoY: number | null; latestPatYoY: number | null; // stock list figures, used without quarterly history
  bars: DailyBar[] | null; // daily, oldest first
  high52: number | null; price: number | null;
};
export type QuarterResult = { q: string; salesYoY: number | null; patYoY: number | null; improving: boolean | null };
export type StockSignal = {
  symbol: string; name: string;
  salesYoY: number | null; patYoY: number | null; improving: boolean | null; // latest quarter
  quarterly: QuarterResult[]; // quarters with a year-ago figure to compare with
  down: number | null; // % below the 52-week high (0 = at it)
  r1w: number | null; r1m: number | null; r3m: number | null; // % over 5, 21, 63 sessions
  volX: number | null; // 5-session average volume ÷ 1-year average
  near: boolean; volume: boolean;
};
export type Clue = { pass: boolean; hit: number; of: number };
export type ThemeSignal = {
  theme: string; stocks: number;
  earnings: Clue & { history: boolean; quarter: string | null; byQuarter: Array<{ q: string; hit: number; of: number }> };
  nearHighs: Clue & { medianDown: number | null; median3m: number | null };
  volume: Clue & { medianVolX: number | null };
  joining: Clue & { median1w: number | null; index1w: number | null; lag1m: boolean; lag3m: boolean };
  score: number; // clues 1–4 passed
  checkNews: boolean; running: boolean;
  r3m: number | null; rs3m: number | null; // equal-weight 3-month return, and minus the index's
  closeness: number; // 0–1, how near the theme is to passing all four (tie-break)
  members: StockSignal[];
};
export type IndexReturns = { r1w: number | null; r1m: number | null; r3m: number | null };

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return round(s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2);
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const nums = (xs: Array<number | null>) => xs.filter((x): x is number => x != null);
const yearAgo = (q: string) => `${Number(q.slice(0, 4)) - 1}${q.slice(4)}`;

/** % growth from `ago` to `now`, to 0.1; null without a positive base. */
export function yoy(now: number | null, ago: number | null): number | null {
  if (now == null || ago == null || ago <= 0) return null;
  return round((now / ago - 1) * 100, 1);
}

/** Sales up 15%+ and net profit up 15%+ (or a loss a year ago turned into a profit). */
export function improving(salesYoY: number | null, patNow: number | null, patAgo: number | null, patYoY: number | null): boolean | null {
  if (salesYoY == null) return null;
  const profit = patAgo != null && patAgo <= 0 ? patNow != null && patNow > 0 : patYoY != null && patYoY >= RULES.growth;
  return salesYoY >= RULES.growth && profit;
}

/** % change of the last close over `n` sessions. */
const change = (c: number[], n: number) => (c.length > n && c[c.length - 1 - n]! > 0 ? round((c[c.length - 1]! / c[c.length - 1 - n]! - 1) * 100) : null);

export function stockSignal(s: StockInput): StockSignal {
  const byDate = new Map(s.quarters.map(x => [x.q, x]));
  const quarterly: QuarterResult[] = s.quarters.flatMap(x => {
    const ago = byDate.get(yearAgo(x.q));
    if (!ago) return [];
    const salesYoY = yoy(x.sales, ago.sales), patYoY = yoy(x.pat, ago.pat);
    return [{ q: x.q, salesYoY, patYoY, improving: improving(salesYoY, x.pat, ago.pat, patYoY) }];
  });
  const latest = quarterly.at(-1);
  const salesYoY = latest ? latest.salesYoY : s.latestSalesYoY, patYoY = latest ? latest.patYoY : s.latestPatYoY;

  let down: number | null = null, r1w: number | null = null, r1m: number | null = null, r3m: number | null = null, volX: number | null = null;
  if (s.bars && s.bars.length >= RULES.minBars) {
    const c = s.bars.map(b => b.c), v = s.bars.map(b => b.v);
    r1w = change(c, 5); r1m = change(c, 21); r3m = change(c, 63);
    const year = mean(v.slice(-250)), week = mean(v.slice(-5));
    volX = year && week != null ? round(week / year) : null;
    const price = s.price ?? c[c.length - 1]!;
    down = s.high52 ? round(Math.max(0, (1 - price / s.high52) * 100)) : null;
  }
  return {
    symbol: s.symbol, name: s.name, salesYoY, patYoY,
    improving: latest ? latest.improving : improving(salesYoY, null, null, patYoY),
    quarterly, down, r1w, r1m, r3m, volX,
    near: down != null && r3m != null && down <= RULES.nearDown && r3m <= RULES.nearMaxGain3m,
    volume: volX != null && r1w != null && volX >= RULES.volX && Math.abs(r1w) <= RULES.volFlat,
  };
}

function earningsClue(members: StockSignal[]): ThemeSignal["earnings"] {
  const withHistory = members.filter(m => m.quarterly.length >= 1);
  if (!withHistory.length) {
    const known = members.filter(m => m.improving != null);
    return { pass: false, hit: known.filter(m => m.improving).length, of: known.length, history: false, quarter: null, byQuarter: [] };
  }
  const dates = [...new Set(withHistory.flatMap(m => m.quarterly.filter(x => x.improving != null).map(x => x.q)))].sort();
  const counts = dates.map(q => {
    const res = withHistory.flatMap(m => m.quarterly.filter(x => x.q === q && x.improving != null));
    return { q, hit: res.filter(x => x.improving).length, of: res.length };
  });
  // Judge the latest quarter enough of the theme has reported (results come in over weeks).
  const enough = Math.max(RULES.minReporters, Math.ceil(withHistory.length / 2));
  let j = counts.length - 1;
  while (j >= 0 && counts[j]!.of < enough) j--;
  const share = (k: number) => (counts[k] && counts[k]!.of ? counts[k]!.hit / counts[k]!.of : 0);
  const judged = counts[j] ?? counts.at(-1) ?? { q: null, hit: 0, of: 0 };
  return {
    pass: j >= 1 && share(j) >= RULES.earnPass && share(j) > share(j - 1),
    hit: judged.hit, of: judged.of, history: true, quarter: j >= 0 ? counts[j]!.q : null, byQuarter: counts.slice(-4),
  };
}

export function themeSignals(stocks: StockInput[], index: IndexReturns, minStocks = 3): ThemeSignal[] {
  const groups = new Map<string, StockInput[]>();
  for (const s of stocks) (groups.get(s.sector) ?? groups.set(s.sector, []).get(s.sector)!).push(s);
  const out: ThemeSignal[] = [];
  for (const [theme, list] of groups) {
    if (list.length < minStocks) continue;
    const members = list.map(stockSignal);
    const priced = members.filter(m => m.r1w != null);
    const of = priced.length, frac = (hit: number, n: number) => (n ? hit / n : 0);

    const earnings = earningsClue(members);
    const nearHit = priced.filter(m => m.near).length;
    const nearHighs = { pass: frac(nearHit, of) >= RULES.nearPass, hit: nearHit, of, medianDown: median(nums(priced.map(m => m.down))), median3m: median(nums(priced.map(m => m.r3m))) };
    const volHit = priced.filter(m => m.volume).length;
    const volume = { pass: of > 0 && frac(volHit, of) >= RULES.volPass, hit: volHit, of, medianVolX: median(nums(priced.map(m => m.volX))) };
    const upHit = priced.filter(m => m.r1w! > 0).length, median1w = median(nums(priced.map(m => m.r1w)));
    const m1m = median(nums(priced.map(m => m.r1m))), m3m = nearHighs.median3m;
    const joining = {
      pass: frac(upHit, of) >= RULES.upPass && median1w != null && median1w > (index.r1w ?? 0), hit: upHit, of, median1w, index1w: index.r1w,
      lag1m: m1m != null && index.r1m != null && m1m < index.r1m, lag3m: m3m != null && index.r3m != null && m3m < index.r3m,
    };

    const r3mMean = mean(nums(priced.map(m => m.r3m))), r3m = r3mMean == null ? null : round(r3mMean);
    const rs3m = r3m != null && index.r3m != null ? round(r3m - index.r3m) : null;
    const salesMedian = median(nums(members.map(m => m.salesYoY)));
    const close = (c: Clue, need: number) => (c.of ? Math.min(1, c.hit / c.of / need) : 0);
    out.push({
      theme, stocks: list.length, earnings, nearHighs, volume, joining,
      score: [earnings, nearHighs, volume, joining].filter(c => c.pass).length,
      checkNews: joining.pass && salesMedian != null && salesMedian < RULES.newsSales,
      running: rs3m != null && rs3m >= RULES.running, r3m, rs3m,
      closeness: round((close(earnings, RULES.earnPass) + close(nearHighs, RULES.nearPass) + close(volume, RULES.volPass) + close(joining, RULES.upPass)) / 4, 3),
      members,
    });
  }
  return out.sort((a, b) => Number(a.running) - Number(b.running) || b.score - a.score || b.closeness - a.closeness || a.theme.localeCompare(b.theme));
}
