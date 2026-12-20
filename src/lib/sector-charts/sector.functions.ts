import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getStocks, isKnownStock, sectorGroups } from "@/lib/stock-list";
import { rsBySpans, scoreLeadership, type Leadership, type LeadershipInput, type LeadershipParams, type RsSpan } from "./leadership";
import { fetchLiveQuote } from "./market-data";
import { getChart } from "./chart-cache";
import { changePct, sectorLine, stageHistory, stageMembers, type Stage, type StageRun } from "./stages";
import { NIFTY_SECTORS, SLOW_W, MOM_W, onDates, weekEnds } from "./rotation";
import { rsStrongRanges, type RsStrong } from "./rs-strength";
import type { StockInfo } from "@/lib/stock-types";
import { BENCHMARK_SYMBOLS, DAILY_PERIODS, DATA_SOURCES, EXCHANGES, PERIODS, TIMEFRAMES, downFromHigh, fitPeriod, isIntraday, type DataSource, type Exchange, type Period, type StockChart, type Timeframe } from "./types";
const symbol = z.string().trim().min(1).max(60).regex(/^[A-Z0-9.&^-]+$/);

export const listSectors = createServerFn({ method: "GET" }).handler(async () => sectorGroups());

export const loadStockChart = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; exchange?: string; timeframe?: string; period?: string; refresh?: boolean; source?: string }) =>
    z.object({ symbol, exchange: z.enum(EXCHANGES).default("NSE"), timeframe: z.enum(TIMEFRAMES).default("5m"), period: z.enum(PERIODS).default("1S"), refresh: z.boolean().default(false), source: z.enum(DATA_SOURCES).default("yahoo") }).parse(input))
  .handler(async ({ data }) => {
    if (!isKnownStock(data.symbol) && !data.symbol.startsWith("^") && !BENCHMARK_SYMBOLS.has(data.symbol)) throw new Error(`${data.symbol} is not in the stock list`);
    return getChart(data.symbol, data.exchange, data.timeframe, fitPeriod(data.timeframe, data.period), data.refresh, data.source);
  });

// The exchange's own quote for one stock (used by the Focus view's quote panel).
export const loadLiveQuote = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; exchange?: string; source?: string }) => z.object({ symbol, exchange: z.enum(EXCHANGES).default("NSE"), source: z.enum(DATA_SOURCES).default("yahoo") }).parse(input))
  .handler(async ({ data }) => {
    if (!isKnownStock(data.symbol)) throw new Error(`${data.symbol} is not in the stock list`);
    const base = await getChart(data.symbol, data.exchange, "5m", "1S", false, data.source);
    // Use the exchange that actually served the bars (it may have fallen back to the other one).
    // Exchange APIs want the bare symbol ("SCAGRO", not "SCAGRO.BO").
    return fetchLiveQuote(data.symbol.replace(/\.(NS|BO)$/, ""), base.exchange, base.quote);
  });

/** Per-stock figures for the Sector overview page. */
/** w1: % change over the last 5 trading days (daily closes). */
export type StockStat = { symbol: string; chg: number | null; day: number | null; off52: number | null; w1: number | null };

