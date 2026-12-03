"""Outcomes, win rates and candle building on made-up bars."""
import numpy as np
import pandas as pd
import pytest

import backtest as bt
import data
import rules
from test_rules import CFG, CONFIG, put, series

FLAT = (100, 101, 99, 100)


def path(*bars) -> pd.DataFrame:
    """Bars (open, high, low, close) after a signal that closes at 100 with its low at 98, so 1R = 2."""
    rows = [(99, 100.5, 98, 100), *bars]
    d = pd.DataFrame(rows, columns=["open", "high", "low", "close"], index=pd.bdate_range("2026-01-01", periods=len(rows)), dtype=float)
    return d.assign(handle_low=95.0, session=np.arange(len(d)))


def run(d: pd.DataFrame) -> dict:
    end, over = bt.windows(d, CFG)
    return bt.outcome({k: d[k].to_numpy() for k in d}, d.index, 0, end[0], over[0], CFG)


def test_worked_failed_and_both_in_one_candle():
    assert run(path(FLAT, (101, 110, 100, 109)))["result"] == "WORKED"
    assert run(path(FLAT, (99, 100, 97.9, 98), (100, 112, 99, 111)))["result"] == "FAILED"
    assert run(path((100, 111, 97, 105)))["result"] == "FAILED"  # order unknown
    assert run(path((99, 101, 98, 100)))["result"] == "OPEN"  # low touched, not broken


def test_extremes_and_the_15_day_window():
    s = run(path(FLAT, (101, 106, 100, 105), (100, 101, 98.5, 99), *[FLAT] * 12, (100, 130, 50, 90)))  # the last bar is day 16
    assert (s["max_high"], s["min_low"], s["bars_after"]) == (106, 98.5, 15)
    assert s["max_high_at"] == pd.bdate_range("2026-01-01", periods=3)[-1]
    assert s["max_gain_pct"] == pytest.approx(6) and s["result"] == "NEITHER" and s["window_over"]
    assert run(path(*[FLAT] * 14))["result"] == "OPEN"


def test_r_targets_after_costs():
    s = run(path((100, 104.5, 99, 104), (100, 101, 97, 98)))["trigger low"]  # 2R, then the stop
    cost = 0.25 / 2
    assert [t["hit"] for t in s["targets"]] == [True, True, False, False]
    assert [t["r"] for t in s["targets"]] == pytest.approx([1 - cost, 2 - cost, -1 - cost, -1 - cost])


def test_gap_below_the_stop_fills_at_the_open():
    assert run(path((96, 97, 95.5, 96)))["trigger low"]["targets"][0]["r"] == pytest.approx(-2 - 0.125)


def test_time_exit_and_open_trades():
    done = run(path(*[FLAT] * 14, (100, 101, 99, 101)))["trigger low"]["targets"][0]
    assert done == {"hit": False, "r": pytest.approx(0.5 - 0.125)}
    assert run(path(FLAT))["trigger low"]["targets"][0]["r"] is None


def test_a_stop_that_is_too_close_is_left_out():
    s = run(put(path(FLAT), 0, "low", 99.9))
    assert s["trigger low"] is None and s["handle low"] is not None


def test_same_day_window_ends_at_the_square_off():
    cfg = rules.settings(CONFIG, "5m")
    index = [t for day in ("2026-12-01", "2026-12-02") for t in pd.date_range(f"{day} 09:15", f"{day} 15:25", freq="5min")]
    d = pd.DataFrame({"session": np.repeat([0, 1], 75)}, index=pd.DatetimeIndex(index))
    end, over = bt.windows(d, cfg)
    assert d.index[end[0]] == pd.Timestamp("2026-12-01 15:10") and over.all()
    end, over = bt.windows(d.iloc[:100], cfg)
    assert over[:75].all() and not over[75:].any()


def test_win_rates_count_only_finished_windows():
    after = [{"open": 125, "high": 126, "low": 124, "close": 125, "volume": 500}] * 15
    d = rules.evaluate(series(after=after), CFG)
    cheats = lambda bars: next(w for w in bt.win_rates(bt.signals("X", bars, CFG), CFG) if w["group"] == "CHEAT")["signals"]
    assert [s["type"] for s in bt.signals("X", d, CFG)] == ["CHEAT"]
    assert (cheats(d), cheats(d.iloc[:-1])) == (1, 0)
    assert bt.per_stock(bt.signals("X", d.iloc[:-1], CFG), CFG)[0]["signals"] == 1


