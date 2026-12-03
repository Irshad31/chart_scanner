"""The rules on small made-up price series."""
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

import rules

CONFIG = rules.load_config(Path(__file__).parent.parent / "config.yaml")
CFG = rules.settings(CONFIG, "1d")


def series(last: dict | None = None, after=(), handle_volume=600) -> pd.DataFrame:
    """A steady rise to a 130 pivot, a dip, a recovery and a quiet 7-day handle (119 to 123), then `last`."""
    rows = []

    def add(close, volume=1000):
        rows.append({"open": close, "high": close + 1, "low": close - 1, "close": close, "volume": volume})

    for c in [*np.linspace(90, 129, 50), *np.linspace(126, 116, 8), *np.linspace(117, 120, 5)]:
        add(c)
    for c in (121, 122, 121, 120, 121, 120.5, 121.5):
        add(c, handle_volume)
    rows.append({"open": 121.5, "high": 125, "low": 121, "close": 124.5, "volume": 1500, **(last or {})})
    rows += after
    return pd.DataFrame(rows, index=pd.bdate_range("2026-01-01", periods=len(rows)), dtype=float)


def put(d: pd.DataFrame, row: int, column: str, value: float) -> pd.DataFrame:
    d.iloc[row, d.columns.get_loc(column)] = value
    return d


def last(**change) -> pd.Series:
    return rules.evaluate(series(change), CFG).iloc[-1]


def test_clean_cheat_signal_and_its_levels():
    d = rules.evaluate(series(), CFG)
    row = d.iloc[-1]
    assert (row["pivot"], row["handle_top"], row["handle_low"]) == (130, 123, 119)
    assert row["failed"] == 0 and row["cheat"] and not row["breakout"] and not row["near_miss"]
    assert d["cheat"].sum() == 1


def test_price_trigger_needs_a_close_above_the_handle_and_below_the_pivot():
    assert not last(close=123.0)["cheat_price"]
    assert last(close=123.1)["cheat_price"]
    assert not last(high=131, close=130)["cheat_price"]


def test_weak_volume_is_a_near_miss_with_the_shortfall():
    row = last(volume=900)
    assert row["near_miss"] and not row["cheat"]
    assert rules.failures(row, CFG) == [f"Volume {row['volume_x']:.2f}x, needs 1.2x (short by {1.2 - row['volume_x']:.2f}x)"]


def test_volume_average_leaves_out_the_bar_itself():
    d = series()
    assert rules.evaluate(d, CFG)["volume_x"].iloc[-1] == pytest.approx(1500 / d["volume"].iloc[-21:-1].mean())


def test_upper_circuit_replaces_volume():
    up = 121.5 * 1.049 + 0.01
    assert last(high=up, close=up, low=122, volume=100)["cheat"]
    assert not last(high=up + 0.1, close=up, low=122, volume=100)["circuit"]  # not at the high
    assert not last(high=127, close=127, low=122, volume=100)["circuit"]  # +4.5%


def test_locked_circuit_with_no_range_counts_as_a_strong_close():
    up = 121.5 * 1.05
    assert last(open=up, high=up, low=up, close=up, volume=10)["cheat"]


def test_close_must_be_in_the_top_40_percent():
    assert last(low=121, high=126, close=124.0)["ok_close"]  # exactly 60% up
    row = last(low=121, high=126, close=123.9)
    assert not row["ok_close"] and row["near_miss"]


def test_wide_handle_fails():
    row = rules.evaluate(put(series(), -5, "low", 111), CFG).iloc[-1]
    assert not row["ok_handle_range"] and row["handle_range_pct"] == pytest.approx((123 / 111 - 1) * 100)


def test_handle_top_must_be_one_percent_below_the_pivot():
    assert not rules.evaluate(put(series(), -5, "high", 129), CFG).iloc[-1]["ok_handle_gap"]  # 0.77% below
    assert rules.evaluate(put(series(), -5, "high", 128.7), CFG).iloc[-1]["ok_handle_gap"]  # exactly 1%


def test_handle_low_no_more_than_20_percent_below_the_pivot():
    row = rules.evaluate(put(series(), 20, "high", 149), CFG).iloc[-1]  # 119 is 20.1% below 149
    assert row["pivot"] == 149 and not row["ok_depth"] and row["near_miss"]


def test_pivot_uses_60_bars_and_fewer_for_a_young_stock():
    d = series()  # 71 bars
    assert rules.evaluate(put(d.copy(), 9, "high", 200), CFG)["pivot"].iloc[-1] == 130  # 61 bars back
    assert rules.evaluate(put(d.copy(), 10, "high", 200), CFG)["pivot"].iloc[-1] == 200  # 60 bars back
    assert rules.evaluate(d.iloc[-45:], CFG)["pivot"].iloc[-1] == 130
    assert not rules.evaluate(d.iloc[-30:], CFG)["cheat_price"].any()  # 29 earlier bars, 30 needed