// Daily period change and today's change for up to 50 stocks per call (the page
// sends batches). Uses the same cache as the charts, so opening a sector after is instant.
export const loadSectorStats = createServerFn({ method: "POST" })
  .inputValidator((input: { symbols: string[]; exchange?: string; period?: string; source?: string }) =>
    z.object({ symbols: z.array(symbol).min(1).max(50), exchange: z.enum(EXCHANGES).default("NSE"), period: z.enum(DAILY_PERIODS).default("1Y"), source: z.enum(DATA_SOURCES).default("yahoo") }).parse(input))
  .handler(async ({ data }) => {
    const todo = data.symbols.filter(isKnownStock);
    const out: StockStat[] = [];
    let next = 0;
    const worker = async () => {
      while (next < todo.length) {
        const sym = todo[next++]!;
        try {
          const c = await getChart(sym, data.exchange, "1d", data.period, false, data.source);
          const b = c.bars, w1 = b.length > 5 ? Math.round((b[b.length - 1]!.c / b[b.length - 6]!.c - 1) * 10000) / 100 : null;
          out.push({ symbol: sym, chg: c.periodChangePct, day: c.quote.changePct, off52: downFromHigh(c.quote.price, c.quote.high52), w1 });
        } catch {
          out.push({ symbol: sym, chg: null, day: null, off52: null, w1: null });
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker)); // 8 Yahoo requests at a time
    return out;
  });

// Leadership settings from the page; ranges checked again by normalizeLeadershipParams.
const paramsSchema = z.object({
  weights: z.record(z.string(), z.number().min(0).max(100)).optional(), rsPeriods: z.record(z.string(), z.number().min(0).max(100)).optional(),
  rsPeerShare: z.number().optional(), highFull: z.number().optional(), highZero: z.number().optional(), accVolX: z.number().optional(), accDays: z.number().optional(),
  earnFull: z.number().optional(), extOk: z.number().optional(), extZero: z.number().optional(), strong: z.number().optional(), average: z.number().optional(),
}).partial().optional();

// Leadership score for one sector's stocks: daily 1Y candles (shared chart cache) +
// Screener fundamentals, ranked within the list given.
/**
 * Days the RS line (stock close ÷ benchmark close, matched by day) made a new high over the
 * daily bars given (1Y → a 52-week high). Skips the first 60 sessions (too little history to
 * call a high) and keeps dots at least 10 sessions apart so a run of highs shows as a few dots.
 */
function rsHighDays(bars: StockChart["bars"], bench: StockChart["bars"]): string[] {
  const IST = 5.5 * 3600, day = (t: number) => new Date((t + IST) * 1000).toISOString().slice(0, 10);
  const idx = new Map(bench.map(b => [day(b.t), b.c]));
  const out: string[] = [];
  let max = -Infinity, last = -99;
  bars.forEach((b, i) => {
    const ic = idx.get(day(b.t));
    if (!ic) return;
    const rs = b.c / ic;
    if (rs > max) { if (i >= 60 && i - last >= 10) { out.push(day(b.t)); last = i; } max = rs; }
  });
  return out;
}

/** Periods the RS line (stock ÷ benchmark, matched by day) was relatively strong: the green zones on daily charts. */
function rsStrongDays(bars: StockChart["bars"], bench: StockChart["bars"]): RsStrong[] {
  const IST = 5.5 * 3600, day = (t: number) => new Date((t + IST) * 1000).toISOString().slice(0, 10);
  const idx = new Map(bench.map(b => [day(b.t), b.c]));
  const days = bars.map(b => day(b.t));
  return rsStrongRanges(days, bars.map((b, i) => { const ic = idx.get(days[i]!); return ic ? b.c / ic : null; }));
}

/**
 * Where the RS line (stock ÷ benchmark, daily closes matched by day) stands against its own
 * high over the last 250 sessions: % below it (0 = at the high) and whether the latest
 * session set a new high. Null with under 20 matched sessions.
 */
function rsVsHigh(bars: StockChart["bars"], bench: StockChart["bars"]): { rsDown: number; rsNewHigh: boolean } | null {
  const IST = 5.5 * 3600, day = (t: number) => new Date((t + IST) * 1000).toISOString().slice(0, 10);
  const idx = new Map(bench.map(b => [day(b.t), b.c]));
  const rs = bars.slice(-250).flatMap(b => { const ic = idx.get(day(b.t)); return ic ? [b.c / ic] : []; });
  if (rs.length < 20) return null;
  const last = rs[rs.length - 1]!, max = Math.max(...rs), priorMax = Math.max(...rs.slice(0, -1));
  return { rsDown: Math.round(Math.max(0, (1 - last / max) * 100) * 100) / 100, rsNewHigh: rs.length >= 60 && last >= priorMax };
}

export const loadLeadership = createServerFn({ method: "POST" })
  .inputValidator((input: { symbols: string[]; exchange?: string; source?: string; params?: Partial<LeadershipParams>; rsBench?: string }) =>
    z.object({
      symbols: z.array(symbol).min(1).max(150), exchange: z.enum(EXCHANGES).default("NSE"), source: z.enum(DATA_SOURCES).default("yahoo"),
      params: paramsSchema, rsBench: z.string().refine(s => BENCHMARK_SYMBOLS.has(s)).optional(),
    }).parse(input))
  .handler(async ({ data }): Promise<{ scores: Leadership[]; index: string }> => {
    const indexSymbol = data.exchange === "BSE" ? "BSE-500.BO" : "^CRSLDX"; // RS vs the broad market
    const index = await getChart(indexSymbol, data.exchange, "1d", "1Y", false, data.source);
    // the RS-line dots follow the page's "RS vs" choice (may differ from the scoring index)
    const rsIndex = data.rsBench && data.rsBench !== indexSymbol ? await getChart(data.rsBench, data.exchange, "1d", "1Y", false, data.source).catch(() => index) : index;
    const info = new Map(getStocks().map(s => [s.symbol, s.info]));
    const todo = data.symbols.filter(isKnownStock);
    const inputs: Parameters<typeof scoreLeadership>[0] = [];
    let next = 0;
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (next < todo.length) {
        const sym = todo[next++]!;
        try {
          const c = await getChart(sym, data.exchange, "1d", "1Y", false, data.source);
          inputs.push({ symbol: sym, bars: c.bars, price: c.quote.price, high52: c.quote.high52, info: info.get(sym) });
        } catch { /* no data: left out of the ranking */ }
      }
    }));
    const highs = new Map(inputs.map(x => [x.symbol, rsHighDays(x.bars, rsIndex.bars)]));
    const strong = new Map(inputs.map(x => [x.symbol, rsStrongDays(x.bars, rsIndex.bars)]));
    const scores = scoreLeadership(inputs, index.bars.map(b => b.c), data.params as Partial<LeadershipParams> | undefined).map(s => ({ ...s, rsHighs: highs.get(s.symbol) ?? [], rsStrong: strong.get(s.symbol) ?? [] }));
    return { scores, index: data.exchange === "BSE" ? "BSE 500" : "Nifty 500" };
  });

