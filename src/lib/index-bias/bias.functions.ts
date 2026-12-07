import { createServerFn } from "@tanstack/react-start";
import { fetchBars } from "@/lib/base-scanner/yahoo";
import type { Timeframe } from "@/lib/base-scanner/types";
import { indexBias, type BiasResult } from "./ema";

// NIFTY 500 (Yahoo ^CRSLDX), EMA 10 vs EMA 21 on three charts:
// - m1: 1-minute bars, the last ~5 sessions;
// - m5: 5-minute bars, the last ~11 sessions (both settle EMA 21 well before the first bar of the day);
// - daily: daily bars, about 270 sessions.
// The latest bar is the one still forming (today's, on daily), so a bias can change before the bar closes.
// Cached (intraday 30 s, daily 5 min): every open page polls once a minute.
type Kind = "m1" | "m5" | "daily";
const TTL: Record<Kind, number> = { m1: 30_000, m5: 30_000, daily: 5 * 60_000 };
const SOURCE: Record<Kind, Timeframe> = { m1: "1m", m5: "5m", daily: "1d" };
const cache = new Map<Kind, { at: number; value: BiasResult | null }>();

async function bias(kind: Kind) {
  const hit = cache.get(kind);
  if (hit && Date.now() - hit.at < TTL[kind]) return hit.value;
  const value = indexBias(await fetchBars("^CRSLDX", SOURCE[kind]));
  cache.set(kind, { at: Date.now(), value });
  return value;
}

export type IndexBiasSet = Record<Kind, BiasResult | null>;

export const loadIndexBias = createServerFn({ method: "GET" }).handler(async (): Promise<IndexBiasSet> => {
  const [m1, m5, daily] = await Promise.all((["m1", "m5", "daily"] as const).map(k => bias(k).catch(() => null)));
  return { m1: m1 ?? null, m5: m5 ?? null, daily: daily ?? null };
});
