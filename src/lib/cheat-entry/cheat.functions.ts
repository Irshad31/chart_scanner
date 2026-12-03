// Reads the Python scanner's results (cheat-entry/output) and starts new scans.
// Works where the app runs on your own computer, like "Sync from Screener".
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CHEAT_TIMEFRAMES, SIGNAL_TYPES, STOPS, type CheatBars, type CheatTimeframe, type ScanJob, type SignalPage, type SignalRow, type StockRow, type Summary, type TodayRow } from "./types";

const TOOL = "cheat-entry";
const timeframe = z.enum(CHEAT_TIMEFRAMES);
const MAX_ROWS = 300;

// Parsed files, read again only when a scan has rewritten them.
const files = new Map<string, { mtime: number; value: unknown }>();
async function read<T>(tf: CheatTimeframe, name: "summary" | "today" | "signals" | "per_stock" | "charts"): Promise<T | null> {
  const file = `${TOOL}/output/${tf}/${name}.json`;
  try {
    const fs = await import("node:fs/promises"), mtime = (await fs.stat(file)).mtimeMs, hit = files.get(file);
    if (hit?.mtime === mtime) return hit.value as T;
    const value = JSON.parse(await fs.readFile(file, "utf8")) as T;
    // The big files are kept for one timeframe at a time.
    if (name === "charts" || name === "signals") for (const k of files.keys()) if (k.endsWith(`/${name}.json`)) files.delete(k);
    files.set(file, { mtime, value });
    return value;
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return null; // not scanned yet
    throw e;
  }
}

/** The summary of every timeframe that has been scanned. */
export const loadCheatSummaries = createServerFn({ method: "GET" }).handler(async () =>
  (await Promise.all(CHEAT_TIMEFRAMES.map(tf => read<Summary>(tf, "summary")))).filter(s => s != null));

export const loadCheatToday = createServerFn({ method: "GET" })
  .inputValidator((input: { timeframe: CheatTimeframe }) => z.object({ timeframe }).parse(input))
  .handler(async ({ data }) => (await read<TodayRow[]>(data.timeframe, "today")) ?? []);

export const loadCheatStocks = createServerFn({ method: "GET" })
  .inputValidator((input: { timeframe: CheatTimeframe }) => z.object({ timeframe }).parse(input))
  .handler(async ({ data }) => (await read<StockRow[]>(data.timeframe, "per_stock")) ?? []);

/** A stock's latest candles, or the ones around a signal (`at`) that is older than those. */
export const loadCheatChart = createServerFn({ method: "GET" })
  .inputValidator((input: { timeframe: CheatTimeframe; symbol: string; at: string | null }) =>
    z.object({ timeframe, symbol: z.string().max(60), at: z.string().regex(/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/).nullable() }).parse(input))
  .handler(async ({ data }): Promise<CheatBars | null> => {
    const charts = await read<Record<string, CheatBars>>(data.timeframe, "charts");
    const latest = charts && Object.hasOwn(charts, data.symbol) ? charts[data.symbol]! : null; // also: only symbols that were scanned
    if (!latest || !data.at || latest.t.includes(data.at)) return latest;
    let out = "";
    await runTool(["--offline", "--timeframe", data.timeframe, "--symbols", data.symbol, "--chart-at", data.at], b => { out += b; });
    return JSON.parse(out) as CheatBars;
  });

const day = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/);
const signalInput = z.object({ timeframe, from: day, to: day, type: z.enum(SIGNAL_TYPES), query: z.string().max(60), stop: z.enum(STOPS) });

/** Past signals of one type in a period, newest first, with how they did as a group. */
export const loadCheatSignals = createServerFn({ method: "GET" })
  .inputValidator((input: z.input<typeof signalInput>) => signalInput.parse(input))
  .handler(async ({ data }): Promise<SignalPage> => {
    const [all, summary] = await Promise.all([read<SignalRow[]>(data.timeframe, "signals"), read<Summary>(data.timeframe, "summary")]);
    const q = data.query.trim().toUpperCase();
    const rows = (all ?? []).filter(s => s.type === data.type && s.symbol.includes(q) && (!data.from || s.at.slice(0, 10) >= data.from) && (!data.to || s.at.slice(0, 10) <= data.to));
    // Same counting as backtest.py: only signals whose whole holding period is over.
    const finished = rows.filter(s => s.window_over), count = (r: SignalRow["result"]) => finished.filter(s => s.result === r).length;
    const targets = summary?.targets ?? [], trades = finished.filter(s => targets.length && s[`${targets[0]!}r_${data.stop}`] != null);
    return {
      rows: rows.slice(0, MAX_ROWS), total: rows.length, finished: finished.length, worked: count("WORKED"), failed: count("FAILED"), trades: trades.length,
      rates: targets.map(target => ({
        target,
        win: trades.length ? (trades.filter(s => s[`hit_${target}r_${data.stop}`]).length / trades.length) * 100 : null,
        avg: trades.length ? trades.reduce((a, s) => a + (s[`${target}r_${data.stop}`] ?? 0), 0) / trades.length : null,
      })),
    };
  });

// ---- running a scan. Kept on globalThis so a dev-server reload does not lose the job.
const G = globalThis as { __cheatScan?: ScanJob };
const idle: ScanJob = { state: "idle", timeframe: null, step: "", done: 0, total: 0, error: null };

function run(tf: CheatTimeframe) {
  let line = "";
  return runTool(["--timeframe", tf, "--progress-json"], text => {
    const lines = (line + text).split("\n");
    line = lines.pop() ?? "";
    for (const l of lines) try { Object.assign(G.__cheatScan!, JSON.parse(l) as Pick<ScanJob, "step" | "done" | "total">); } catch { /* not a progress line */ }
  });
}

async function runTool(args: string[], onText: (text: string) => void) {
  const [{ spawn }, fs, path] = await Promise.all([import("node:child_process"), import("node:fs/promises"), import("node:path")]);
  const cwd = path.resolve(TOOL);
  let python = "";
  for (const p of [".venv/Scripts/python.exe", ".venv/bin/python"]) try { await fs.access(path.join(cwd, p)); python = path.join(cwd, p); break; } catch { /* try the next */ }
  if (!python) throw new Error("Set up the Python scanner first: see cheat-entry/README.md");
  await new Promise<void>((resolve, reject) => {
    const child = spawn(python, ["main.py", ...args], { cwd, windowsHide: true });
    let problem = "";
    child.stdout.setEncoding("utf8").on("data", onText);
    child.stderr.on("data", (b: Buffer) => { problem = (problem + b.toString("utf8")).slice(-2000); });
    child.on("error", reject);
    child.on("close", code => (code === 0 ? resolve() : reject(new Error(problem.trim().split("\n").at(-1) || `The scanner stopped (code ${code})`))));
  });
}

/** Start a scan in the background (no-op if one is running). */
export const startCheatScan = createServerFn({ method: "POST" })
  .inputValidator((input: { timeframe: CheatTimeframe }) => z.object({ timeframe }).parse(input))
  .handler(async ({ data }): Promise<ScanJob> => {
    if (G.__cheatScan?.state === "running") return G.__cheatScan;
    const job: ScanJob = (G.__cheatScan = { ...idle, state: "running", timeframe: data.timeframe, step: "Starting" });
    run(data.timeframe).then(() => { job.state = "done"; }, (e: unknown) => { job.state = "error"; job.error = e instanceof Error ? e.message : String(e); });
    return job;
  });

export const getCheatScan = createServerFn({ method: "GET" }).handler(async (): Promise<ScanJob> => G.__cheatScan ?? idle);