/** One stock on the Leadership board: shared facts plus both scorings. */
export type BoardScore = Pick<Leadership, "score" | "tier" | "parts" | "max"> & { rank: number; place: number };
export type BoardRow = {
  symbol: string; name: string; sector: string; sectorSize: number;
  sector_: BoardScore; // scored within its sector (same as Sector charts)
  market: BoardScore; // scored against every stock
  good: string[]; bad: string[]; rsVsIndex: number;
  rsBy: Leadership["rsBy"]; rsHighs: string[]; // 1W/1M/3M RS chips and the RS-line dots, for the chart scanner
  rsStrong: RsStrong[]; // relatively strong periods (green zones), for the chart scanner
  chg1y: number | null; off52: number | null; mcap: number | null; pe: number | null;
  info?: StockInfo | undefined; // Screener fundamentals (MCap, Sales, PAT, result date) for the scanner
};

// Every stock, scored both ways. The page warms the daily 1Y cache first (loadSectorStats
// with period 1Y uses the same cache entries), so this is quick.
export const loadLeadershipBoard = createServerFn({ method: "POST" })
  .inputValidator((input: { exchange?: string; source?: string; params?: Partial<LeadershipParams> }) =>
    z.object({ exchange: z.enum(EXCHANGES).default("NSE"), source: z.enum(DATA_SOURCES).default("yahoo"), params: paramsSchema }).parse(input))
  .handler(async ({ data }): Promise<{ rows: BoardRow[]; index: string; missing: number }> => {
    const params = data.params as Partial<LeadershipParams> | undefined;
    const index = await getChart(data.exchange === "BSE" ? "BSE-500.BO" : "^CRSLDX", data.exchange, "1d", "1Y", false, data.source);
    const idxCloses = index.bars.map(b => b.c);
    const stocks = getStocks();
    const got = new Map<string, { input: LeadershipInput; chart: StockChart }>();
    let next = 0;
    await Promise.all(Array.from({ length: 16 }, async () => {
      while (next < stocks.length) {
        const st = stocks[next++]!;
        try {
          const c = await getChart(st.symbol, data.exchange, "1d", "1Y", false, data.source);
          got.set(st.symbol, { chart: c, input: { symbol: st.symbol, bars: c.bars, price: c.quote.price, high52: c.quote.high52, info: st.info } });
        } catch { /* no data: left out */ }
      }
    }));
    // stocks with too little history to score (under 2 daily candles) are left out
    const listed = stocks.filter(s => (got.get(s.symbol)?.input.bars.length ?? 0) >= 2);
    const bySector = new Map<string, typeof listed>();
    for (const s of listed) (bySector.get(s.sector) ?? bySector.set(s.sector, []).get(s.sector)!).push(s);
    // (a) within each sector
    const sec = new Map<string, Leadership>();
    for (const list of bySector.values()) for (const l of scoreLeadership(list.map(s => got.get(s.symbol)!.input), idxCloses, params)) sec.set(l.symbol, l);
    // (b) against every stock
    const mkt = new Map(scoreLeadership(listed.map(s => got.get(s.symbol)!.input), idxCloses, params).map(l => [l.symbol, l]));
    // overall rank and place within the sector, for each scoring
    const order = (m: Map<string, Leadership>) => {
      const rank = new Map([...m.values()].sort((a, b) => b.score - a.score || b.rsVsIndex - a.rsVsIndex).map((l, i) => [l.symbol, i + 1]));
      const place = new Map<string, number>();
      for (const list of bySector.values()) list.map(s => m.get(s.symbol)!).sort((a, b) => b.score - a.score || b.rsVsIndex - a.rsVsIndex).forEach((l, i) => place.set(l.symbol, i + 1));
      return { rank, place };
    };
    const oa = order(sec), ob = order(mkt);
    const pick = (l: Leadership, o: ReturnType<typeof order>): BoardScore => ({ score: l.score, tier: l.tier, parts: l.parts, max: l.max, rank: o.rank.get(l.symbol)!, place: o.place.get(l.symbol)! });
    const rows: BoardRow[] = listed.map(s => {
      const a = sec.get(s.symbol)!, b = mkt.get(s.symbol)!, c = got.get(s.symbol)!.chart;
      return {
        symbol: s.symbol, name: s.name, sector: s.sector, sectorSize: bySector.get(s.sector)!.length,
        sector_: pick(a, oa), market: pick(b, ob), good: a.good, bad: a.bad, rsVsIndex: a.rsVsIndex, rsBy: a.rsBy, rsHighs: rsHighDays(c.bars, index.bars), rsStrong: rsStrongDays(c.bars, index.bars),
        chg1y: c.periodChangePct, off52: downFromHigh(c.quote.price, c.quote.high52), mcap: s.info?.marketCapCr ?? null, pe: s.info?.pe ?? null, info: s.info,
      };
    });
    return { rows, index: data.exchange === "BSE" ? "BSE 500" : "Nifty 500", missing: stocks.length - listed.length };
  });

