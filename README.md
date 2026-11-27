# NSE Intraday Base Scanner

Finds **flat bases** and **tight consolidations** on **1-minute and 5-minute** charts of NSE stocks, using free Yahoo Finance data. Both setups are detected long (a base near the session's highs, breaking out upward) and short (a base near the lows, breaking down).

## Run it

```
npm install
npm run dev
```

Open the address it prints (usually http://localhost:8080). The stock list has about 1,650 NSE stocks; the first scan downloads them in batches of 25 and takes a couple of minutes (a 1-min scan of the full list then takes about 5–10 seconds to analyse). Use the **1-min / 5-min** switch to change timeframe.

## The setups

Every base must form inside a single session. Distances are measured in ATR (the stock's normal bar size), so the rules work the same for cheap and expensive stocks.

| | 5-min | 1-min |
|---|---|---|
| Flat base length | 20–60 bars (1 h 40 min – 5 h) | 30–120 bars (30 min – 2 h) |
| Tight consolidation length | 5–15 bars (25–75 min) | 10–30 bars (10–30 min) |

**Flat base (long):** range at most 5× ATR (and tighter for shorter bases), after a rise of at least 4× ATR, sitting near the recent highs, with at least 70% of closes above a rising 50 EMA and volume at or below normal. Trigger: a close above the base high.

**Tight consolidation (long):** range at most 1.5× ATR, near the highs after a rise of at least 3× ATR, riding a rising 21 EMA that is above a rising 50 EMA. Trigger: a close above the range high.

**Shorts** are the exact mirror image (the scanner runs the same rules on an upside-down chart).

For every setup: stop = the other side of the base, target = 2× risk. Breakouts are tracked to the target, the stop, or the 3:15 MIS square-off.

## Screens

- **Setups → Forming:** bases still building at the latest bar, with the trigger price, stop, target and distance to trigger.
- **Setups → Breakouts:** every breakout in the session, with entry, result and whether volume confirmed it (≥ 1.5× normal for that time of day).
- **Filters and grade:** Nifty direction and VWAP, sector peers, strength vs Nifty, breakout volume, time of day, room to the 2R target, liquidity (≥ ₹50 crore traded a day) and circuit risk. Grade A = no filter failed.
- **Sectors:** every sector ranked by the average % change of its stocks, best at the top, for today or the last hour. Chart A shows the ranking with Nifty 50 as a dashed reference line; chart B adds how many stocks are up vs down and how many setups each sector has, and tapping a sector filters the setup list to it. Sectors with only 1–2 stocks are hidden unless you tick the box.
- **Sector charts** (`/sector-charts`, or the *Sector charts* button in the header): every stock of one sector on a single page. Pick a sector from the searchable dropdown or step through them with **Prev / Next sector** (keys `[` and `]`). Charts load one by one, four at a time, with a progress bar.
  - **Timeframe:** 1 min, 5 min, 15 min, 30 min or daily bars. **Period:** Today / 2 days / 5 days for intraday bars, 1M / 3M / 6M / 1Y for daily bars.
  - **Every chart** shows candles, volume, EMA 10, EMA 21, EMA 50 and, on intraday bars, VWAP, plus a dashed line at the previous close (or the close before the period). The EMAs are worked out on extra history before the window, so they are already settled on the first bar shown.
  - **Exchange:** NSE (Yahoo `.NS` tickers) or BSE (Yahoo `.BO` tickers).
  - **Sort:** relative strength (strongest or weakest first), % change (gainers or losers), or A–Z. Relative strength is the stock's % change against Nifty 50 (Sensex for BSE) over the same period: (1 + stock %) ÷ (1 + index %) − 1.
  - **Layouts:** *Grid* (cards, the default), *Focus* (one large chart with Prev / Next stock, a live quote panel and a strip of the sector's other stocks; keys ← →; the last stock moves on to the next sector) and *List* (sector list on the left, full-width charts on the right). Keys `g`, `f`, `l` switch layouts.
  - **Live quote** (Focus view): taken from NSE's own quote API (nseindia.com) or BSE's (bseindia.com), with Yahoo Finance as the fallback. Both exchanges block many cloud servers, so this works best when you run the app on your own computer. The panel shows which source it used.
  - Intraday charts refresh themselves during market hours (every minute on 1-min bars, every 2 minutes otherwise) while *Auto* is ticked. The page address keeps the sector, timeframe, period, exchange, sort and layout, so you can bookmark or share a view.
- **Stats:** win rate and average R for each setup and side over the loaded sessions (about 3 on 1-min, 10 on 5-min).
- **Journal** (saved in your browser, CSV export) and **Risk & rules** (1% position sizing, daily loss limit).

## Changing things

- Stock list: `src/data/nse-stocks.csv` (`symbol,name,sector`).
- Rules: `RULES` and `TF_RULES` at the top of `src/lib/intraday/engine.ts`.
- Data download: `src/lib/intraday/yahoo.ts` (scanner) and `src/lib/sector-charts/market-data.ts` (sector charts: Yahoo, NSE and BSE).
- Sector charts: timeframes, periods and EMA colours in `src/lib/sector-charts/types.ts`; the page is `src/routes/sector-charts.tsx`.

Yahoo Finance data is free but can be delayed or have gaps. For education and paper trading, not financial advice.
