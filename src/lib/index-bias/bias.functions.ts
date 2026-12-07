import { createServerFn } from "@tanstack/react-start";
import { fetchBars } from "@/lib/base-scanner/yahoo";
import type { Timeframe } from "@/lib/base-scanner/types";
import { indexBias, type BiasResult } from "./ema";

// NIFTY 500 (Yahoo ^CRSLDX), EMA 10 vs EMA 21 on two charts:
// - intraday: 5-minute bars, the last ~11 sessions, so EMA 21 is settled from the first bar of the day;
// - daily: daily bars, about 270 sessions.
// The latest bar is the one still forming (today's, on daily), so a bias can change before the bar closes.
// Cached (intraday 30 s, daily 5 min): every open page polls once a minute.
const TTL: Record<"intraday" | "daily", number> = { intraday: 30_000, daily: 5 * 60_000 };
const SOURCE: Record<"intraday" | "daily", Timeframe> = { intraday: "5m", daily: "1d" };
const cache = new Map<string, { at: number; value: BiasResult | null }>();

async function bias(kind: "intraday" | "daily") {
  const hit = cache.get(kind);
  if (hit && Date.now() - hit.at < TTL[kind]) return hit.value;
  const value = indexBias(await fetchBars("^CRSLDX", SOURCE[kind]));
  cache.set(kind, { at: Date.now(), value });
  return value;
}

export type IndexBiasPair = { intraday: BiasResult | null; daily: BiasResult | null };

export const loadIndexBias = createServerFn({ method: "GET" }).handler(async (): Promise<IndexBiasPair> => {
  const [intraday, daily] = await Promise.all([bias("intraday").catch(() => null), bias("daily").catch(() => null)]);
  return { intraday, daily };
});
