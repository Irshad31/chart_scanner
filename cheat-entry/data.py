"""Candles from Yahoo Finance, kept on disk so a re-run only downloads what is new.

Yahoo has no 10-min candle and leaves out part of the 9:15 volume in the others, so
10, 15 and 30 min are built from 5-min candles, and weeks from days.
"""
from __future__ import annotations

import csv
import html
import pickle
import random
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import requests

IST = timezone(timedelta(hours=5, minutes=30))
SOURCE = {"1m": "1m", "5m": "5m", "10m": "5m", "15m": "5m", "30m": "5m", "1h": "60m", "1d": "1d", "1wk": "1d"}
MINUTES = {"1m": 1, "5m": 5, "10m": 10, "15m": 15, "30m": 30, "1h": 60}
SOURCE_MINUTES = {"1m": 1, "5m": 5, "60m": 60}
CHUNK_DAYS = {"1m": 7}  # the most Yahoo gives per request, where that is less than the history
OPEN, CLOSE = 9 * 60 + 15, 15 * 60 + 30
PRICES = ["open", "high", "low", "close"]
COLUMNS = [*PRICES, "volume"]
MERGED = {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
_local = threading.local()


def ist_now() -> datetime:
    return datetime.now(IST).replace(tzinfo=None)


def read_stocks(path: str | Path) -> list[dict]:
    with open(path, encoding="utf-8-sig", newline="") as f:
        # The list has a few symbols like "GVT&AMP;D".
        return [{"symbol": html.unescape(r["symbol"].strip()), "name": html.unescape(r["name"].strip()), "sector": (r.get("sector") or "").strip() or "Other"}
                for r in csv.DictReader(f) if r["symbol"].strip()]


# ---- download

class NoData(Exception):
    """Yahoo does not know this ticker or has no candles for it."""


def _empty() -> pd.DataFrame:
    return pd.DataFrame(columns=COLUMNS, index=pd.DatetimeIndex([]), dtype=float)


def _request(ticker: str, interval: str, start: int, end: int) -> pd.DataFrame:
    if not hasattr(_local, "session"):
        _local.session = requests.Session()
        _local.session.headers["User-Agent"] = "Mozilla/5.0"
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{requests.utils.quote(ticker)}"
    params = {"period1": start, "period2": end, "interval": interval, "includePrePost": "false"}
    problem = ""
    for attempt in range(5):
        if attempt:
            time.sleep(2 ** attempt + random.random())  # rate-limited or a network hiccup
        try:
            res = _local.session.get(url, params=params, timeout=20)
        except requests.RequestException as e:
            problem = type(e).__name__
            continue
        if res.status_code in (400, 404, 422):
            raise NoData(ticker)
        if res.status_code == 200:
            break
        problem = f"HTTP {res.status_code}"
    else:
        raise RuntimeError(f"Yahoo Finance: {problem} for {ticker}")
    result = (res.json()["chart"]["result"] or [{}])[0]
    if not result.get("timestamp"):
        return _empty()
    index = pd.to_datetime(result["timestamp"], unit="s", utc=True).tz_convert(IST).tz_localize(None).as_unit("ns")
    return pd.DataFrame(result["indicators"]["quote"][0], index=index)[COLUMNS].astype(float)


def clean(raw: pd.DataFrame, interval: str) -> pd.DataFrame:
    """One row per candle, regular session only, prices to the paisa."""
    d = raw.dropna(subset=PRICES).copy()
    d["volume"] = d["volume"].fillna(0)
    if interval == "1d":
        d.index = d.index.normalize()
    else:
        m = d.index.hour * 60 + d.index.minute
        # Yahoo adds a 15:30 closing-price row, and the live candle at an odd time.
        d = d[(m >= OPEN) & (m < CLOSE) & ((m - OPEN) % SOURCE_MINUTES[interval] == 0) & (d.index.second == 0)]
    d = d[~d.index.duplicated(keep="last")].sort_index()
    d[PRICES] = d[PRICES].round(2)
    return d


def _fetch(ticker: str, interval: str, start: datetime, now: datetime) -> pd.DataFrame:
    unix = lambda t: int(t.replace(tzinfo=IST).timestamp())
    step, parts, at = timedelta(days=CHUNK_DAYS.get(interval, 100_000)), [], start
    while at < now:
        parts.append(_request(ticker, interval, unix(at), unix(min(at + step, now))))
        at += step
    parts = [p for p in parts if len(p)]
    return clean(pd.concat(parts), interval) if parts else _empty()


def tickers(symbol: str) -> list[str]:
    """Yahoo names to try: NSE, then NSE's SME and trade-to-trade series."""
    return [symbol] if "." in symbol else [f"{symbol}.NS", f"{symbol}-SM.NS", f"{symbol}-BE.NS"]


def last_session_close(now: datetime) -> datetime:
    """When the latest weekday session had fully closed (a holiday only costs one extra download)."""
    t = now.replace(hour=15, minute=45, second=0, microsecond=0)
    if now < t:
        t -= timedelta(days=1)
    while t.weekday() > 4:
        t -= timedelta(days=1)
    return t


def merge(old: pd.DataFrame, new: pd.DataFrame) -> pd.DataFrame | None:
    """Add newer candles to saved ones; None if prices were restated (a split or bonus)."""
    both = old.index.intersection(new.index)
    if not len(both) or (new.loc[both, "close"] / old.loc[both, "close"] - 1).abs().median() > 0.005:
        return None
    out = pd.concat([old[~old.index.isin(new.index)], new]).sort_index()
    # Yahoo later blanks the 9:15 volume it showed on the day: keep the larger one.
    out.loc[both, "volume"] = np.maximum(old.loc[both, "volume"], new.loc[both, "volume"])
    return out


class Store:
    """Saved candles, one file per stock and interval."""

    def __init__(self, cache_dir: str | Path, history_days: dict[str, int], now: datetime | None = None, offline: bool = False):
        self.dir, self.history, self.now, self.offline = Path(cache_dir), history_days, now or ist_now(), offline

    def get(self, symbol: str, interval: str) -> pd.DataFrame:
        path = self.dir / interval / f"{symbol}.pkl"
        saved = None
        if path.exists():
            with open(path, "rb") as f:
                saved = pickle.load(f)
        if saved and (self.offline or self._fresh(saved["at"])):
            return saved["bars"]
        if self.offline:
            raise NoData(symbol)
        oldest = self.now - timedelta(days=self.history[interval])
        bars, ticker = None, saved["ticker"] if saved else None
        if saved and saved["bars"].index[-1] > oldest:
            overlap = timedelta(days=10 if interval == "1d" else 4)
            start = max(oldest, saved["bars"].index[-1].to_pydatetime().replace(hour=0, minute=0) - overlap)
            new = _fetch(ticker, interval, start, self.now)
            bars = merge(saved["bars"], new) if len(new) else saved["bars"]
        if bars is None:
            for t in [ticker] if ticker else tickers(symbol):
                try:
                    found = _fetch(t, interval, oldest, self.now)
                except NoData:
                    continue
                if len(found):
                    bars, ticker = found, t
                    break
        if bars is None:
            raise NoData(symbol)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + ".tmp")
        with open(tmp, "wb") as f:
            pickle.dump({"at": self.now, "ticker": ticker, "bars": bars}, f)
        tmp.replace(path)
        return bars

    def _fresh(self, at: datetime) -> bool:
        trading = self.now.weekday() < 5 and OPEN <= self.now.hour * 60 + self.now.minute < CLOSE + 15
        return self.now - at < timedelta(minutes=1) or (not trading and at >= last_session_close(self.now))