/** One stock on the "Near 52W high" page. */
export type NearHighRow = {
  symbol: string; name: string; sector: string; sme: boolean;
  price: number; high52: number; down: number; // % below the 52-week high (0 = at the high)
  highDate: string | null; // day of the highest daily candle of the last 250 (YYYY-MM-DD, IST)
  newHigh: boolean; // that candle is the latest one
  d1: number | null; chg1y: number | null; rsBy: Record<RsSpan, number | null>; mcap: number | null; pe: number | null;
  info?: StockInfo | undefined; // Screener fundamentals for the scanner
  rsHighs: string[]; // days of new 52-week RS highs vs the index (blue dots on daily charts)
  rsStrong: RsStrong[]; // relatively strong periods vs the index (green zones on daily charts)
  rsDown: number | null; // % the RS line (÷ index) is below its 52-week high (0 = at it)
  rsNewHigh: boolean; // the RS line set a new 52-week high on the latest session
};

// Every stock's distance from its 52-week high, from the shared daily 1Y chart cache
// (the page warms it in batches first, like the Leadership board).
export const loadNearHighs = createServerFn({ method: "POST" })
  .inputValidator((input: { exchange?: string; source?: string }) =>
    z.object({ exchange: z.enum(EXCHANGES).default("NSE"), source: z.enum(DATA_SOURCES).default("yahoo") }).parse(input))
  .handler(async ({ data }): Promise<{ rows: NearHighRow[]; index: string; asOf: string | null; missing: number }> => {
    const IST = 5.5 * 3600, day = (t: number) => new Date((t + IST) * 1000).toISOString().slice(0, 10);
    const index = await getChart(data.exchange === "BSE" ? "BSE-500.BO" : "^CRSLDX", data.exchange, "1d", "1Y", false, data.source);
    const idxCloses = index.bars.map(b => b.c);
    const stocks = getStocks(), rows: NearHighRow[] = [];
    let next = 0;
    await Promise.all(Array.from({ length: 16 }, async () => {
      while (next < stocks.length) {
        const st = stocks[next++]!;
        try {
          const c = await getChart(st.symbol, data.exchange, "1d", "1Y", false, data.source);
          const last = c.bars.slice(-250);
          if (!last.length) continue;
          let hi = 0;
          last.forEach((b, i) => { if (b.h >= last[hi]!.h) hi = i; });
          const high52 = Math.max(c.quote.high52 ?? 0, last[hi]!.h), price = c.quote.price, rv = rsVsHigh(c.bars, index.bars);
          rows.push({
            symbol: st.symbol, name: st.name, sector: st.sector, sme: st.info?.sme ?? false,
            price, high52, down: -(downFromHigh(price, high52) ?? 0),
            highDate: day(last[hi]!.t), newHigh: hi === last.length - 1,
            d1: c.quote.changePct, chg1y: c.periodChangePct, rsBy: rsBySpans(c.bars.map(b => b.c), idxCloses), mcap: st.info?.marketCapCr ?? null, pe: st.info?.pe ?? null,
            info: st.info,
            rsHighs: rsHighDays(c.bars, index.bars), rsStrong: rsStrongDays(c.bars, index.bars),
            rsDown: rv?.rsDown ?? null, rsNewHigh: rv?.rsNewHigh ?? false,
          });
        } catch { /* no data: left out */ }
      }
    }));
    rows.sort((a, b) => a.down - b.down || a.symbol.localeCompare(b.symbol));
    return { rows, index: data.exchange === "BSE" ? "BSE 500" : "Nifty 500", asOf: index.bars.length ? day(index.bars.at(-1)!.t) : null, missing: stocks.length - rows.length };
  });

