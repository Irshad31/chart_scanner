// "Sync from Screener" (server-side only): reads the public Screener screen,
// looks up each company's Industry and exchange symbols, and replaces the stock
// list (src/data/nse-stocks.csv). Runs as a background job; the page polls
// syncStatus() for progress.
//
// Writes files, so it works where the app runs as a local Node server
// (npm run dev / a Node build), not on a serverless host.
import type { StockSource } from "@/lib/stock-types";
import { setStocks } from "@/lib/stock-list";
import { parseCompany, parseScreen, type Company, type Row } from "./parse";

/** The Screener screen to sync. Public screens need no login. */
export const SCREENER_SCREEN_URL = "https://www.screener.in/screens/3916192/daliy-scan/";

const ORIGIN = "https://www.screener.in";
const STOCKS_FILE = "src/data/nse-stocks.csv";
const BACKUP_FILE = "src/data/nse-stocks.backup.csv"; // the list before the first sync
const CACHE_FILE = "src/data/screener-companies.json";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
// Be gentle with Screener: a few company pages at a time, with pauses.
const BATCH = 3, BATCH_PAUSE_MS = 1500, PAGE_PAUSE_MS = 1000;

export type SyncStatus = {
  state: "idle" | "running" | "done" | "error";
  step: string;
  done: number;
  total: number;
  startedAt: number | null;
  finishedAt: number | null;
  count: number | null; // stocks in the new list
  skipped: string[]; // companies with no NSE/BSE symbol we could use
  error: string | null;
  lastSync: number | null;
};

type Cache = { lastSync: number | null; companies: Record<string, Company> };

// Kept on globalThis: writing the stock list makes the dev server reload this
// module, and the page must still see the finished job.
const G = globalThis as { __screenerSync?: { status: SyncStatus; lastSyncLoaded: boolean } };
G.__screenerSync ??= { status: { state: "idle", step: "", done: 0, total: 0, startedAt: null, finishedAt: null, count: null, skipped: [], error: null, lastSync: null }, lastSyncLoaded: false };
const job = G.__screenerSync;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const csvCell = (v: string | number | null | undefined) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

async function fs() {
  try { return await import("node:fs/promises"); } catch { throw new Error("Sync needs the app running locally (npm run dev); this host cannot write files"); }
}

async function readCache(): Promise<Cache> {
  try { return JSON.parse(await (await fs()).readFile(CACHE_FILE, "utf8")) as Cache; } catch { return { lastSync: null, companies: {} }; }
}

async function get(url: string, tries = 3): Promise<string> {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" } });
    if (res.ok) return res.text();
    if (i >= tries - 1) throw new Error(`Screener returned ${res.status} for ${url.replace(ORIGIN, "")}`);
    await sleep(res.status === 429 ? 10_000 * (i + 1) : 2000); // rate-limited: back off
  }
}

/** Yahoo-friendly symbol: NSE symbol, else "BSESYMBOL.BO" (kept apart from NSE names). */
const symbolOf = (c: Company) => (c.nse ? c.nse : c.bse ? `${c.bse}.BO` : "");

