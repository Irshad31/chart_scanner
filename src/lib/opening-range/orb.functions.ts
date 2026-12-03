import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getStocks, stocksVersion } from "@/lib/stock-list";
import { fetchBars, fetchUniverse } from "@/lib/base-scanner/yahoo";
import type { Candle, RawStock } from "@/lib/base-scanner/types";
import { finishedBars, openedNearClose, scanOrb, withVwap } from "./engine";
import { QUIET, quietChart, scanQuietBases } from "./quiet-base";
import type { OrbBar, OrbScan, QuietBar, QuietScan } from "./types";

// The last 5-min download (about 11 sessions), kept for one candle so switching
// sessions or opening a chart does not fetch the whole list again. `now` is when
// the download started: a candle still building then must stay unfinished.
const CACHE_MS = 5 * 60 * 1000;
type Download = { at: number; now: string; version: number; stocks: RawStock[]; nifty: Candle[]; scans: Map<number, OrbScan> };
let cached: Download | null = null;
let loading: { version: number; job: Promise<Download> } | null = null;
const istNow = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " ");

async function download(version: number): Promise<Download> {
  const at = Date.now(), now = istNow();
  const [stocks, nifty] = await Promise.all([fetchUniverse(getStocks(), "5m"), fetchBars("^NSEI", "5m").catch(() => [] as Candle[])]);
  if (!stocks.length) throw new Error("Yahoo Finance data is temporarily unavailable");
  return (cached = { at, now, version, stocks, nifty, scans: new Map() });
}
// `forBase`: the quiet-base scan only needs past days and today's 9:15 candle from
// this download, so once that candle has closed it can be up to an hour old.
function load(force: boolean, forBase = false) {
  const version = stocksVersion(), opened = cached && cached.now.slice(0, 10) === istNow().slice(0, 10) && cached.now.slice(11) >= "09:20";
  const maxAge = forBase && opened ? 12 * CACHE_MS : CACHE_MS;
  if (!force && cached && cached.version === version && Date.now() - cached.at < maxAge) return Promise.resolve(cached);
  if (loading?.version === version) return loading.job; // two tabs share one download
  const job = download(version).finally(() => { if (loading?.job === job) loading = null; });
  loading = { version, job };
  return job;
}

export const scanOpeningRange = createServerFn({ method: "GET" })
  .inputValidator((input: { sessionOffset?: number; refresh?: boolean; forBase?: boolean } | undefined) =>
    z.object({ sessionOffset: z.number().int().min(0).max(9).default(0), refresh: z.boolean().default(false), forBase: z.boolean().default(false) }).default({}).parse(input))
  .handler(async ({ data }) => {
    const d = await load(data.refresh, data.forBase);
    let scan = d.scans.get(data.sessionOffset);
    if (!scan) d.scans.set(data.sessionOffset, (scan = scanOrb({ stocks: d.stocks, nifty: d.nifty, now: d.now, sessionOffset: data.sessionOffset, requested: getStocks().length })));
    return scan;
  });

// Quiet bases: 1-min bars, only for the stocks that opened near yesterday's close
// (found in the 5-min download). Kept for a minute per session.
const QUIET_CACHE_MS = 60 * 1000;
type Quiet = { at: number; now: string; version: number; candles: Map<string, Candle[]>; scan: QuietScan };
const quiet = new Map<string, Quiet>(), quietJobs = new Map<string, Promise<Quiet>>();
async function scanQuiet(session: string, d: Download, sessions: string[]): Promise<Quiet> {
  const at = Date.now(), now = istNow(), near = openedNearClose(d.stocks, session, sessions, d.now, QUIET.maxGapPct);
  const bars = new Map((await fetchUniverse(near, "1m")).map(s => [s.symbol, s.candles]));
  if (near.length && !bars.size) throw new Error("Yahoo Finance 1-min data is temporarily unavailable");
  const scan = scanQuietBases(near.map(s => ({ ...s, candles: bars.get(s.symbol) ?? [] })), session, now);
  const fresh = { at, now, version: d.version, candles: bars, scan };
  for (const [k, q] of quiet) if (at - q.at > CACHE_MS) quiet.delete(k);
  quiet.set(session, fresh);
  return fresh;
}

export const scanQuietBase = createServerFn({ method: "GET" })
  .inputValidator((input: { sessionOffset?: number; refresh?: boolean } | undefined) =>
    z.object({ sessionOffset: z.number().int().min(0).max(9).default(0), refresh: z.boolean().default(false) }).default({}).parse(input))
  .handler(async ({ data }): Promise<QuietScan> => {
    const d = await load(false, true), sessions = [...new Set((d.nifty.length ? d.nifty : d.stocks.flatMap(s => s.candles)).map(b => b.date.slice(0, 10)))].sort();
    const session = sessions[Math.max(0, sessions.length - 1 - data.sessionOffset)] ?? "", hit = quiet.get(session);
    if (!data.refresh && hit && hit.version === d.version && Date.now() - hit.at < QUIET_CACHE_MS) return hit.scan;
    let job = quietJobs.get(session);
    if (!job) quietJobs.set(session, (job = scanQuiet(session, d, sessions).finally(() => quietJobs.delete(session))));
    return (await job).scan;
  });

const chartInput = (input: { symbol: string; session: string }) =>
  z.object({ symbol: z.string().trim().min(1).max(60).regex(/^[A-Z0-9.&^-]+$/), session: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(input);

/** One session's finished 1-min bars for the chart. */
export const loadQuietChart = createServerFn({ method: "GET" })
  .inputValidator(chartInput)
  .handler(async ({ data }): Promise<QuietBar[]> => {
    const q = quiet.get(data.session), hit = q?.candles.get(data.symbol);
    return quietChart(hit ?? (await fetchBars(data.symbol, "1m")), data.session, hit && q ? q.now : istNow());
  });

/** One session's finished 5-min bars for the chart. */
export const loadOrbChart = createServerFn({ method: "GET" })
  .inputValidator(chartInput)
  .handler(async ({ data }): Promise<OrbBar[]> => {
    const hit = cached?.stocks.find(s => s.symbol === data.symbol)?.candles, now = hit && cached ? cached.now : istNow();
    return withVwap(finishedBars(hit ?? (await fetchBars(data.symbol, "5m")), now).filter(b => b.date.startsWith(data.session)));
  });
