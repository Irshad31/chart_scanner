# Theme signals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "Theme signals" page. It scores every theme (sector) on four data clues of an early
move, flags moves that earnings don't back, and keeps themes that have already run separate.

**Architecture:** The Screener sync also saves each company's last 9 quarters of sales and net
profit. A pure module (`signals.ts`) turns per-stock quarters and daily candles into per-theme
clue results. A server function feeds that module from the shared daily chart cache and the
Screener cache file. A new route renders the ranked table.

**Tech Stack:** TanStack Start (createServerFn, file routes), React, Tailwind v4, lucide-react.
Tests run with `node --test` on Node 24's built-in TypeScript stripping. There is no test
framework, so the pure modules use relative imports only.

**Spec:** `docs/superpowers/specs/2026-12-01-theme-signals-design.md`

## Global Constraints
- Thresholds, copied from the spec:
  - Earnings: sales YoY ≥ 15% and PAT YoY ≥ 15%. Turning to a profit counts. Pass at ≥ 40% plus a rising count.
  - Near highs: within 10% of the high and 3M return ≤ 15%. Pass at ≥ 40%.
  - Volume: 5-session average ≥ 1.5× the 1Y average and |5-session change| ≤ 5%. Pass at ≥ 30%.
  - Joining in: ≥ 70% of stocks up over 5 sessions and median 5-session return > the index's.
  - News flag: clue 4 passes and median sales YoY < 10%.
  - Already running: equal-weight 3M return − index 3M return ≥ 15 points.
  - Default minimum: 3 stocks per theme.
- Use the existing shell and controls: `AppHeader`, `AppMain`, `AppFooter`, `Toolbar`, `DataMenu`, `SearchBox`, `Segmented`, `Progress`, `Note`.
- Copy is in sentence case. No buy or sell language: the page builds a watchlist.
- Don't add chart features (the user rejected chart additions before).