/** One sector in the "Sector strength" section. */
export type SectorStrength = {
  sector: string; stocks: number;
  line: number[]; // sector ÷ index over the last 3 months (63 trading days), for the sparkline
  strength: number; // that ratio's change over 3 months, %
  momentum: number; // its change over the last month, % (rising = gaining strength)
  rank: number; rankAgo: number; // by 3-month strength, now and a month ago
  zone: "Leading" | "Weakening" | "Lagging" | "Improving";
};
/** One sector in the "Stage history" view (its own movement, no index). No runs: too few days of prices.
 * smeOut: its SME stocks that are not counted. line: its average price per day, comma-separated to keep the response small; the first is for dates[from]. */
export type SectorStages = { sector: string; stocks: number; smeOut: number; runs: StageRun[]; next: { stage: Stage; days: number } | null; line: string; from: number };

const istDay = (t: number) => new Date((t + 5.5 * 3600) * 1000).toISOString().slice(0, 10);
const broadIndex = (exchange: Exchange, source: DataSource, refresh = false) => getChart(exchange === "BSE" ? "BSE-500.BO" : "^CRSLDX", exchange, "1d", "1Y", refresh, source);
/** Daily closes by date, for the stocks that have data. */
async function dailyCloses(symbols: string[], exchange: Exchange, source: DataSource, refresh = false) {
  const closes = new Map<string, Map<string, number>>();
  let next = 0;
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (next < symbols.length) {
      const sym = symbols[next++]!;
      try { const c = await getChart(sym, exchange, "1d", "1Y", refresh, source); closes.set(sym, new Map(c.bars.map(b => [istDay(b.t), b.c]))); } catch { /* no data */ }
    }
  }));
  return closes;
}
type Member = { sme: boolean; closes: Map<string, number> };
/** The stocks that have prices. */
const withCloses = (stocks: ReturnType<typeof getStocks>, closes: Map<string, Map<string, number>>): Member[] =>
  stocks.flatMap(s => { const c = closes.get(s.symbol); return c ? [{ sme: s.info?.sme ?? false, closes: c }] : []; });
