// Sector stages: how a sector itself is moving, day by day, joined into date ranges
// ("Weakening 3–17 Nov, Strong since 18 Nov"). No index involved. Pure calculations, no downloads.

export const STAGES = ["Improving", "Strong", "Weakening", "Weak"] as const;
export type Stage = (typeof STAGES)[number];

/** The sector's average price is judged against its own 10-day and 50-day EMA. */
export const FAST = 10, SLOW = 50;
/** A new stage counts once it has held this many trading days; it is then dated from its first day. */
export const HOLD = 3;

export const stageOf = (level: number, fast: number, slow: number): Stage =>
  level >= slow ? (level >= fast ? "Strong" : "Weakening") : (level >= fast ? "Improving" : "Weak");

/** % change of a line over the n steps up to `end`. */
export const changePct = (line: number[], n: number, end = line.length - 1) => (line[end]! / line[end - n]! - 1) * 100;

/** EMA seeded with the simple average of the first n values; NaN before that. */
export function ema(line: number[], n: number): number[] {
  const k = 2 / (n + 1), out: number[] = [];
  let prev = NaN, sum = 0;
  line.forEach((v, i) => {
    if (i < n) { sum += v; if (i === n - 1) prev = sum / n; } else prev = v * k + prev * (1 - k);
    out.push(prev);
  });
  return out;
}

/**
 * The stocks that count in a sector's stages. Every stock has the same weight, so one small SME
 * stock could hide what the rest of the sector does: they count only when there is nothing else.
 */
export function stageMembers<T extends { sme?: boolean | undefined }>(stocks: T[]): T[] {
  const main = stocks.filter(s => !s.sme);
  return main.length ? main : stocks;
}

/**
 * The sector's average price, one value per date, starting at 100. Each day's move is the
 * average return of the members that traded on both days. `from` is the first date with a
 * member's price (later than the first date when every member listed recently).
 */
export function sectorLine(members: Array<Map<string, number>>, dates: string[]): { line: number[]; from: number } {
  let level = 100, from = dates.length;
  const line = [level];
  for (let i = 1; i < dates.length; i++) {
    const rets = members.map(m => { const a = m.get(dates[i - 1]!), b = m.get(dates[i]!); return a && b ? b / a - 1 : null; }).filter((r): r is number => r != null && Math.abs(r) < 0.5);
    if (rets.length && from === dates.length) from = i - 1;
    level *= 1 + (rets.length ? rets.reduce((x, y) => x + y, 0) / rets.length : 0);
    line.push(level);
  }
  return { line, from };
}

/** Drop stages that held for fewer than `hold` days. `next`: a newer stage that has not held long enough yet. */
export function holdStages(raw: Stage[], hold = HOLD): { stages: Stage[]; next: { stage: Stage; days: number } | null } {
  const stages: Stage[] = [];
  let now = raw[0], next: { stage: Stage; days: number } | null = null;
  for (let i = 0; i < raw.length;) {
    let j = i;
    while (j < raw.length && raw[j] === raw[i]) j++;
    const held = j - i >= hold;
    if (held) now = raw[i];
    next = !held && raw[i] !== now ? { stage: raw[i]!, days: j - i } : null;
    for (; i < j; i++) stages.push(now!);
  }
  return { stages, next };
}

export type StageRun = {
  stage: Stage; from: string; to: string; // first and last trading day
  days: number; // trading days
  chg: number; // the sector's own change over those days, %
  cut: boolean; // the history starts here, so the stage may have begun earlier
};

/** A sector's stages as date ranges, oldest first. Empty with under 50 trading days of prices. */
export function stageHistory({ line, from }: { line: number[]; from: number }, dates: string[], hold = HOLD): { runs: StageRun[]; next: { stage: Stage; days: number } | null } {
  const own = line.slice(from), fast = ema(own, FAST), slow = ema(own, SLOW), first = from + SLOW;
  const { stages, next } = holdStages(own.slice(SLOW).map((v, i) => stageOf(v, fast[SLOW + i]!, slow[SLOW + i]!)), hold), runs: StageRun[] = [];
  for (let a = 0; a < stages.length;) {
    let b = a;
    while (b + 1 < stages.length && stages[b + 1] === stages[a]) b++;
    runs.push({ stage: stages[a]!, from: dates[first + a]!, to: dates[first + b]!, days: b - a + 1, chg: Math.round(changePct(line, b - a + 1, first + b) * 100) / 100, cut: a === 0 });
    a = b + 1;
  }
  return { runs, next };
}