# ---- shape the candles for one timeframe

def fill_open_volume(bars: pd.DataFrame, daily_volume: pd.Series, estimate: bool, today: pd.Timestamp) -> pd.DataFrame:
    """Yahoo shows 0 volume for the 9:15 candle of past days. Where `estimate`, use the
    day's volume less every other candle's; otherwise mark it unknown (NaN).

    The rebuilt figure stands for something that was known at the time; the day's total is
    only how we recover it. It also picks up the small closing-session volume, which is
    why it is not used on 1 and 5 min, where that would be a large share of one candle."""
    d = bars.copy()
    day = d.index.normalize()
    blank = (d.index.hour * 60 + d.index.minute == OPEN) & (d["volume"] == 0).to_numpy()
    if not blank.any():
        return d
    fill = np.full(len(d), np.nan)
    if estimate:
        rest = daily_volume.reindex(day).to_numpy() - d["volume"].groupby(day).transform("sum").to_numpy()
        fill = np.where((rest > 0) & (day < today), rest, np.nan)
    d.loc[blank, "volume"] = fill[blank]
    return d


def aggregate(bars: pd.DataFrame, minutes: int) -> pd.DataFrame:
    """Merge candles into longer ones that start at the 9:15 open."""
    m = bars.index.hour * 60 + bars.index.minute
    key = bars.index.normalize() + pd.to_timedelta(OPEN + (m - OPEN) // minutes * minutes, unit="m")
    out = bars.groupby(key).agg(MERGED)
    out.loc[bars["volume"].isna().groupby(key).any(), "volume"] = np.nan
    return out


def weekly(daily: pd.DataFrame) -> pd.DataFrame:
    """Monday-dated weeks."""
    return daily.groupby(daily.index - pd.to_timedelta(daily.index.weekday, unit="D")).agg(MERGED)


def finished(bars: pd.DataFrame, timeframe: str, now: datetime) -> pd.DataFrame:
    """Drop the candle that is still forming."""
    close = pd.Timedelta(minutes=CLOSE)
    if timeframe == "1wk":
        end = bars.index + pd.Timedelta(days=4) + close
    elif timeframe == "1d":
        end = bars.index + close
    else:
        end = np.minimum(bars.index + pd.Timedelta(minutes=MINUTES[timeframe]), bars.index.normalize() + close)
    return bars[end <= pd.Timestamp(now)]


def build(source: pd.DataFrame, daily: pd.DataFrame, timeframe: str, now: datetime, min_turnover_cr: float = 0, include_live: bool = False) -> pd.DataFrame:
    """Candles for one timeframe, with prev_close, day_high, session and eligible for rules.py."""
    if timeframe == "1wk":
        d = weekly(source)
    elif timeframe == "1d":
        d = source.copy()
    else:
        d = fill_open_volume(source, daily["volume"], timeframe not in ("1m", "5m"), pd.Timestamp(now).normalize())
        if MINUTES[timeframe] != SOURCE_MINUTES[SOURCE[timeframe]]:
            d = aggregate(d, MINUTES[timeframe])
    if not include_live:
        d = finished(d, timeframe, now).copy()

    day = d.index.normalize()
    if timeframe == "1wk":
        d["prev_close"], d["day_high"] = np.nan, d["high"]  # a week has no circuit limit
    elif timeframe == "1d":
        d["prev_close"], d["day_high"] = d["close"].shift(1), d["high"]
    else:
        d["prev_close"] = daily["close"].shift(1).reindex(day).to_numpy()
        d["day_high"] = d["high"].groupby(day).cummax()
    d["session"] = pd.factorize(day)[0]
    if min_turnover_cr > 0:  # average of the 20 days before
        turnover = (daily["close"] * daily["volume"]).rolling(20, min_periods=5).mean().shift(1) / 1e7
        d["eligible"] = turnover.reindex(turnover.index.union(day.unique())).ffill().reindex(day).to_numpy() >= min_turnover_cr
    else:
        d["eligible"] = True
    return d


def load_all(stocks: list[dict], intervals: list[str], store: Store, workers: int, progress=None) -> dict[str, str]:
    """Bring every saved series up to date. Returns {symbol: problem} for the ones that failed.

    Candles stay on disk and are read back one stock at a time, to keep memory small."""
    failed = {}

    def one(symbol: str):
        for interval in intervals:
            store.get(symbol, interval)

    with ThreadPoolExecutor(workers) as pool:
        jobs = {pool.submit(one, s["symbol"]): s["symbol"] for s in stocks}
        for k, job in enumerate(as_completed(jobs), 1):
            try:
                job.result()
            except NoData:
                failed[jobs[job]] = "no candles on Yahoo"
            except Exception as e:  # one bad ticker must not stop the scan; it is reported
                failed[jobs[job]] = str(e) or type(e).__name__
            if progress:
                progress(k, len(jobs))
    return dict(sorted(failed.items()))
