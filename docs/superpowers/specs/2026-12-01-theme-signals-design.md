# Theme signals — design

## Why
Catch a theme (Screener Industry) before its big move by checking, each week, the clues a theme
usually leaves in order. It builds a watchlist; it is not a buy signal.

## What the user approved
A new page, built on the `theme-signals` branch. One row per theme. The five clues are shown as
pass/fail with their numbers. Themes with more clues passing rank higher. Themes that have already
run are kept apart.

## Approaches
1. **Read the quarterly results table during the Screener sync (chosen).** The sync already opens
   every company page, and that page has sales and net profit for 13 quarters. It costs no extra
   requests, but one fresh sync is needed before the history appears.
2. Save a snapshot of the latest quarter's growth on each sync and build history over time.
   Rejected: it would take quarters before the "rising count" clue works.
3. Fetch the quarterly pages on demand from the new page. Rejected: about 1,100 Screener requests
   per visit, slow, and hard on Screener.

## Data
- **Universe:** the stock list, i.e. the user's Screener screen. **Theme** = the stock's sector.
  Only themes with at least 3 stocks are shown by default (adjustable).
- **Quarterly history:** `parseCompany` also reads the Quarterly Results table. It keeps the last
  9 quarters of `{ q: "YYYY-MM-DD", sales, pat }` in `screener-companies.json`. The page reads that
  file on the server. Before a re-sync, it falls back to the CSV's latest-quarter growth figures,
  and the earnings clue says history needs a sync.
- **Prices:** the shared daily 1Y chart cache (Yahoo or Zerodha), warmed in batches by the page
  like Near 52W high. The benchmark is Nifty 500 (BSE 500 for BSE).

## The clues (my calls on thresholds; shown in tooltips)
1. **Earnings improving across the group.** A stock "improves" in a quarter when sales YoY ≥ 15%
   and net profit YoY ≥ 15%. If last year's profit was ≤ 0, it counts when profit turned positive.
   For each of the last 4 quarters, the theme shows improving stocks out of those that reported.
   **Pass:** at least 40% improving in the latest quarter, and the count is higher than the
   previous quarter's.
2. **Near highs without much gain.** A stock qualifies when it is within 10% of its 52-week high
   and its 3-month return is ≤ 15%. **Pass:** at least 40% of the theme qualifies.
3. **Volume before price.** A stock qualifies when its average volume over the last 5 sessions is
   at least 1.5× its 1-year average, and its 5-session price change is within ±5%.
   **Pass:** at least 30% of the theme qualifies.
4. **More stocks join in, theme starts beating the market.** **Pass:** at least 70% of the theme's
   stocks are up over 5 sessions, and the theme's median 5-session return beats the index's.
   The table also shows whether the theme was lagging the index over 1 and 3 months.
5. **Trigger.** This cannot be detected from data, so it is not scored. Instead, a "Check the news"
   flag shows when clue 4 passes but the theme's median sales growth is under 10%, meaning the
   move isn't backed by earnings.

**Score** = clues 1–4 passed (0–4). **Already running:** the theme's equal-weight 3-month return
beats the index by 15 points or more. These themes are listed in their own section below the rest.
The remaining themes are ranked by score, then by how close they are to passing the clues they
miss.

## Page
- Route `/theme-signals`. Nav label "Theme signals", short label "Themes".
- Same shell and controls as the other pages: `DataMenu` (source, exchange), search, minimum
  stocks, and a progress bar while candles load.
- The table has these columns: theme, stocks, earnings (counts for the last 4 quarters), near
  highs, volume, joining in, clues (score), and flags.
- Clicking a theme expands it to list its stocks with per-stock figures: sales and PAT YoY, % from
  the high, 3-month return, volume ratio and 5-session return. Each stock links to Sector charts.
- Responsive like the rest: sticky first column, and the table scrolls sideways on phones.

## Non-goals
- No buy or sell signals, no alerts, no news fetching.
- No new chart features. The user has rejected several chart additions, so none are included.

## Left to the builder
Exact visual treatment within the existing design system, wording of tooltips, and number formats.