function stagesOf(sector: string, members: Member[], dates: string[]): SectorStages {
  const used = stageMembers(members), own = sectorLine(used.map(m => m.closes), dates);
  return { sector, stocks: members.length, smeOut: members.length - used.length, ...stageHistory(own, dates), line: own.line.slice(own.from).map(v => v.toFixed(2)).join(","), from: own.from };
}

/** Stage history of one sector (Sector charts). The index only gives the list of trading days. */
export const loadSectorStages = createServerFn({ method: "POST" })
  .inputValidator((input: { sector: string; exchange?: string; source?: string; refresh?: boolean }) =>
    z.object({ sector: z.string().min(1).max(120), exchange: z.enum(EXCHANGES).default("NSE"), source: z.enum(DATA_SOURCES).default("yahoo"), refresh: z.boolean().default(false) }).parse(input))
  .handler(async ({ data }): Promise<{ row: SectorStages; dates: string[] }> => {
    const stocks = getStocks().filter(s => s.sector === data.sector);
    const [index, closes] = await Promise.all([broadIndex(data.exchange, data.source, data.refresh), dailyCloses(stocks.map(s => s.symbol), data.exchange, data.source, data.refresh)]);
    const dates = [...new Set(index.bars.map(b => istDay(b.t)))].sort();
    return { row: stagesOf(data.sector, withCloses(stocks, closes), dates), dates };
  });

/** Weekly closes for the rotation charts: the last trading day of each week (the latest week may be partial). */
export type RotationLines = { weeks: string[]; bench: number[]; rows: Array<{ name: string; stocks?: number; line: Array<number | null> }> };
/** Your sectors (5+ stocks, without SME stocks like the stages); all: the same average over every stock. */
export type SectorRotation = RotationLines & { all: Array<number | null> };
export type StrengthResult = { sectors: SectorStrength[]; stages: SectorStages[]; rotation: SectorRotation; dates: string[]; index: string; asOf: string | null };

const weekly = (dates: string[]) => { const ends = weekEnds(dates); return { weeks: ends.map(i => dates[i]!), pick: (line: Array<number | null>) => ends.map(i => (line[i] == null ? null : Math.round(line[i]! * 1e4) / 1e4)) }; };
/** A sector's average price over its stocks without SME stocks, null before its first price. */
const ownLine = (members: Member[], dates: string[]) => { const { line, from } = sectorLine(stageMembers(members).map(m => m.closes), dates); return line.map((v, i) => (i < from ? null : v)); };


