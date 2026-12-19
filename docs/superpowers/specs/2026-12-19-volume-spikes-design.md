# Volume Spikes scanner — design

## Why
Catch stocks where a candle trades far more than usual (big money stepping in) so the chart can be checked right away.

## Rule
For each stock and timeframe, ratio = candle volume ÷ mean volume of the 20 candles before it.
Flag when ratio ≥ multiple (default 3×).
- Zero-volume candles (Yahoo's 9:15 bar) are never flagged and are skipped when collecting the 20-candle window (the window reaches further back instead).
- Only finished candles are checked: the live (still forming) candle is ignored.
- Option "last N candles" (default 1): a stock is listed if any of its last N finished candles spiked; the row shows the most recent spike.
- Extra column: time-of-day ratio = volume ÷ mean volume of the same time slot on up to 10 earlier sessions (intraday only), so routine opening volume can be told apart.

## Timeframes
15m (new: Yahoo `15m`, ~58 days back), 30m, 1h, 1D.

## Page
`/volume-spikes`, like the other scanners: timeframe tabs, Refresh, multiple input, last-N input.
Table sorted by ratio: symbol, sector, ratio, time-of-day ratio, candle colour, % move of the candle, price, market cap, P/E, candle time.
Clicking a row opens a chart with volume bars, the 20-candle average line and the spike candle marked.

## Approaches
- Plain 20-candle average (picked: the user's rule), with time-of-day ratio as an extra column.
- Time-of-day average only: fewer false hits at the open, but not the rule asked for.
- Alerts during market hours: not now; the list page fits the app.

## Left to the builder
Exact layout, reuse of the existing Yahoo fetch/cache and chart components.
