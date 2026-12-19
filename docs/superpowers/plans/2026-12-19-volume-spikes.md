# Volume Spikes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `/volume-spikes` page listing stocks whose finished candle traded ≥ 3× (adjustable) the average volume of the 20 candles before it, on 15m / 30m / 1h / 1D.

**Architecture:** A pure detection module (`src/lib/volume-spikes/detect.ts`) works on `Candle[]`. A server function fetches the scanner universe from Yahoo with the existing `fetchUniverse` (extended with a 15-min interval), runs detection, joins market cap / P/E, and caches per timeframe for a minute. A page renders the table and a recharts chart for the clicked row.

**Tech Stack:** TypeScript, TanStack Start (`createServerFn`, file routes), React, recharts, zod, `node --test` for tests.

**Spec:** `docs/superpowers/specs/2026-12-19-volume-spikes-design.md`

## Global Constraints

- Window: 20 candles; default multiple 3; default last-N 1 (range 1–20); multiple range 1.5–20.
- Zero-volume candles: never flagged, never counted in the 20-candle window (window reaches further back).
- Only finished candles are checked. NSE session 09:15–15:30 IST.
- Time-of-day ratio: same HH:MM slot, up to 10 earlier sessions, intraday timeframes only (`null` on 1D).
- Timeframes: `"15m" | "30m" | "1h" | "1d"`. Yahoo intervals `15m`, `30m`, `60m`, `1d`.
- Do not add `"15m"` to the base scanner's `TIMEFRAMES` (it would force entries in `TF_RULES` etc.).
- Test files run with `node --test <file>` and use `node:test` + `node:assert/strict` (see `src/lib/sector-charts/rs-strength.test.ts`); detect.ts may only use `import type` from other modules so Node can run it.

## Review Focus

1. Stock with fewer than 20 non-zero candles before the checked one (new listing, 15m right after fetch) → no spike, no crash.
2. Page opened during market hours → the forming candle is skipped; after 15:30 / weekends the last candle counts as finished.
3. Daily candle labelled `YYYY-MM-DD 09:15` (how `fetchBars` labels daily) → finished only once that day's 15:30 IST has passed.
4. Average of 0 (all window candles zero) → no division by zero, not flagged.
5. Yahoo failure for all stocks → page shows the error, not an empty "no spikes" table.

---

### Task 1: Detection module

**Files:**
- Create: `src/lib/volume-spikes/detect.ts`
- Test: `src/lib/volume-spikes/detect.test.ts`

**Interfaces:**
- Consumes: `type Candle` from `src/lib/base-scanner/types.ts` (`import type` only).
- Produces:
  - `export const VOL_TIMEFRAMES = ["15m", "30m", "1h", "1d"] as const; export type VolTf = (typeof VOL_TIMEFRAMES)[number];`
  - `export const VOL_TF_LABEL: Record<VolTf, string>` = `{ "15m": "15m", "30m": "30m", "1h": "1h", "1d": "1D" }`
  - `export const WINDOW = 20;`
  - `export function avgBefore(c: Candle[], i: number, window = WINDOW): number | null` — mean of the `window` nearest non-zero volumes before `i`; `null` if fewer than `window` exist or mean is 0.
  - `export function slotRatio(c: Candle[], i: number, sessions = 10): number | null` — `c[i].volume` ÷ mean of non-zero volumes at the same `HH:MM` on up to 10 earlier dates; `null` if none.
  - `export function finishedEnd(c: Candle[], tf: VolTf, nowMs: number): number` — count of finished candles (index one past the last finished). A candle starting at `date` (IST, `"YYYY-MM-DD HH:MM"`) is finished when `nowMs ≥ start + minutes`, minutes = 15/30/60; for 1h also cap at 15:30 the same day (the 15:15 bar ends 15:30); for 1d end = that date 15:30 IST. Parse IST as UTC+5:30.
  - `export type Spike = { index: number; date: string; ratio: number; slotRatio: number | null; volume: number; avg: number; close: number; changePct: number; up: boolean };`
  - `export function findSpike(c: Candle[], tf: VolTf, opts: { multiple: number; lastN: number; nowMs: number }): Spike | null` — among the last `lastN` finished candles, the most recent with volume > 0 and `volume / avgBefore ≥ multiple`. `changePct` = close vs previous candle's close, %; `up` = close ≥ open. `slotRatio` is `null` on 1d.

- [ ] **Step 1: Write the failing tests** in `detect.test.ts`. Helper `bars(vols: number[], start = "2026-12-14 09:15", tf minutes = 15)` builds candles on one or more dates (open 100, close 101). Tests:
  - `avgBefore skips zero volumes`: 21 bars with vols `[0, 100×20]` then index 21 → `avgBefore(c, 21) === 100` with only 20 non-zero; with one fewer non-zero → `null`.
  - `avgBefore returns null when the mean is 0`.
  - `findSpike flags 3x`: 20 bars of 100 then one of 300 → `ratio === 3`, `index === 20`; with 299 → `null`.
  - `findSpike ignores the forming candle`: same data, `nowMs` inside the last bar's 15 minutes → `null`.
  - `findSpike lastN`: spike at index 20 followed by two normal bars; `lastN: 1` → `null`, `lastN: 3` → index 20.
  - `findSpike never flags a zero-volume candle`.
  - `finishedEnd daily`: bar `"2026-12-18 09:15"` with `nowMs` = 2026-12-18 15:29 IST → excludes it; 15:30 IST → includes it.
  - `slotRatio`: 10 earlier dates with 200 at `09:30` and today 600 at `09:30` → `3`.
  - `fewer than 20 bars → null`, no throw.

