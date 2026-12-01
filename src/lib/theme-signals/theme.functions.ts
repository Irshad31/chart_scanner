import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getStocks } from "@/lib/stock-list";
import { getChart } from "@/lib/sector-charts/sector.functions";
import { DATA_SOURCES, EXCHANGES } from "@/lib/sector-charts/types";
import type { Company } from "@/lib/screener/parse";
import { themeSignals, type IndexReturns, type Quarter, type StockInput, type ThemeSignal } from "./signals";

// Quarterly results saved by "Sync from Screener", by stock-list symbol. Re-read only when
// the file changes; empty where the app cannot read files (a serverless host).
const CACHE_FILE = "src/data/screener-companies.json";
let saved: { mtime: number; bySymbol: Map<string, Quarter[]> } | null = null;
async function quartersBySymbol(): Promise<Map<string, Quarter[]>> {
  try {
    const fs = await import("node:fs/promises");
    const mtime = (await fs.stat(CACHE_FILE)).mtimeMs;
    if (saved?.mtime !== mtime) {
      const { companies } = JSON.parse(await fs.readFile(CACHE_FILE, "utf8")) as { companies: Record<string, Company> };
      const bySymbol = new Map<string, Quarter[]>();
      // Same symbol rule as the sync: NSE symbol, else "BSESYMBOL.BO".
      for (const c of Object.values(companies)) { const sym = c.nse || (c.bse ? `${c.bse}.BO` : ""); if (sym && c.quarters?.length) bySymbol.set(sym, c.quarters); }
      saved = { mtime, bySymbol };
    }
    return saved.bySymbol;
  } catch {
    return new Map();
  }
}

const change = (c: number[], n: number) => (c.length > n ? Math.round((c[c.length - 1]! / c[c.length - 1 - n]! - 1) * 10000) / 100 : null);

// Every theme's clues, from the shared daily 1Y chart cache (the page warms it in batches
// first, like Near 52W high) and the saved Screener quarterly results.
export const loadThemeSignals = createServerFn({ method: "POST" })
  .inputValidator((input: { exchange?: string; source?: string; minStocks?: number }) =>
    z.object({ exchange: z.enum(EXCHANGES).default("NSE"), source: z.enum(DATA_SOURCES).default("yahoo"), minStocks: z.number().int().min(1).max(20).default(3) }).parse(input))
  .handler(async ({ data }): Promise<{ themes: ThemeSignal[]; index: string; asOf: string | null; history: boolean; missing: number }> => {
    const IST = 5.5 * 3600, day = (t: number) => new Date((t + IST) * 1000).toISOString().slice(0, 10);
    const indexChart = await getChart(data.exchange === "BSE" ? "BSE-500.BO" : "^CRSLDX", data.exchange, "1d", "1Y", false, data.source);
    const ic = indexChart.bars.map(b => b.c);
    const index: IndexReturns = { r1w: change(ic, 5), r1m: change(ic, 21), r3m: change(ic, 63) };
    const quarters = await quartersBySymbol();

    const stocks = getStocks(), inputs: StockInput[] = [];
    let next = 0, missing = 0;
    await Promise.all(Array.from({ length: 16 }, async () => {
      while (next < stocks.length) {
        const st = stocks[next++]!;
        const base = { symbol: st.symbol, name: st.name, sector: st.sector, quarters: quarters.get(st.symbol) ?? [], latestSalesYoY: st.info?.salesQtrVarPct ?? null, latestPatYoY: st.info?.profitQtrVarPct ?? null };
        try {
          const c = await getChart(st.symbol, data.exchange, "1d", "1Y", false, data.source);
          const bars = c.bars.map(b => ({ c: b.c, h: b.h, v: b.v }));
          const top = Math.max(0, ...c.bars.slice(-250).map(b => b.h));
          inputs.push({ ...base, bars, price: c.quote.price, high52: Math.max(c.quote.high52 ?? 0, top) || null });
        } catch {
          missing++;
          inputs.push({ ...base, bars: null, price: null, high52: null });
        }
      }
    }));
    const themes = themeSignals(inputs, index, data.minStocks);
    return {
      themes, index: data.exchange === "BSE" ? "BSE 500" : "Nifty 500",
      asOf: indexChart.bars.length ? day(indexChart.bars.at(-1)!.t) : null,
      history: themes.some(t => t.earnings.history), missing,
    };
  });
