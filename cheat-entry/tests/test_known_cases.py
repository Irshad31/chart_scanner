"""Real daily candles (Yahoo, saved 3 Dec 2026) against the hand-checked cases in the request."""
from pathlib import Path

import pandas as pd
import pytest

import backtest
import data
import rules
from test_rules import CFG, CONFIG

NOW = pd.Timestamp("2026-12-03 16:00")


def evaluated(symbol, cfg=CFG):
    bars = pd.read_csv(Path(__file__).parent / "fixtures" / f"{symbol}.csv", index_col="date", parse_dates=True)
    return rules.evaluate(data.build(bars, bars, "1d", NOW), cfg)


def found(symbol, start, cfg=CFG):
    return {(str(s["at"].date()), s["type"]): s for s in backtest.signals(symbol, evaluated(symbol, cfg), cfg, start=start)}


def test_apollo_cheat_and_its_repeat_both_failed():
    s = found("APOLLO", "2026-09-01")
    first = s["2026-09-07", "CHEAT"]
    assert (first["close"], first["handle_top"], first["pivot"]) == (403.95, 392.95, 466.5)
    assert first["volume_x"] == pytest.approx(2.7, abs=0.02)
    second = s["2026-09-08", "CHEAT (repeat)"]  # second day of the run: listed, not counted
    assert second["close"] == 417.9
    for x in (first, second):
        assert (x["result"], x["min_low"], str(x["min_low_at"].date())) == ("FAILED", 361.4, "2026-09-16")


def test_apollo_near_miss_on_volume():
    x = found("APOLLO", "2026-12-01")["2026-12-03", "NEAR-MISS"]
    assert (x["close"], x["handle_top"], x["pivot"]) == (454.8, 448, 478)
    assert x["volume_x"] == pytest.approx(1.17, abs=0.02)
    assert x["failed_rules"].startswith("Volume 1.16x, needs 1.2x") and ";" not in x["failed_rules"]


def test_apollo_breakouts():
    assert [d for d, kind in found("APOLLO", "2026-09-01") if kind == "BREAKOUT"] == ["2026-10-16", "2026-11-11", "2026-11-13"]


def test_kpl_price_trigger_on_weak_volume():
    x = found("KPL", "2026-12-01")["2026-12-03", "NEAR-MISS"]
    assert (x["close"], x["handle_top"], x["pivot"]) == (4256.2, 4249.7, 4299)
    assert x["failed_rules"].startswith("Volume 0.52x") and ";" not in x["failed_rules"]


def test_sigmaadv_circuit_close_fails_only_the_20_percent_depth_rule():
    """The request expects CHEAT on 1 Dec, but its handle low (886.8) is 23.9% below the 1165 pivot."""
    x = found("SIGMAADV", "2026-12-01")["2026-12-01", "NEAR-MISS"]
    assert (x["close"], x["pivot"], x["at_circuit"]) == (1023.6, 1165, True)
    assert x["failed_rules"] == "Depth 23.88%, max 20% (off by 3.88)"
    # With a 25% depth limit the run starts a day earlier, on the 30 Nov circuit close.
    deeper = {**CFG, "rules": {**CFG["rules"], "max_depth_pct": 25}}
    s = found("SIGMAADV", "2026-11-27", deeper)
    assert ("2026-11-30", "CHEAT") in s and ("2026-12-01", "CHEAT (repeat)") in s