def test_period_filter():
    d = rules.evaluate(series(), CFG)
    assert bt.signals("X", d, CFG, start=d.index[-1]) and not bt.signals("X", d, CFG, stop=d.index[-2])


# ---- candles

def five_min(day: str, volumes: list) -> pd.DataFrame:
    index = pd.date_range(f"{day} 09:15", periods=len(volumes), freq="5min")
    p = np.arange(len(volumes), dtype=float) + 100
    return pd.DataFrame({"open": p, "high": p + 1, "low": p - 1, "close": p + 0.5, "volume": np.array(volumes, float)}, index=index)


def test_missing_open_volume_is_rebuilt_from_the_day_or_marked_unknown():
    bars, daily = five_min("2026-12-01", [0, 30, 20, 10]), pd.Series([100.0], index=[pd.Timestamp("2026-12-01")])
    fill = lambda estimate, today: data.fill_open_volume(bars, daily, estimate, pd.Timestamp(today))
    assert fill(True, "2026-12-02")["volume"].iloc[0] == 40
    assert np.isnan(fill(False, "2026-12-02")["volume"].iloc[0])
    assert np.isnan(fill(True, "2026-12-01")["volume"].iloc[0])  # the day is not over
    assert np.isnan(data.aggregate(fill(False, "2026-12-02"), 10)["volume"].iloc[0])


def test_aggregate_starts_at_the_open():
    d = data.aggregate(five_min("2026-12-01", [1, 2, 3, 4]), 15)
    assert list(d.index.strftime("%H:%M")) == ["09:15", "09:30"]
    assert list(d.iloc[0]) == [100, 103, 99, 102.5, 6]


def test_unfinished_candles_are_dropped():
    assert len(data.finished(five_min("2026-12-01", [1, 1, 1]), "5m", pd.Timestamp("2026-12-01 09:29"))) == 2
    week = pd.DataFrame({"close": [1.0]}, index=[pd.Timestamp("2026-11-30")])
    assert len(data.finished(week, "1wk", pd.Timestamp("2026-12-04 15:29"))) == 0
    assert len(data.finished(week, "1wk", pd.Timestamp("2026-12-04 15:30"))) == 1


def test_merge_keeps_old_open_volume_and_refuses_restated_prices():
    old, new = five_min("2026-12-01", [5, 1, 1, 1]), five_min("2026-12-01", [0, 1, 1, 1, 1])
    assert data.merge(old, new)["volume"].iloc[0] == 5 and len(data.merge(old, new)) == 5
    assert data.merge(old, new.assign(close=new["close"] / 2)) is None


def test_no_same_day_signals_after_the_last_entry_time():
    cfg = rules.settings(CONFIG, "5m")
    cfg["rules"] = CFG["rules"]  # the daily percentages suit the made-up series
    d = series()
    at = lambda last_bar: rules.evaluate(d.set_index(pd.date_range(end=last_bar, periods=len(d), freq="5min")), cfg).iloc[-1]
    assert at("2026-12-01 13:55")["cheat"] and not at("2026-12-01 14:00")["cheat_price"]


def test_intraday_candles_know_yesterdays_close_todays_high_and_turnover():
    days = pd.bdate_range(end="2026-12-02", periods=10)
    daily = pd.DataFrame({"close": np.arange(10.0) + 100, "volume": 2e6}, index=days)  # about Rs 20 crore a day
    bars = pd.concat([five_min("2026-12-01", [9, 1, 1]), five_min("2026-12-02", [9, 1, 1])])
    build = lambda limit: data.build(bars, daily, "5m", pd.Timestamp("2026-12-02 16:00"), limit)
    d = build(10)
    assert list(d["prev_close"]) == [107] * 3 + [108] * 3 and list(d["session"]) == [0] * 3 + [1] * 3
    assert list(d["day_high"]) == [101, 102, 103] * 2
    assert d["eligible"].all() and not build(30)["eligible"].any()
