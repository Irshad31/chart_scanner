"""The cheat-entry rules: what each finished bar would have shown at the time.

Nothing here looks ahead. Every level and average used to judge bar i comes from bars
before i; only bar i's own open, high, low, close, volume and EMAs are added.
"""
from __future__ import annotations

import copy
from pathlib import Path

import numpy as np
import pandas as pd
import yaml

import data

SCALED = {
    "rules": ["handle_max_range_pct", "handle_min_gap_pct", "max_depth_pct"],
    "outcome": ["worked_gain_pct"],
    "status": ["recent_within_pivot_pct", "setting_up_within_pct", "extended_above_ema_pct"],
}
# The rules a CHEAT bar can fail once its price trigger is met.
CHECKS = ["trend", "handle_range", "handle_gap", "depth", "dry_up", "volume", "close"]

TRIGGERED, RECENT, SETTING_UP, EXTENDED, NO_SETUP = (
    "Triggered today", "Triggered in last 5 days", "Setting up", "Extended", "No setup")
STATUSES = [TRIGGERED, RECENT, SETTING_UP, EXTENDED, NO_SETUP]
TINY = 1e-9  # so a value exactly on a limit passes


def load_config(path: str | Path) -> dict:
    return yaml.safe_load(Path(path).read_text(encoding="utf-8"))


def settings(config: dict, timeframe: str) -> dict:
    """The config for one timeframe: its percentages scaled, then its own overrides applied."""
    tf = config["timeframes"][timeframe]
    out = {k: copy.deepcopy(config[k]) for k in ("rules", "outcome", "status", "same_day")}
    for section, keys in SCALED.items():
        for key in keys:
            out[section][key] = round(out[section][key] * tf["scale"], 6)
        out[section].update(tf.get(section, {}))
    return {**out, **{k: v for k, v in tf.items() if k not in SCALED}, "timeframe": timeframe}


def minute_of(hhmm: str) -> int:
    return int(hhmm[:2]) * 60 + int(hhmm[3:])


def bar_ends(index: pd.DatetimeIndex, timeframe: str) -> np.ndarray:
    """Minute of the day each intraday candle closes."""
    return (index.hour * 60 + index.minute).to_numpy() + data.MINUTES[timeframe]