def test_volume_dry_up_can_be_switched_off():
    d = put(series(handle_volume=1300), -1, "volume", 3000)
    assert not rules.evaluate(d, CFG).iloc[-1]["ok_dry_up"]
    assert rules.evaluate(d, {**CFG, "rules": {**CFG["rules"], "dry_up": False}}).iloc[-1]["cheat"]


def test_downtrend_fails_the_trend_rule():
    d = series()
    d.iloc[:50, :4] = np.linspace(200, 131, 50)[:, None]
    row = rules.evaluate(d, CFG).iloc[-1]
    assert not row["ok_trend"] and rules.failures(row, CFG)[0].startswith("Trend: ")


def test_only_the_first_bar_of_a_run_is_flagged():
    again = {"open": 124.5, "high": 127, "low": 124, "close": 126.5, "volume": 2000}
    d = rules.evaluate(series(after=[again]), CFG)
    assert list(d["cheat_raw"].iloc[-2:]) == [True, True]
    assert list(d["cheat"].iloc[-2:]) == [True, False] and d["cheat_repeat"].iloc[-1]


def test_breakout():
    assert last(high=132, close=131.5, volume=1500)["breakout"]
    assert not last(high=132, close=131.5, volume=1200)["breakout"]
    assert not last(high=142, close=131, low=121, volume=2000)["breakout"]  # weak close


def test_three_failed_rules_is_not_a_near_miss():
    weak = {"low": 121, "high": 126, "close": 123.5, "volume": 500}
    row = last(**weak)
    assert row["failed"] == 2 and row["near_miss"]
    row = rules.evaluate(put(series(weak), -5, "low", 111), CFG).iloc[-1]
    assert row["failed"] == 3 and not row["near_miss"]


def test_unknown_volume_never_triggers():
    row = last(volume=np.nan)
    assert row["near_miss"] and rules.failures(row, CFG) == ["Volume not available"]


def test_no_look_ahead():
    """Every column of every bar must be the same when later bars do not exist yet."""
    rng = np.random.default_rng(3)
    close = 100 * np.exp(np.cumsum(rng.normal(0.002, 0.02, 220)))
    d = pd.DataFrame({"open": close, "high": close * (1 + rng.random(220) * 0.02), "low": close * (1 - rng.random(220) * 0.02), "close": close,
                      "volume": rng.integers(100, 3000, 220)}, index=pd.bdate_range("2026-01-01", periods=220)).astype(float)
    full = rules.evaluate(d, CFG)
    assert full["cheat_price"].any() and full["breakout"].any()
    for n in range(40, 220):
        pd.testing.assert_series_equal(rules.evaluate(d.iloc[:n], CFG).iloc[-1], full.iloc[n - 1])


def test_status_groups():
    status = lambda d: rules.status_today(rules.evaluate(d, CFG), CFG)
    day = lambda c, spread=0.5: {"open": c, "high": c + spread, "low": c - spread, "close": c, "volume": 700}
    s = status(series())
    assert (s["status"], s["signal"], s["trigger"], s["trigger_low"]) == (rules.TRIGGERED, "CHEAT", 123, 121)
    assert s["risk_trigger_low_pct"] == pytest.approx((1 - 121 / 124.5) * 100)
    assert status(series(after=[day(125)]))["status"] == rules.RECENT
    assert "already broken" in status(series(after=[day(124, spread=4)]))["note"]
    quiet = status(series({"high": 122, "low": 121, "close": 121.5, "volume": 500}))
    # Tomorrow's handle includes today, and risk is measured from the trigger.
    assert (quiet["status"], quiet["trigger"], quiet["trigger_low"]) == (rules.SETTING_UP, 123, None)
    assert quiet["risk_handle_low_pct"] == pytest.approx((1 - 119 / 123) * 100)
    assert status(series({"high": 132, "low": 121, "close": 131, "volume": 900}))["status"] == rules.EXTENDED
    assert status(series({"high": 122, "low": 110, "close": 111, "volume": 900}))["status"] == rules.NO_SETUP


def test_percentages_scale_by_timeframe_but_overrides_do_not():
    assert rules.settings(CONFIG, "5m")["rules"]["handle_max_range_pct"] == pytest.approx(1.2)
    assert rules.settings(CONFIG, "5m")["rules"]["circuit_pct"] == 4.9
    five = {**CONFIG["timeframes"]["5m"], "rules": {"handle_max_range_pct": 3}}
    assert rules.settings({**CONFIG, "timeframes": {"5m": five}}, "5m")["rules"]["handle_max_range_pct"] == 3
