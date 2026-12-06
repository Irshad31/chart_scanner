# NSE Sector Charts

Two pages for following Indian stocks sector by sector, using free Yahoo Finance data:

- **Sector charts** (`/sector-charts`, also opens at `/`): every stock of one sector on a single page.
- **Sector overview** (`/sector-overview`): every sector in one table, and the dates each was improving, strong, weakening or weak.
- **Base scanner** (`/base-scanner`): flat bases, tight consolidations and flags, long and short, from 1-min to weekly charts.
- **Cheat entry** (`/cheat-entry`): early breakouts from a small handle below the pivot, with a backtest, on 1-min to weekly charts.

## Run it

```
npm install
npm run dev
```

Open the address it prints (usually http://localhost:8080).

## Sector charts

- **Pick a sector** from the searchable dropdown, step with **Prev / Next sector** (keys `[` `]`), or use **Find a stock** to search all sectors (key `/`). Charts load a few at a time with a progress bar.
- **Timeframe:** 1, 5, 15 or 30 min, or daily (default). **Period:** Today / 2 days / 5 days intraday (30 min also has 10 days); 1M / 3M / 6M / 1Y daily.
- **Every chart:** candles, volume, EMA 10 / 21 / 50 (tick or untick each in the key; EMA 10 is off by default), VWAP on intraday bars, a dashed line at the close before the period, and month/day/hour labels along the bottom. Newly listed stocks keep normal candle widths on daily charts.
- **Exchange** (in the Data & options menu, the button that shows e.g. "Yahoo · NSE · RS vs Nifty 500"): NSE or BSE. If Yahoo has no data under the usual ticker, the app tries the other exchange, then Yahoo's search (e.g. NSE SME stocks are `SYMBOL-SM.NS`).
- **RS vs** (same menu): Nifty 500 (default) or Nifty 50 (Sensex / BSE 500 on BSE). RS = (1 + stock %) ÷ (1 + index %) − 1 over the same period.
- **Sort:** down from 52-week high (default, least first), relative strength, % change, or A–Z.
- **Layouts:** *Grid* (1–6 stocks per row; on daily bars the period follows: 1 → 1Y, 2 → 6M, 3 → 3M, 4–6 → 1M), *Focus* (one large chart with a live quote panel; keys ← →) and *List*. Keys `g` `f` `l`.
- **Stage history** (below the summary): the open sector's own price line over its improving, strong, weakening and weak stages, with dates and % change. *Show chart* opens the large chart and the list of stages. Same rules as *Stage history* in Sector overview, always on daily prices.
- **Sector summary:** average change over the period and today, up/down count, sector vs index, strongest and weakest RS.
- Intraday charts refresh during market hours while *Auto* is ticked. The page address keeps the view, so it can be bookmarked.

## Sector overview

One row per sector: stocks, average day %, up/down today, average % and up/down over the period, sector vs index, strongest and weakest RS. Click a column heading to sort; click a row to open that sector in Sector charts. Above the table: market breadth across all stocks.

**Stage history** (the View switch) shows how each sector itself moved from date to date, for example *Weakening 9 Oct – 6 Nov −1.2%, Strong since 9 Nov +5.7%*. No index is involved: a sector is the equal-weight average price of its stocks (without SME stocks, unless it has only those), judged against its own 10-day and 50-day average (EMA).

| Stage | 10-day average | 50-day average |
| --- | --- | --- |
| Improving (recovering) | above | below |
| Strong (rising) | above | above |
| Weakening (slipping) | below | above |
| Weak (falling) | below | below |

- Each row draws the sector's average price over its coloured stages. Click a sector for a large chart with its 10 and 50-day averages, and a list of all its stages in about the last 9 months.
- The % is the sector's own change from the first to the last day of the stage.
- A new stage counts once it has held 3 trading days, and is then dated from its first day, so its % includes days before it was confirmed. Until then the row says e.g. *maybe Strong, day 2 of 3*. Earlier dates don't change later.
- Click a stage at the top to see only those sectors.
- Sectors with under 50 trading days of prices are listed under *No stage yet*. With 1–2 stocks, one stock decides the stage.
- *Sector strength* in Today's table is a different thing: it compares sectors with Nifty 500.

Rules: `src/lib/sector-charts/stages.ts`; `node --test src/lib/sector-charts/stages.test.ts` checks them.

**Sector rotation** (in *Sector strength*, below the Gaining / Weakening lists) has two rotation charts on the same week: your sectors on top, the Nifty sector indices below. Each trail is a line's last 4, 8 or 12 weeks, the big dot its newest week.

- Across (RS-Ratio): the line ÷ the benchmark, its 4-week average against its 13-week average; 100 = its usual level. Up (RS-Momentum): how RS-Ratio changed over 4 weeks.
- Quadrants: *Leading* (strong and gaining), *Weakening* (strong but fading), *Lagging* (weak and fading), *Improving* (weak but gaining). Lines usually turn clockwise.
- Your sectors: those with 5+ stocks, without SME stocks, compared with the same average over all your stocks (or Nifty 500 with the switch; most sectors then lean the same way, because Nifty 500 follows large companies). It starts with the 12 largest; *Showing … sectors* picks others. Click a trail to open its charts.
- Nifty sector indices: compared with Nifty 500. Yahoo has no price history for some (Private Bank, Healthcare, Consumer Durables, Media, Oil & Gas, Commodities); Zerodha may have them.
- The week slider moves both charts back in time. Rules: `src/lib/sector-charts/rotation.ts` (`rotation.test.ts`).

## Base scanner

Finds **flat bases**, **tight consolidations** and **flags** (a sharp pole, then a short pause at its top) on 1m, 5m, 10m, 30m, 1h, 2h, 4h, 1D and 1W charts, long (base near the highs, breaking up) and short (base near the lows, breaking down). It scans the same stock list as the other pages, so **Sync from Screener** updates it too, plus any stocks in `src/data/extra-stocks.csv` (symbol, name, sector), which the sync never touches: add a row there for a stock the Screener list leaves out. Bars always come from Yahoo (10-min, 2-hr and 4-hr are built from 5-min and 1-hr bars).

- **Timeframe** and **Session** pick what to scan; *Auto* re-scans during market hours. The first scan of a timeframe downloads the whole list in batches and can take a minute or two.
- **Setups:** *Forming* (bases still building, with trigger, stop, target and distance to trigger) and *Breakouts* (with entry, result and whether volume confirmed it). Click a row for the chart, trade plan, position size and filter checks.
- **Level breakout** (5-min, long and short): price moves sideways under a flat ceiling (over a flat floor, for shorts) for at least 20 bars, which may start on earlier days, touching the level at least twice over an hour or more, with the base no more than 3% deep and no trend rule. Any close at least 0.1% beyond the level is a breakout: a gap at the open (judged at 9:20, as Yahoo gives the 9:15 bar no volume) and breakouts after 3:00 (listed, marked too late to enter) included. After a breakout the next one needs a new base, unless a higher level that was already in place (touched before it) breaks; within 30 minutes of a breakout only a level at least 0.5% higher counts. Breakout quality is graded rather than required. In a backtest on this list (5-min, 39 sessions, 8 Oct – 4 Dec 2026, after 0.1% costs) the strongest breakouts from quiet bases closed 0.5–2% beyond on a candle 2.5× the base's average and 3× its volume, and even those made only +0.04R to +0.07R a trade; breakdowns (shorts) lost under every filter tried, in a period when the Nifty rose about 14%. It fires often (about 1,600 a day across the list, mostly grade C), so filter by grade.
- **Quiet base** (5-min, long only): a long, dead-quiet stretch (48+ bars, may start on earlier days, within 2.5% and 0.8× a normal day's range, no trend rule) broken by a candle at least 2.5× the base's average candle on 3× its volume, closing 0.5–2% above it, with the stop (base low) 1–4% away and at least ₹5 cr traded a day. A 9:15 breakout is judged at 9:20; after a breakout the next one needs a new base. Backtested on this list (5-min, 39 sessions, 8 Oct – 4 Dec 2026, after 0.1% costs): +0.07R a trade in the first half of the sessions and +0.04R in the second at a 2R target. A small edge: treat it as a watchlist. Shorts are not scanned: quiet-base breakdowns lost under every filter tried.
- **Grade:** A = no filter failed (market, sector peers, relative strength, breakout volume, breakout force, not extended, stop room, timing, room to target, liquidity, circuit risk; one caution allowed), B = one failed, C = two or more. *Breakout force* (level breakouts and quiet bases): pass at 2.5× the base's average candle and 3× its volume, a caution with one of the two, a fail with neither. *Not extended* and *Stop room* apply to 1- to 10-min charts: a breakout closing 2–4% beyond the trigger is a caution and 4%+ a fail, and a stop under 1% away is a caution (in the backtest, closes far beyond the trigger and stops under 1% did clearly worse).
- **Stats** (win rate and average R per setup over the loaded history), **Journal** (saved in your browser, CSV export) and **Risk & rules** (1% position sizing, daily loss limit).

1–10 min are same-day (base inside one session, squared off at 3:15); 30 min and up are swing (bases may span sessions, held to stop or 2R target, 21 EMA instead of VWAP). Rules: `RULES` and `TF_RULES` in `src/lib/base-scanner/engine.ts`; download: `src/lib/base-scanner/yahoo.ts`; page: `src/routes/base-scanner.tsx`; `node --test src/lib/base-scanner/engine.test.ts` checks the flag and level-breakout rules.

## Intraday

The intraday base-breakout playbook (NSE, 5-min), on its own page. Bars come from the same Yahoo downloads as the Base scanner (5-min for the trigger and exits, daily for the watchlist).

- **Watchlist (Pass 1):** the evening checks on the day before the chosen session, 1 point each: narrowest range of 7 days, range under 3%, volume under 70% of the 20-day average, close in the top 30% of the range, close > EMA 20 > EMA 50, within 5% of the 20-day high. Stocks scoring 4+ that trade at least ₹5 cr a day. *Next session* runs the same checks on the chosen session once it has closed.
- **Signals (Pass 2):** an 18+ bar base under 2% wide (it may be yesterday, for opening drives), then a 5-min close above it on 5× the last 20 bars' volume, above VWAP, green and closing in its upper half. A 9:15 breakout is judged at 9:20 (Yahoo gives the 9:15 bar no volume). Watchlist stocks only, or all stocks. Tags: day volume 2×+, round number, prior-day high. Warnings: illiquid, up 10%+ on the day, late gap chase, weak market, after an earlier climax, more than 5% above the base, after 3:00.
- **Trade and exits:** entry at the trigger candle's close (style A); stop at the trigger candle's low or the base midpoint, whichever is closer. 25% at 2R, 50% on the first exhaustion signal (climax bar, +12% within an hour, wick cluster, failed second push, stall, gap-up first hour), 25% on a chandelier trail (2.5× ATR below the high, after 2R). Breakeven at 1R; a close back inside the base before 1R exits everything; after exhaustion the runner exits on a close below the 9 EMA or the prior bar's low; out at 15:15. Each trade also shows hold-to-close and fixed-2R results.
- **Stats:** average results per setup type over the finished sessions loaded (about 11).

Not simulated: first-flag (style B) entries, the upper-circuit rule, overnight (BTST) carries; surveillance lists (ASM/GSM, T2T) are not checked. On 39 sessions of the earlier backtest and the ~11 sessions loaded here, breakouts like these averaged about 0R across the whole list. Rules: `src/lib/intraday/engine.ts`; page: `src/routes/intraday.tsx`; `node --test src/lib/intraday/engine.test.ts` checks them.

## Opening range

Same-day breakouts, long and short, on its own page with its own rules (the Base scanner is not affected). Stop: the other side of the range or base. Target: 1R, 1.5R or 2R. Out at 3:15. Only finished candles count, and results are after 0.1% costs.

- **First 5 / 15 / 30 min:** the first 5-min close beyond the high or low of the opening minutes, before 2:00.
- **Quiet base (1-min):** the stock opens within 0.5% of yesterday's close, then builds a base that starts between 9:15 and 10:00, lasts 30+ minutes, sits within 1% of yesterday's close, is no wider than a fifth of a normal day's range and has the 21 and 50 EMA close together. The first 1-min close beyond it before 12:00 is the breakout. The chart also shows yesterday's last 30 candles. Yahoo's 1-min bars only go back about 4 sessions here.
- **Waiting** lists stocks still inside their range or base, closest to the trigger first. **Checks** are context, not a filter.

Tested on Yahoo bars for this stock list, after costs:

| Setup | Sessions | Win rate at 1R | Average at 1R |
| --- | --- | --- | --- |
| Opening range, all 6 checks, sessions used to choose the checks | 17 (21 Oct – 13 Nov 2026) | 56–58% | +0.09R to +0.15R |
| Opening range, all 6 checks, later sessions | 12 (16 Nov – 2 Dec 2026) | 47–49% | −0.04R to −0.07R |
| Quiet base, every signal | 19 (4 Nov – 2 Dec 2026) | 50.9% | −0.13R |
| Quiet base, all 3 checks (228 trades) | same | 54.4% | −0.03R |

None of these is a proven edge. The stock list is today's list, which can flatter past results.

Rules: `RULES` in `src/lib/opening-range/engine.ts` and `QUIET` in `src/lib/opening-range/quiet-base.ts`; page: `src/routes/opening-range.tsx`; `node --test src/lib/opening-range/*.test.ts` checks them.

## Cheat entry

Early breakouts from a small, quiet handle below the pivot, on 1, 5, 10, 15 and 30 min, 1 hour, daily and weekly candles. The rules, downloads and backtest are a Python tool in `cheat-entry/`, set up once as its [README](cheat-entry/README.md) describes. The page runs it and shows the results, so like the Screener sync it works when the app runs on your own computer.

- **Today:** each stock's group (triggered today, triggered in the last 5 days, setting up, extended, no setup) with trigger, pivot, handle, stops and risk.
- **Past signals:** every cheat, breakout and near-miss in a period you choose, what happened after it, and the win rate at 1R to 4R for that period. Click one to see it on the chart.
- **Per stock** and **Win rates**, the second for every timeframe next to random strong closes of the same stocks.
- **Scan** downloads new candles and checks every stock on the chosen timeframe (about 2 to 5 minutes). It also writes an Excel file and an HTML report to `cheat-entry/output/`.

Every number is in `cheat-entry/config.yaml`.

## Data source: Yahoo or Zerodha

The **Data & options** menu on each page (the button showing e.g. "Yahoo · NSE") picks where candles come from (remembered in your browser). Yahoo needs no setup. For Zerodha (Kite Connect):

1. Create an app at https://developers.kite.trade/apps and set its **Redirect URL** to `http://localhost:8080/zerodha/callback` (use the port your dev server prints).
2. Copy `.env.example` to `.env` (already done once) and fill in `KITE_API_KEY` and `KITE_API_SECRET`. Restart `npm run dev`.
3. Open the Data & options menu, choose **Zerodha** and click **Connect Zerodha**. Zerodha tokens expire around 6 AM, so connect once a day.

Historical candles need a Kite Connect plan with historical data. Zerodha allows 3 historical requests a second, so the Sector overview loads more slowly on Zerodha. `.env` and the saved daily session (`.zerodha-session.json`) are git-ignored.

## Sync from Screener

The **Sync from Screener** button (in the header) replaces the stock list with the stocks of a public Screener screen. Each sync reads every page of the screen and every company page (about 1 minute per 75 stocks), then shows market cap, quarterly sales and PAT growth, and the upcoming result date on each stock. The original list is kept once in `src/data/nse-stocks.backup.csv`. The sync writes files, so it works when the app runs on your own computer.

## Changing things

- Stock list: `src/data/nse-stocks.csv` (`symbol,name,sector`, then the Screener columns after a sync).
- Screener screen address: `SCREENER_SCREEN_URL` in `src/lib/screener/sync.ts`.
- Data download: `src/lib/sector-charts/market-data.ts` (Yahoo, plus NSE / BSE live quotes).
- Timeframes, periods, indices and EMA colours: `src/lib/sector-charts/types.ts`.
- Pages: `src/routes/sector-charts.tsx` and `src/routes/sector-overview.tsx`.

Yahoo Finance data is free but can be delayed or have gaps. Not financial advice.