## Review Focus
- **Theme with no quarterly history yet (before a re-sync):** the earnings cell shows the latest-quarter figure from the CSV and "Sync for history"; it never passes, and the page doesn't crash. Test in Task 2.
- **Latest quarter only partly reported** (most companies haven't filed yet): counts use only stocks that reported that quarter, so 1 of 1 doesn't read as a rising count. Require at least 3 reporters for a pass. Test in Task 2.
- **Profit base ≤ 0 or sales base 0:** no division by zero or Infinity%. A loss turning to a profit counts as improving; a loss to a smaller loss doesn't. Test in Task 2.
- **Stock with fewer than 64 daily bars** (recent listing): it's left out of the price clues, but it still counts toward earnings and the stock count. Test in Task 2.
- **Zerodha source with no login:** the server function fails per stock. The page shows the existing error or empty state, not a blank table. Checked manually in Task 4.

---

### Task 1: Read quarterly results during the Screener sync

**Files:**
- Modify: `src/lib/screener/parse.ts`: add `Quarter`, `parseQuarters`, and `Company.quarters?`
- Modify: `src/lib/screener/sync.ts`: the fallback `Company` literal gets `quarters: []`
- Test: `src/lib/screener/parse.test.ts`

**Interfaces:**
- Produces: `export type Quarter = { q: string; sales: number | null; pat: number | null }` (`q` = `data-date-key`, e.g. "2026-09-30")
- Produces: `export function parseQuarters(html: string): Quarter[]`, which returns the last 9 quarters, oldest first, or `[]` if there's no `id="quarters"` table
- Produces: `parseCompany(html)` now also returns `quarters: parseQuarters(html)`

- [ ] **Step 1: Write the failing test.** Use a fixture string with a `<section id="quarters">` table: 10 `<th data-date-key>` columns, a "Sales&nbsp;+" row with comma numbers, a "YoY Sales growth" row (must be ignored), and a "Net Profit&nbsp;+" row with one negative value. Assert:
  - `parseQuarters(html).length === 9`
  - `[0].q` is the 2nd date
  - `.at(-1)` equals `{ q: <10th date>, sales: 4247, pat: <value> }`
  - a negative PAT parses as negative

  Add a second fixture whose first row says "Revenue&nbsp;+" (banks): `sales` is read from it. Also assert `parseQuarters("<html></html>")` deep-equals `[]`.
- [ ] **Step 2: Run** `node --test src/lib/screener/parse.test.ts`. Expected: FAIL (parseQuarters is not exported).
- [ ] **Step 3: Implement.**
  - Take the slice from `id="quarters"` to the first `</table>` after it.
  - Read dates from `data-date-key="…"`.
  - Rows: the first `<td class="text…">` cell's `text()` starting with `Sales` or `Revenue` (not `YoY`) gives sales; one starting with `Net Profit` gives PAT.
  - Parse cells with the existing `num`, and keep the last 9.
- [ ] **Step 4: Run** the test. Expected: PASS. Also run `npx tsc --noEmit`. Expected: no errors.
- [ ] **Step 5: Commit** "Screener sync: keep each company's last 9 quarters of sales and profit".

### Task 2: Clue calculations (pure)

**Files:**
- Create: `src/lib/theme-signals/signals.ts`
- Test: `src/lib/theme-signals/signals.test.ts`

**Interfaces:**
- Consumes: the `Quarter` shape from Task 1. Redeclare it structurally here so the module needs no `@/` import.
- Produces:
  ```ts
  export const RULES = { growth: 15, earnPass: 0.4, minReporters: 3, nearDown: 10, nearMaxGain3m: 15, nearPass: 0.4,
    volX: 1.5, volFlat: 5, volPass: 0.3, upPass: 0.7, newsSales: 10, running: 15 } as const;
  export type DailyBar = { c: number; h: number; v: number };
  export type StockInput = { symbol: string; name: string; sector: string; quarters: Quarter[];
    latestSalesYoY: number | null; latestPatYoY: number | null; // CSV fallback
    bars: DailyBar[] | null; high52: number | null; price: number | null };
  export type StockSignal = { symbol: string; name: string; salesYoY: number | null; patYoY: number | null; improving: boolean | null;
    down: number | null; r3m: number | null; volX: number | null; r1w: number | null; near: boolean; volume: boolean };
  export type Clue = { pass: boolean; hit: number; of: number };
  export type ThemeSignal = { theme: string; stocks: number;
    earnings: Clue & { history: boolean; byQuarter: Array<{ q: string; hit: number; of: number }> };
    nearHighs: Clue & { medianDown: number | null; median3m: number | null };
    volume: Clue & { medianVolX: number | null };
    joining: Clue & { median1w: number | null; index1w: number | null; lag1m: boolean; lag3m: boolean };
    score: number; checkNews: boolean; running: boolean; r3m: number | null; rs3m: number | null; closeness: number;
    members: StockSignal[] };
  export function yoy(now: number | null, ago: number | null): number | null;
  export function improving(salesYoY: number | null, patNow: number | null, patAgo: number | null, patYoY: number | null): boolean | null;
  export function stockSignal(s: StockInput): StockSignal;
  export function themeSignals(stocks: StockInput[], index: { r1w: number | null; r1m: number | null; r3m: number | null }, minStocks?: number): ThemeSignal[];
  ```
- Definitions the tests pin:
  - `yoy(now, ago)`: null when either is null or `ago <= 0`. Otherwise `(now/ago − 1)·100`, rounded to 0.1.
  - `improving`: null when sales YoY is null. Otherwise `salesYoY >= 15` and the profit test passes. Profit test: if `patAgo <= 0`, it's `patNow > 0`; otherwise `patYoY >= 15`.
  - Quarter matching: a quarter's YoY compares `q` with the entry whose date is 12 months earlier (same month-day, year − 1).
  - `byQuarter`: the last 4 distinct quarter dates across the theme's stocks, oldest first. `of` = stocks with an `improving` value for that date.
  - `history`: some member has ≥ 5 quarters.
  - Earnings pass: `history` is true, the latest `of >= 3`, `hit/of >= 0.4`, and latest `hit/of` > previous `hit/of`.
  - When no member has history, the earnings clue uses `latestSalesYoY`/`latestPatYoY`, with `byQuarter: []` and `pass: false`.
  - Price figures need `bars.length >= 64`:
    - `r1w` = close vs 5 sessions back
    - `r3m` = close vs 63 sessions back
    - `volX` = mean volume of the last 5 bars ÷ mean of the last ≤ 250 bars
    - `down` = `(1 − price/high52)·100`, floored at 0
    - stocks without enough bars count in `stocks`, but not in the `of` of clues 2 to 4
  - `joining.hit` = members with `r1w > 0`.
  - Pass: `hit/of >= 0.7` and `median1w > index.r1w`.
  - `lag1m`: median of 21-session returns < `index.r1m`.
  - `lag3m`: median `r3m` < `index.r3m`.
  - `r3m` (theme): the mean of members' `r3m`. `rs3m = r3m − index.r3m`. `running = rs3m >= 15`.
  - `checkNews`: joining passes and median member `salesYoY` < 10 (members with a value).
  - `closeness`: the mean over the four clues of `min(1, share / pass threshold)` (0 when `of` is 0). It's a tie-break for sorting.
  - Sort: non-running themes first; then `score` descending, `closeness` descending, theme A–Z.
  - Themes with fewer than `minStocks` (default 3) members are dropped.

- [ ] **Step 1: Write the failing tests:**
  - `yoy(110, 100) === 10`, `yoy(5, 0) === null`, `yoy(5, -2) === null`
  - `improving(20, 5, -3, null) === true` (turned to a profit), `improving(20, -1, -3, null) === false`, `improving(14, 50, 10, 400) === false`
  - Earnings pass. A 4-stock theme with 5 quarters each:
    - previous quarter: 1 of 4 improving
    - latest quarter: 3 of 4 improving
    - expect `pass === true` and `byQuarter.at(-1)` equal to `{ hit: 3, of: 4 }`
  - Partly reported quarter. Same theme, but only 2 stocks have the latest date, both improving: `pass === false`.
  - No history. Stocks with `quarters: []` and the CSV figures: `history === false`, `pass === false`, and nothing throws.
  - Short history. A stock with 30 bars is excluded from `nearHighs.of`, but `stocks` counts it.
  - Joining. Bars rising over the last 5 sessions for 3 of 3 stocks, with `index.r1w = 0`: `joining.pass === true`. With `index.r1w = 50`: `pass === false`.
  - Running. Members with `r3m ≈ 40` and `index.r3m = 5`: `running === true`, and the theme sorts after a non-running theme with a lower score.
  - `minStocks`. A 2-stock theme is absent with the default and present with `minStocks = 2`.
- [ ] **Step 2: Run** `node --test src/lib/theme-signals/signals.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `signals.ts` to the definitions above.
- [ ] **Step 4: Run** the tests. Expected: all pass. Then run `npx tsc --noEmit`.
- [ ] **Step 5: Commit** "Theme signals: clue calculations".

### Task 3: Server function

**Files:**
- Modify: `src/lib/sector-charts/sector.functions.ts`: export `getChart` (no behavior change)
- Create: `src/lib/theme-signals/theme.functions.ts`

**Interfaces:**
- Consumes: `getChart`, `getStocks`, `themeSignals`, `stockSignal` types, and `parseCompany`'s `quarters`
- Produces:
  ```ts
  export const loadThemeSignals: ({ data: { exchange?: "NSE" | "BSE"; source?: DataSource; minStocks?: number } })
    => Promise<{ themes: ThemeSignal[]; index: string; asOf: string | null; history: boolean; missing: number }>
  ```
- Behavior:
  - Read `src/data/screener-companies.json` with `node:fs/promises`, cached by mtime. If the read fails, quarters are `[]`.
  - Map companies to symbols the way `symbolOf` in sync.ts does: `nse`, else `${bse}.BO`.
  - Index: `^CRSLDX` or `BSE-500.BO`, daily 1Y. Index returns over 5, 21 and 63 sessions.
  - Stocks: 16 workers over `getStocks()`, as in `loadNearHighs`. On a chart error, `bars: null`.
  - `high52 = max(quote.high52, highest high of the last 250 bars)`, the same as on Near 52W high.
  - `history`: any theme has `earnings.history`.
  - `missing`: stocks without bars.
  - `minStocks` is validated with zod as an int from 1 to 20, default 3.

- [ ] **Step 1: Implement.** Use the zod input validator in the same style as `loadNearHighs`.
- [ ] **Step 2: Verify.** `npx tsc --noEmit` reports no errors.
- [ ] **Step 3: Commit** "Theme signals: server function".

### Task 4: Page, nav and README

**Files:**
- Create: `src/routes/theme-signals.tsx`
- Modify: `src/components/AppShell.tsx` (`PAGES`: add `{ to: "/theme-signals", label: "Theme signals", short: "Themes", icon: Radar }` after Near 52W high, and extend the `Page` type)
- Modify: `README.md`, with one section on what the page shows, plus "Run Sync from Screener once to fill the earnings history"

**Interfaces:**
- Consumes: `loadThemeSignals`, `loadSectorStats` (cache warm-up), `listSectors` (route loader), and `useDataSource`
- The route search is validated with zod, all optional: `q`, `min` (1–20), `running` ("show" | "hide", default "show"), `open` (theme name).

- [ ] **Step 1: Build the page.**
  - Loading copies Near 52W high: warm-up batches of 40, 2 in parallel, a progress bar, then one `loadThemeSignals` call.
  - `set()` uses `resetScroll: false`.
  - Summary stats:
    - themes scanned
    - themes with ≥ 3 clues
    - themes with 2 clues
    - already running
    - an earnings history note: "Run Sync from Screener for quarterly history" when `history` is false
  - Table: Theme (sticky), Stocks, Earnings, Near highs, Volume, Joining in, Clues, Flags.
  - Each clue cell has:
    - a pass icon (lucide `Check` in `text-positive`) or a muted `Minus`
    - `hit/of`, with the share as a thin bar
    - a secondary number: Earnings shows the quarter counts, e.g. "1 → 2 → 3 of 4"; Near highs the median down; Volume the median ×; Joining in the median 1W vs the index
  - Clues column: four dots, filled per clue passed, plus the score.
  - Flags: "Check the news" (amber) when `checkNews`, "Lagging 1M/3M" chips.
  - Tooltips state each rule from `RULES`.
  - Clicking a row toggles `open`. The expanded row lists members sorted by `r1w`, with Sales YoY, PAT YoY, From high, 3M, Vol ×, 1W, and a link to `/sector-charts?sector=<theme>`.
  - Running themes render in a second table section titled "Already running", hidden when `running=hide`.
  - Mobile: the table scrolls sideways inside `thin-scrollbar overflow-x-auto`. No horizontal overflow at 390px.
- [ ] **Step 2: Verify.** `npx tsc --noEmit` and `npm run build` succeed. `npx eslint src/routes/theme-signals.tsx src/lib/theme-signals --rule 'prettier/prettier: off'` reports no new warnings.
- [ ] **Step 3: Check in the browser** (dev server on 8081, puppeteer at 1440 and 390 wide):
  - the page loads and ranks themes
  - expanding a theme works
  - no page overflows sideways
  - the Zerodha source without a login shows the error or empty state
- [ ] **Step 4: Commit** "Theme signals page".