def evaluate(bars: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    """Add levels, rule results and signals to every bar.

    `bars` needs open, high, low, close, volume. Optional columns (data.py adds them):
    prev_close and day_high for the circuit test, session, and eligible.
    """
    r, d = cfg["rules"], bars.copy()
    h, l, c = d["high"], d["low"], d["close"]
    for name, default in (("prev_close", c.shift(1)), ("day_high", h), ("session", np.arange(len(d))), ("eligible", True)):
        if name not in d:
            d[name] = default

    d["ema_fast"] = c.ewm(span=r["ema_fast"], adjust=False).mean()
    d["ema_slow"] = c.ewm(span=r["ema_slow"], adjust=False).mean()
    d["ema_slow_before"] = d["ema_slow"].shift(r["slow_rising_bars"])

    n = r["handle_bars"]
    high_before, low_before, volume_before = h.shift(1), l.shift(1), d["volume"].shift(1)
    average = lambda bars_back: volume_before.rolling(bars_back, min_periods=1).mean()
    d["pivot"] = high_before.rolling(r["pivot_bars"], min_periods=1).max()
    d["handle_top"] = high_before.rolling(n).max()
    d["handle_low"] = low_before.rolling(n).min()
    d["handle_range_pct"] = (d["handle_top"] / d["handle_low"] - 1) * 100
    d["handle_gap_pct"] = (1 - d["handle_top"] / d["pivot"]) * 100
    d["depth_pct"] = (1 - d["handle_low"] / d["pivot"]) * 100
    with np.errstate(divide="ignore", invalid="ignore"):
        d["dry_up_x"] = average(n) / average(r["dry_up_avg_bars"])
        d["volume_x"] = (d["volume"] / average(r["volume_avg_bars"])).replace(np.inf, np.nan)
        # A bar with no range (locked at the circuit) closed at its high.
        span = (h - l).to_numpy()
        d["close_pos_pct"] = np.where(span > 0, (c - l).to_numpy() / span * 100, 100.0)
    d["circuit"] = (c >= d["prev_close"] * (1 + r["circuit_pct"] / 100) - TINY) & (c >= d["day_high"] - 0.005)

    d["ok_trend"] = (c > d["ema_fast"]) & (d["ema_fast"] > d["ema_slow"]) & (d["ema_slow"] > d["ema_slow_before"])
    d["ok_handle_range"] = d["handle_range_pct"] <= r["handle_max_range_pct"] + TINY
    d["ok_handle_gap"] = d["handle_gap_pct"] >= r["handle_min_gap_pct"] - TINY
    d["ok_depth"] = d["depth_pct"] <= r["max_depth_pct"] + TINY
    d["ok_dry_up"] = (d["dry_up_x"] < 1) if r["dry_up"] else True
    d["ok_volume"] = (d["volume_x"] >= r["cheat_volume_x"] - TINY) | d["circuit"]
    d["ok_close"] = d["close_pos_pct"] >= 100 - r["cheat_close_top_pct"] - TINY

    d["usable"] = d["eligible"].astype(bool) & (np.arange(len(d)) >= r["min_bars"])
    if cfg["hold"] == "same_day":
        d["usable"] &= bar_ends(d.index, cfg["timeframe"]) <= minute_of(cfg["same_day"]["last_entry"])
    d["cheat_price"] = d["usable"] & (c > d["handle_top"]) & (c < d["pivot"])
    d["failed"] = (~d[[f"ok_{k}" for k in CHECKS]].astype(bool)).sum(axis=1)
    d["cheat_raw"] = d["cheat_price"] & (d["failed"] == 0)
    d["cheat"] = d["cheat_raw"] & ~d["cheat_raw"].shift(1, fill_value=False) if r["first_of_run_only"] else d["cheat_raw"]
    d["cheat_repeat"] = d["cheat_raw"] & ~d["cheat"]
    d["near_miss"] = d["cheat_price"] & d["failed"].between(1, r["near_miss_max_failed"])
    d["breakout"] = (d["usable"] & (c > d["pivot"]) & (c > d["ema_fast"])
                     & ((d["volume_x"] >= r["breakout_volume_x"] - TINY) | d["circuit"])
                     & (d["close_pos_pct"] >= 100 - r["breakout_close_top_pct"] - TINY))
    return d


def pivot_position(highs: np.ndarray, end: int, pivot_bars: int) -> int:
    """Where the highest high of the `pivot_bars` bars before `end` is (the latest one if tied)."""
    window = highs[max(0, end - pivot_bars):end]
    return end - 1 - int(np.argmax(window[::-1]))


def failures(row: pd.Series, cfg: dict) -> list[str]:
    """Which rules a near-miss failed, and by how much."""
    r, out = cfg["rules"], []
    fast, slow = f"EMA{r['ema_fast']}", f"EMA{r['ema_slow']}"
    if not row["ok_trend"]:
        below = lambda a, b: f"{(1 - row[a] / row[b]) * 100:.2f}%"
        bits = []
        if not row["close"] > row["ema_fast"]:
            bits.append(f"close {below('close', 'ema_fast')} below {fast}")
        if not row["ema_fast"] > row["ema_slow"]:
            bits.append(f"{fast} {below('ema_fast', 'ema_slow')} below {slow}")
        if not row["ema_slow"] > row["ema_slow_before"]:
            bits.append(f"{slow} {below('ema_slow', 'ema_slow_before')} lower than {r['slow_rising_bars']} bars ago")
        out.append("Trend: " + ", ".join(bits))
    for check, name, column, limit, word in (
        ("handle_range", "Handle range", "handle_range_pct", "handle_max_range_pct", "max"),
        ("handle_gap", "Handle top below pivot", "handle_gap_pct", "handle_min_gap_pct", "min"),
        ("depth", "Depth", "depth_pct", "max_depth_pct", "max"),
    ):
        if not row[f"ok_{check}"]:
            out.append(f"{name} {row[column]:.2f}%, {word} {r[limit]:g}% (off by {abs(row[column] - r[limit]):.2f})")
    if not row["ok_dry_up"]:
        out.append("Handle volume not available" if pd.isna(row["dry_up_x"]) else f"Handle volume {row['dry_up_x']:.2f}x average, must be under 1x (off by {row['dry_up_x'] - 1:.2f}x)")
    if not row["ok_volume"]:
        out.append("Volume not available" if pd.isna(row["volume_x"]) else f"Volume {row['volume_x']:.2f}x, needs {r['cheat_volume_x']:g}x (short by {r['cheat_volume_x'] - row['volume_x']:.2f}x)")
    if not row["ok_close"]:
        need = 100 - r["cheat_close_top_pct"]
        out.append(f"Close {row['close_pos_pct']:.0f}% up the bar's range, needs {need:g}% (short by {need - row['close_pos_pct']:.0f})")
    return out


def status_today(d: pd.DataFrame, cfg: dict) -> dict | None:
    """The stock's group after its last bar, with the levels that matter for it.

    Triggered stocks show the levels of the signal bar, with risk measured from the last
    close. All others show the levels the NEXT bar will be judged by (they include the
    last bar), with risk measured from the trigger price.
    """
    r, s = cfg["rules"], cfg["status"]
    i = len(d) - 1
    if i < r["min_bars"]:
        return None
    last = d.iloc[i]
    highs, lows, sessions = d["high"].to_numpy(), d["low"].to_numpy(), d["session"].to_numpy()
    close, n = float(last["close"]), r["handle_bars"]

    # The latest signal of the last session, or of the `recent_days` before it.
    hits = np.flatnonzero((d["cheat"] | d["breakout"]).to_numpy() & (sessions >= sessions[i] - s["recent_days"]))
    j = int(hits[-1]) if len(hits) else None

    top, low = float(highs[i + 1 - n:].max()), float(lows[i + 1 - n:].min())
    pivot_at = pivot_position(highs, i + 1, r["pivot_bars"])
    pivot = float(highs[pivot_at])
    dry = d["volume"].iloc[-n:].mean() < d["volume"].iloc[-r["dry_up_avg_bars"]:].mean()
    valid = bool(last["ok_trend"] and last["eligible"] and (dry or not r["dry_up"])
                 and (top / low - 1) * 100 <= r["handle_max_range_pct"] + TINY
                 and (1 - top / pivot) * 100 >= r["handle_min_gap_pct"] - TINY
                 and (1 - low / pivot) * 100 <= r["max_depth_pct"] + TINY)

    group = NO_SETUP
    if j is not None and sessions[j] == sessions[i]:
        group = TRIGGERED
    elif j is not None and abs(close / float(d["pivot"].iloc[j]) - 1) * 100 <= s["recent_within_pivot_pct"]:
        group = RECENT
    elif valid and (1 - close / top) * 100 <= s["setting_up_within_pct"]:
        group = SETTING_UP
    elif close > last["pivot"] or (close / last["ema_fast"] - 1) * 100 > s["extended_above_ema_pct"]:
        group = EXTENDED

    notes, signal, signal_at, trigger_low = [], None, None, None
    trigger = entry = top
    handle_end = i
    if group in (TRIGGERED, RECENT):
        sig = d.iloc[j]
        signal, signal_at = ("CHEAT" if sig["cheat"] else "BREAKOUT"), d.index[j]
        top, low, pivot = float(sig["handle_top"]), float(sig["handle_low"]), float(sig["pivot"])
        pivot_at, handle_end = pivot_position(highs, j, r["pivot_bars"]), j - 1
        trigger, entry, trigger_low = (top if signal == "CHEAT" else pivot), close, float(sig["low"])
        if j < i and lows[j + 1:].min() < trigger_low:
            notes.append("trigger low already broken")
        if sig["circuit"]:
            notes.append("closed at the upper circuit, may not have been buyable")
    if last["near_miss"]:
        notes.append("near-miss: " + "; ".join(failures(last, cfg)))
    if not last["eligible"]:
        notes.append("turnover too low")
    risk = lambda stop: None if stop is None else (1 - stop / entry) * 100
    return {
        "status": group, "signal": signal, "signal_at": signal_at, "bar_at": d.index[i], "close": close,
        "ema21": float(last["ema_fast"]), "ema50": float(last["ema_slow"]),
        "handle_low": low, "handle_top": top, "handle_from": d.index[handle_end - n + 1], "handle_to": d.index[handle_end], "trigger": trigger, "to_trigger_pct": (trigger / close - 1) * 100,
        "pivot": pivot, "pivot_at": d.index[pivot_at], "volume_x": float(last["volume_x"]),
        "trigger_low": trigger_low, "risk_trigger_low_pct": risk(trigger_low), "risk_handle_low_pct": risk(low),
        "note": "; ".join(notes),
    }