// Each sector's equal-weight daily index ÷ the broad index (Nifty 500 / BSE 500), from the
// shared daily 1Y chart cache. Momentum = change over 21 trading days, strength = over 63.
// Also every sector's past stages as date ranges, from its own movement alone (stages.ts).
export const loadSectorStrength = createServerFn({ method: "POST" })
  .inputValidator((input: { exchange?: string; source?: string }) =>
    z.object({ exchange: z.enum(EXCHANGES).default("NSE"), source: z.enum(DATA_SOURCES).default("yahoo") }).parse(input))
  .handler(async ({ data }): Promise<StrengthResult> => {
    const SHORT = 21, LONG = 63, index = await broadIndex(data.exchange, data.source);
    const idx = new Map(index.bars.map(b => [istDay(b.t), b.c]));
    const dates = [...idx.keys()].sort();
    const stocks = getStocks(), closes = await dailyCloses(stocks.map(s => s.symbol), data.exchange, data.source);
    const bySector = new Map<string, typeof stocks>();
    for (const s of stocks) (bySector.get(s.sector) ?? bySector.set(s.sector, []).get(s.sector)!).push(s);
    const lines = [...bySector].map(([sector, list]) => ({ sector, members: withCloses(list, closes) })).filter(x => x.members.length)
      .map(x => ({ ...x, stocks: x.members.length, own: sectorLine(x.members.map(m => m.closes), dates) }));
    const rows = lines.filter(x => x.stocks >= 3).map(({ sector, stocks, own }) => {
      const rs = own.line.map((v, i) => v / idx.get(dates[i]!)!);
      return { sector, stocks, line: rs.slice(-LONG).map(v => Math.round(v * 1e6) / 1e6), strength: changePct(rs, LONG), momentum: changePct(rs, SHORT), strengthAgo: changePct(rs, LONG, rs.length - 1 - SHORT) };
    });
    const rankOf = (key: "strength" | "strengthAgo") => new Map([...rows].sort((a, b) => b[key] - a[key]).map((r, i) => [r.sector, i + 1]));
    const now = rankOf("strength"), ago = rankOf("strengthAgo");
    const sectors: SectorStrength[] = rows.map(r => ({
      sector: r.sector, stocks: r.stocks, line: r.line, strength: Math.round(r.strength * 100) / 100, momentum: Math.round(r.momentum * 100) / 100,
      rank: now.get(r.sector)!, rankAgo: ago.get(r.sector)!,
      zone: r.strength >= 0 ? (r.momentum >= 0 ? "Leading" : "Weakening") : (r.momentum >= 0 ? "Improving" : "Lagging"),
    }));
    const stages = lines.map(x => stagesOf(x.sector, x.members, dates));
    const wk = weekly(dates), rotation: SectorRotation = {
      weeks: wk.weeks, bench: wk.pick(dates.map(d => idx.get(d)!)) as number[], all: wk.pick(ownLine(lines.flatMap(x => x.members), dates)),
      rows: lines.filter(x => x.stocks >= 5).map(x => ({ name: x.sector, stocks: x.stocks, line: wk.pick(ownLine(x.members, dates)) })),
    };
    return { sectors, stages, rotation, dates, index: data.exchange === "BSE" ? "BSE 500" : "Nifty 500", asOf: dates.at(-1) ?? null };
  });

/** Weekly closes of the Nifty sector indices and Nifty 500, for the second rotation chart. missing: indices without enough history. */
export const loadIndexRotation = createServerFn({ method: "POST" })
  .inputValidator((input: { source?: string }) => z.object({ source: z.enum(DATA_SOURCES).default("yahoo") }).parse(input))
  .handler(async ({ data }): Promise<RotationLines & { missing: string[] }> => {
    const index = await broadIndex("NSE", data.source), dates = [...new Set(index.bars.map(b => istDay(b.t)))].sort();
    const closes = new Map(index.bars.map(b => [istDay(b.t), b.c])), wk = weekly(dates);
    const rows = await Promise.all(NIFTY_SECTORS.map(async ix => {
      try {
        const c = await getChart(ix.symbol, "NSE", "1d", "1Y", false, data.source), line = wk.pick(onDates(new Map(c.bars.map(b => [istDay(b.t), b.c])), dates));
        return line.filter(v => v != null).length >= SLOW_W + MOM_W ? { name: ix.name, line } : null;
      } catch { return null; }
    }));
    return { weeks: wk.weeks, bench: wk.pick(dates.map(d => closes.get(d)!)) as number[], rows: rows.filter(r => r !== null), missing: NIFTY_SECTORS.filter((_, i) => !rows[i]).map(ix => ix.name) };
  });