async function run() {
  const f = await fs();
  const cache = await readCache();
  job.status = { ...job.status, state: "running", step: "Reading screen", done: 0, total: 0, startedAt: Date.now(), finishedAt: null, count: null, skipped: [], error: null };

  // 1. All pages of the screen
  const first = parseScreen(await get(`${SCREENER_SCREEN_URL}?page=1`));
  const rows = [...first.rows];
  job.status = { ...job.status, step: "Reading screen pages", done: 1, total: first.pages };
  for (let p = 2; p <= first.pages; p++) {
    await sleep(PAGE_PAUSE_MS);
    rows.push(...parseScreen(await get(`${SCREENER_SCREEN_URL}?page=${p}`)).rows);
    job.status = { ...job.status, done: p };
  }
  if (!rows.length) throw new Error("The Screener screen returned no stocks; the list was not changed");

  // 2. Every company page, every sync (Industry, symbols, SME, upcoming result date).
  //    The saved details are only a fallback when a page fails to load.
  const need = [...new Set(rows.map(r => r.path))];
  job.status = { ...job.status, step: "Reading company pages", done: 0, total: need.length };
  for (let i = 0; i < need.length; i += BATCH) {
    await Promise.all(need.slice(i, i + BATCH).map(async path => {
      try { cache.companies[path] = parseCompany(await get(`${ORIGIN}${path}`)); } catch { /* page failed: keep the last saved details, if any */ }
    }));
    job.status = { ...job.status, done: Math.min(need.length, i + BATCH) };
    if (i + BATCH < need.length) await sleep(BATCH_PAUSE_MS);
  }

  // 3. Build the list
  const seen = new Set<string>(), skipped: string[] = [];
  const out: Array<StockSource & Row & { c: Company }> = [];
  for (const r of rows) {
    const c = cache.companies[r.path];
    // Fallback when the company page failed: a non-numeric Screener slug is the NSE symbol.
    const slug = r.path.split("/")[2] ?? "";
    const symbol = c ? symbolOf(c) : /^\d+$/.test(slug) ? "" : slug.toUpperCase();
    if (!symbol) { skipped.push(r.name); continue; }
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    out.push({ ...r, symbol, sector: c?.industry || c?.broadIndustry || "Other", c: c ?? { nse: symbol, bse: "", bseCode: "", sme: false, industry: "", broadIndustry: "", resultDate: "", fetchedAt: 0 } });
  }
  if (!out.length) throw new Error("No usable symbols found; the list was not changed");

  // 4. Write files (back up the original list once), then swap it in
  job.status = { ...job.status, step: "Saving", done: 0, total: 0 };
  try { await f.access(BACKUP_FILE); } catch { try { await f.copyFile(STOCKS_FILE, BACKUP_FILE); } catch { /* no old list */ } }
  // Column names are read back by parseStockCsv (stock-list.ts).
  const header = "symbol,name,sector,exchange,sme,marketCapCr,pe,salesQtrVarPct,profitQtrVarPct,downFrom52wHighPct,upcomingResult,screener";
  const lines = out
    .sort((a, b) => a.sector.localeCompare(b.sector) || a.symbol.localeCompare(b.symbol))
    .map(s => [s.symbol, s.name, s.sector, s.c.nse ? "NSE" : "BSE", s.c.sme ? "YES" : "NO", s.marketCap, s.pe, s.salesQtrVar, s.profitQtrVar, s.downPct, s.c.resultDate, `${ORIGIN}${s.path}`].map(csvCell).join(","));
  await f.writeFile(STOCKS_FILE, [header, ...lines].join("\n") + "\n", "utf8");
  cache.lastSync = Date.now();
  await f.writeFile(CACHE_FILE, JSON.stringify(cache, null, 1), "utf8");
  setStocks(out.map(s => ({ symbol: s.symbol, name: s.name, sector: s.sector, info: { marketCapCr: s.marketCap, pe: s.pe, salesQtrVarPct: s.salesQtrVar, profitQtrVarPct: s.profitQtrVar, upcomingResult: s.c.resultDate, sme: s.c.sme } })));

  job.status = { ...job.status, state: "done", step: "Done", finishedAt: Date.now(), count: out.length, skipped, lastSync: cache.lastSync };
}

/** Start a sync in the background (no-op if one is running). */
export function startSync(): SyncStatus {
  if (job.status.state !== "running") {
    job.status = { ...job.status, state: "running", step: "Starting", done: 0, total: 0, error: null };
    run().catch(e => { job.status = { ...job.status, state: "error", step: "Failed", finishedAt: Date.now(), error: e instanceof Error ? e.message : String(e) }; });
  }
  return job.status;
}

export async function syncStatus(): Promise<SyncStatus> {
  if (!job.lastSyncLoaded && job.status.lastSync == null) {
    job.lastSyncLoaded = true;
    try { job.status = { ...job.status, lastSync: (await readCache()).lastSync }; } catch { /* no cache yet */ }
  }
  return job.status;
}
