# Cheat-entry scanner

Finds **cheat entries**: a stock in an uptrend that closes above a small, quiet handle while it is still below its pivot (the earlier high). For each stock it shows today's status, lists every past signal in a period, and checks what happened next. It works on 1, 5, 10, 15 and 30 min, 1 hour, daily and weekly candles, with free Yahoo Finance data.

The app's **Cheat entry** page (`/cheat-entry`) runs this tool and shows its results. The rules live only here.

## Set up (once)

Needs Python 3.11 or newer. In this folder:

```
py -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
```

On Mac or Linux: `python3 -m venv .venv`, then `.venv/bin/python -m pip install -r requirements.txt`.

## Run

```
.venv\Scripts\python main.py                                   daily candles, the app's whole stock list
.venv\Scripts\python main.py -t 15m                            another timeframe: 1m 5m 10m 15m 30m 1h 1d 1wk
.venv\Scripts\python main.py -t all                            every timeframe, one win-rate table at the end
.venv\Scripts\python main.py -s APOLLO,KPL,SIGMAADV            only these stocks
.venv\Scripts\python main.py --from 2026-09-01 --to 2026-11-30 past signals in this period
.venv\Scripts\python main.py --help                            everything else
```

The first full run downloads about 5 minutes of data; later runs only fetch what is new. A timeframe then takes 1 to 5 minutes for about 1,090 stocks, and all eight about 25 minutes.

Each run prints tables and writes to `output/<timeframe>/` (or `output/selected/<timeframe>/` with `-s`):

- `cheat_1d.xlsx`: sheets Today, Past signals, Per stock, Win rates and Notes.
- `cheat_1d.html`: one file with a candlestick chart per stock, EMA 21 / 50, handle, pivot, and marks for cheat, breakout and near-miss candles.
- `.json` files for the app's page.

## Rules

Every number is in `config.yaml`. Each candle is judged only by candles before it, plus its own prices, volume and EMAs.

| Rule | Daily value |
| --- | --- |
| Trend | close > EMA21 > EMA50, and EMA50 higher than 10 candles ago |
| Pivot | highest high of the previous 60 candles (fewer for a young stock, at least 30) |
| Handle | previous 7 candles, no wider than 10%, top at least 1% below the pivot |
| Depth | handle low no more than 20% below the pivot |
| Dry-up | average handle volume below the 50-candle average (can be switched off) |
| **CHEAT** | close above the handle top and below the pivot, volume 1.2x the 20-candle average or an upper-circuit close, close in the top 40% of the range. Only the first candle of a run counts; later ones are listed as "repeat" |
| **BREAKOUT** | close above the pivot and EMA21, volume 1.5x or an upper-circuit close, close in the top half of the range |
| **Near-miss** | the CHEAT price trigger with one or two failed rules; says which and by how much |

**Other timeframes.** A 10% handle means nothing on a 1-min chart: every 7 candles pass. So each timeframe multiplies the handle, depth and outcome percentages by its `scale`, about the square root of its length compared with a day (5 min: 0.12, so a 1.2% handle). Set `scale: 1` to use the daily numbers as written.

**Today's groups.** Triggered today, triggered in the last 5 days and within 5% of the pivot, setting up (valid handle, close within 2% of the trigger), extended, no setup. On intraday candles "today" is the latest session. Stocks that have not triggered show the levels the next candle will be judged by.

## What happened next

Entry is the signal candle's close.

- **WORKED** gained 10% (scaled) before the signal candle's low broke, **FAILED** broke it first, **NEITHER** did neither in time, **OPEN** is still running.
- **Win rate at 1R to 4R**: the share of trades that reached that multiple of the risk before the stop, for a stop at the trigger candle's low and one at the handle low. If one candle touches both, it counts as stopped. A gap past the stop fills at the open.
- **Avg R** is after costs (0.1% same day, 0.25% overnight) and includes trades closed when time ran out.
- **Held** until 3:15 on 1, 5 and 10 min (entries by 2:00), 15 trading days on 15 min to daily, 15 weeks on weekly.
- Only signals whose whole holding period is over are counted. A stop closer than 0.2% is left out of the R results.
- **Any strong close** is the yardstick: random candles of the same stocks that closed in the top 40% of their range.

### Results on 3 December 2026

CHEAT signals, stop at the trigger low, after costs. The last column is the average at 2R for "any strong close".

| Candles | Period | Signals | 1R | 2R | 3R | 4R | Avg at 2R | Any strong close |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 min | 5 Nov – 3 Dec 2026 | 11,320 | 42.7% | 29.3% | 22.6% | 17.1% | −0.49R | −0.43R |
| 5 min | 6 Oct – 3 Dec 2026 | 5,104 | 45.6% | 27.8% | 17.1% | 11.7% | −0.27R | −0.36R |
| 10 min | 6 Oct – 3 Dec 2026 | 1,903 | 44.1% | 24.3% | 13.3% | 8.3% | −0.12R | −0.32R |
| 15 min | 6 Oct – 3 Dec 2026 | 1,286 | 50.6% | 37.4% | 30.8% | 27.3% | −0.36R | −0.62R |
| 30 min | 6 Oct – 3 Dec 2026 | 655 | 52.3% | 39.8% | 32.5% | 28.5% | −0.13R | −0.41R |
| 1 hour | Dec 2024 – Dec 2026 | 5,167 | 48.8% | 33.4% | 25.0% | 19.8% | −0.24R | −0.48R |
| Daily | Dec 2021 – Dec 2026 | 3,888 | 52.5% | 33.0% | 20.4% | 13.5% | +0.06R | −0.03R |
| Weekly | Dec 2016 – Nov 2026 | 1,171 | 57.0% | 38.7% | 26.6% | 18.3% | +0.29R | +0.21R |

The daily edge is small and not steady: the average at 2R was +0.28R in 2023, −0.05R in 2024, −0.12R in 2025 and +0.09R in 2026.

## Limits

- **The stock list is today's list of strong stocks**, so every past result looks better than it would have been. Compare with "any strong close" rather than with zero.
- A close at the upper circuit often has no sellers, so those entries may not have been possible. "CHEAT by circuit only" is shown apart.
- Signals on the same stock can overlap, and the same market days drive many signals at once, so the samples are smaller than they look.
- Yahoo gives 30 days of 1-min, 60 days of 5-min and 2 years of hourly candles. Saved candles are kept, so the 1-min and 5-min history grows with regular runs.
- Yahoo blanks the 9:15 candle's volume on past days. From 10 min up it is rebuilt from the day's total; on 1 and 5 min it is unknown, so those candles cannot trigger by volume.
- Daily and weekly scans have no turnover limit. Set `min_turnover_cr` to drop thinly traded stocks.

Not financial advice.

## Files

`data.py` downloads and shapes candles, `rules.py` holds the rules and today's groups, `backtest.py` the outcomes and win rates, `report.py` (with `report_template.html`) the output, `main.py` the command line.

Tests: `.venv\Scripts\python -m pytest`. They cover the rules on made-up prices, looking ahead, and the known cases on saved real candles. One known case differs from the original request: SIGMAADV on 1 December 2026 is a near-miss, because its handle low is 23.9% below the pivot and the limit is 20%.