- [ ] **Step 2: Run** `node --test src/lib/volume-spikes/detect.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `detect.ts` per the Interfaces block.

- [ ] **Step 4: Run** `node --test src/lib/volume-spikes/detect.test.ts` — Expected: all pass.

- [ ] **Step 5: Commit** `git add -- src/lib/volume-spikes && git commit -m "Volume spikes: detection" -- src/lib/volume-spikes`

### Task 2: 15-min bars and the scan server function

**Files:**
- Modify: `src/lib/base-scanner/yahoo.ts` (`SOURCE`, `LOOKBACK_DAYS`, `fetchBars`, `fetchUniverse` accept `Timeframe | "15m"`; export `type FetchTf = Timeframe | "15m"`; `"15m": { interval: "15m" }`, lookback 16).
- Create: `src/lib/volume-spikes/spikes.functions.ts`

**Interfaces:**
- Consumes: Task 1 exports; `fetchUniverse`, `fetchBars` (yahoo.ts); `scannerStocks()` (`src/lib/base-scanner/stocks.ts`); `getStocks()` / `stocksVersion()` (`src/lib/stock-list.ts`) for `info.marketCapCr` / `info.pe`.
- Produces:
  - `export type SpikeRow = Spike & { symbol: string; name: string; sector: string; marketCapCr: number | null; pe: number | null };`
  - `export type SpikeScan = { timeframe: VolTf; rows: SpikeRow[]; scanned: number; requested: number; asOf: string };` (rows sorted by `ratio` desc; `asOf` = latest finished candle date across stocks)
  - `export const scanSpikes = createServerFn({ method: "GET" })` input `{ timeframe?: VolTf; multiple?: number; lastN?: number; refresh?: boolean }` (zod: defaults `"15m"`, 3, 1, false; ranges from Global Constraints) → `SpikeScan`. Throws `"Yahoo Finance data is temporarily unavailable"` when no stock downloads.
  - `export type SpikeChart = { symbol: string; timeframe: VolTf; bars: Array<Candle & { avg: number | null }>; spikeDate: string | null };`
  - `export const loadSpikeChart = createServerFn({ method: "GET" })` input `{ symbol: string; timeframe: VolTf; date?: string }` (symbol regex as in `loadChart`) → last 120 bars with `avg` from `avgBefore`, `spikeDate` echoed.
- Lookback days per timeframe (pass to `fetchUniverse`): 15m 16, 30m 16, 1h 30, 1d 60. Cache downloads per timeframe 60 s, cleared when `stocksVersion()` changes (same pattern as `loadAll` in `scan.functions.ts`); `loadSpikeChart` uses the cached candles when present.

- [ ] **Step 1: Make the yahoo.ts change**; run `npx tsc --noEmit` — Expected: no new errors in `yahoo.ts` or its callers.
- [ ] **Step 2: Write `spikes.functions.ts`** per the Interfaces block (`nowMs = Date.now()`).
- [ ] **Step 3: Run** `npx tsc --noEmit` — Expected: no errors in `src/lib/volume-spikes`.
- [ ] **Step 4: Commit** `git commit -m "Volume spikes: 15-min Yahoo bars, scan server function" -- src/lib/base-scanner/yahoo.ts src/lib/volume-spikes/spikes.functions.ts` (add the new file first).

### Task 3: Page, chart and nav

**Files:**
- Create: `src/routes/volume-spikes.tsx`
- Create: `src/components/volume-spikes/SpikeChart.tsx`
- Modify: `src/components/AppShell.tsx` (add `"/volume-spikes"` to `Page`, nav entry `{ to: "/volume-spikes", label: "Volume spikes", short: "Volume", icon: BarChart3 }` from lucide-react, after `/intraday`).
- `src/routeTree.gen.ts` regenerates on `vite dev`.

**Interfaces:**
- Consumes: `scanSpikes`, `loadSpikeChart`, `SpikeRow`, `SpikeChart`, `VOL_TIMEFRAMES`, `VOL_TF_LABEL`.
- Produces: `SpikeChart` component `({ data }: { data: SpikeChart })`.

Page (follow `near-highs.tsx` for header/toolbar/`Segmented`/`Field`/`Note`, `controls.tsx`):
- Search params (zod, `.catch(undefined)`): `tf`, `x` (multiple), `n` (last N), `stock`.
- Toolbar: timeframe segmented control, "Spike ≥ [3]×" number input, "In last [1] candles" number input, Refresh button (passes `refresh: true`). Spinner while scanning; the error message in a `Note` on failure.
- Summary line: "{rows} of {scanned} stocks · last finished candle {asOf}".
- Table columns: Symbol (+name), Sector, Volume ×avg (e.g. `4.2×`, bold), Time-of-day × (`–` when null; title "vs the same time slot on the last 10 sessions"), Candle (green/red chip with `changePct`), Price, Mkt cap (`capCr` format as near-highs), P/E, Candle time (`barLabel`-like: time on intraday today, date+time otherwise). Click row → sets `stock`, shows chart above the table.
- SpikeChart: recharts `ComposedChart` like `BaseChart` (reuse its exported `Candles` layer): candles on top ~70%, volume bars below on their own axis, a line for `avg`, the bar at `spikeDate` drawn in a strong colour (others `var(--chart-volume)`, 0.35 opacity).

- [ ] **Step 1: Build** the chart, the page and the nav entry.
- [ ] **Step 2: Run** `npx tsc --noEmit` and `npm run lint` — Expected: no errors in the new files.
- [ ] **Step 3: Run the app** (`npm run dev`), open `/volume-spikes`, on each timeframe check: rows appear sorted by ratio, a row's chart shows the highlighted bar ≥ 3× its avg line, changing the multiple to 5 shrinks the list.
- [ ] **Step 4: Commit** the three files.
