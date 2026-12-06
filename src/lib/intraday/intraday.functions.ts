import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { cachedCandles, loadAll } from "@/lib/base-scanner/scan.functions";
import { scannerStocks } from "@/lib/base-scanner/stocks";
import { fetchBars } from "@/lib/base-scanner/yahoo";
import { intradayChart, scanIntraday } from "./engine";

// Bars come from the same Yahoo downloads (and the same short cache) as the Base scanner:
// 5-min for the trigger and exits, daily for the evening watchlist.

export const runIntraday = createServerFn({ method: "GET" })
  .inputValidator((input: { sessionOffset?: number; refresh?: boolean; scope?: "watchlist" | "all" } | undefined) =>
    z.object({ sessionOffset: z.number().int().min(0).max(9).default(0), refresh: z.boolean().default(false), scope: z.enum(["watchlist", "all"]).default("watchlist") }).default({}).parse(input))
  .handler(async ({ data }) => {
    const [m5, d1] = await Promise.all([loadAll("5m", data.refresh), loadAll("1d", data.refresh)]);
    const daily = new Map(d1.stocks.map(s => [s.symbol, s.candles]));
    const stocks = m5.stocks.map(s => ({ ...s, daily: daily.get(s.symbol) ?? [] }));
    return scanIntraday({ stocks, nifty: m5.nifty, sessionOffset: data.sessionOffset, scope: data.scope, requested: scannerStocks().length });
  });

export const loadIntradayChart = createServerFn({ method: "GET" })
  .inputValidator((input: { symbol: string; session: string }) =>
    z.object({ symbol: z.string().trim().min(1).max(60).regex(/^[A-Z0-9.&^-]+$/), session: z.string().max(10) }).parse(input))
  .handler(async ({ data }) => intradayChart(data.symbol, cachedCandles("5m", data.symbol) ?? (await fetchBars(data.symbol, "5m")), data.session));
