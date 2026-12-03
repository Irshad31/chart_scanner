"""What happened after each signal.

Entry is the close of the signal candle. Only candles after it are used here, and nothing
from here feeds back into rules.py.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

import rules

FAILED, WORKED, NEITHER, OPEN = "FAILED", "WORKED", "NEITHER", "OPEN"
STOPS = {"trigger low": "low", "handle low": "handle_low"}
BASELINE = "Any strong close"  # random bars of the same stocks, to compare the rules with


def windows(d: pd.DataFrame, cfg: dict) -> tuple[np.ndarray, np.ndarray]:
    """For each bar: the last bar of its holding window, and whether that window is over."""
    session, at = d["session"].to_numpy(), pd.Series(np.arange(len(d)))
    last_of = at.groupby(session).last().to_numpy()
    if cfg["hold"] == "same_day":
        out_by, ends = rules.minute_of(cfg["same_day"]["square_off"]), rules.bar_ends(d.index, cfg["timeframe"])
        last_in = at.where(ends <= out_by, -1).groupby(session).max().to_numpy().astype(int)
        # Over once a later session exists, or this one has reached the square-off candle.
        over = (np.arange(len(last_of)) < len(last_of) - 1) | (ends[last_of] >= out_by)
        return last_in[session], over[session]
    target = session + cfg["hold_days"]
    return last_of[np.minimum(target, len(last_of) - 1)], target < len(last_of)


def _first(mask: np.ndarray) -> int | None:
    k = int(np.argmax(mask)) if len(mask) else 0
    return k if len(mask) and mask[k] else None


def outcome(d: dict[str, np.ndarray], index: pd.DatetimeIndex, i: int, end: int, over: bool, cfg: dict) -> dict:
    """The path after bar i, up to and including bar `end`. `d` holds the columns as arrays."""
    entry, low, seg = d["close"][i], d["low"][i], slice(i + 1, end + 1)
    o, h, l, c = (d[k][seg] for k in ("open", "high", "low", "close"))
    out = {"result": NEITHER if over else OPEN, "window_over": bool(over), "bars_after": len(h),
           "max_high": None, "max_high_at": None, "min_low": None, "min_low_at": None, "max_gain_pct": None}
    if len(h):
        hi, lo = int(np.argmax(h)), int(np.argmin(l))
        out.update(max_high=float(h[hi]), max_high_at=index[i + 1 + hi], min_low=float(l[lo]), min_low_at=index[i + 1 + lo],
                   max_gain_pct=(h[hi] / entry - 1) * 100)
        broke = _first(l < low)
        gained = _first(h >= entry * (1 + cfg["outcome"]["worked_gain_pct"] / 100) - rules.TINY)
        # Both in one candle: the order is unknown, so it counts as failed.
        if broke is not None and (gained is None or broke <= gained):
            out["result"] = FAILED
        elif gained is not None:
            out["result"] = WORKED
    for name, column in STOPS.items():
        out[name] = r_results(o, h, l, c, entry, d[column][i], over, cfg)
    return out


def r_results(o, h, l, c, entry: float, stop: float, over: bool, cfg: dict) -> dict | None:
    """For each R target: was it reached before the stop, and the R made after costs.

    None when the stop is too close to trade. `r` stays None while a trade is open.
    """
    risk = entry - stop
    risk_pct = risk / entry * 100
    if not risk_pct >= cfg["outcome"]["min_risk_pct"]:
        return None
    cost, stopped, rows = cfg["cost_pct"] / risk_pct, _first(l <= stop), []
    for target in cfg["outcome"]["r_targets"]:
        hit = _first(h >= entry + target * risk - rules.TINY)
        if stopped is not None and (hit is None or stopped <= hit):
            rows.append({"hit": False, "r": (min(o[stopped], stop) - entry) / risk - cost})  # a gap past the stop fills at the open
        elif hit is not None:
            rows.append({"hit": True, "r": target - cost})
        else:
            rows.append({"hit": False, "r": ((c[-1] if len(c) else entry) - entry) / risk - cost if over else None})
    return {"risk_pct": risk_pct, "targets": rows}


def signals(symbol: str, d: pd.DataFrame, cfg: dict, start=None, stop=None, baseline_seed: int | None = None) -> list[dict]:
    """Every CHEAT, BREAKOUT and near-miss in the period, with what happened next."""
    if not len(d):
        return []
    day = d.index.normalize()
    allowed = np.ones(len(d), bool)
    if start is not None:
        allowed &= day >= pd.Timestamp(start)
    if stop is not None:
        allowed &= day <= pd.Timestamp(stop)
    kinds = {"CHEAT": "cheat", "CHEAT (repeat)": "cheat_repeat", "BREAKOUT": "breakout", "NEAR-MISS": "near_miss"}
    found = [(int(i), kind) for kind, column in kinds.items() for i in np.flatnonzero(d[column].to_numpy(bool) & allowed)]
    if baseline_seed is not None:
        found += [(i, BASELINE) for i in _baseline(d, allowed, sum(k in ("CHEAT", "BREAKOUT") for _, k in found), baseline_seed)]
    if not found:
        return []
    end, over = windows(d, cfg)
    a = {k: d[k].to_numpy() for k in ("open", "high", "low", "close", "handle_low", "handle_top", "pivot", "volume_x", "ema_fast", "ema_slow", "circuit")}
    rows = []
    for i, kind in sorted(found):
        need = cfg["rules"]["breakout_volume_x" if kind == "BREAKOUT" else "cheat_volume_x"]
        rows.append({
            "symbol": symbol, "at": d.index[i], "type": kind, "by": "circuit" if a["circuit"][i] and not a["volume_x"][i] >= need else "volume",
            **{k: float(a[k][i]) for k in ("close", "low", "handle_low", "handle_top", "pivot", "volume_x")},
            "pivot_at": d.index[rules.pivot_position(a["high"], i, cfg["rules"]["pivot_bars"])],
            "ema21": float(a["ema_fast"][i]), "ema50": float(a["ema_slow"][i]), "at_circuit": bool(a["circuit"][i]),
            "failed_rules": "; ".join(rules.failures(d.iloc[i], cfg)) if kind == "NEAR-MISS" else "",
            **outcome(a, d.index, i, int(end[i]), bool(over[i]), cfg),
        })
    return rows


def _baseline(d: pd.DataFrame, allowed: np.ndarray, count: int, seed: int) -> list[int]:
    """As many random bars of the same stock that merely closed strong: the yardstick for the rules."""
    pool = np.flatnonzero(allowed & d["usable"].to_numpy(bool) & d["ok_close"].to_numpy(bool))
    return sorted(int(i) for i in np.random.default_rng(seed).choice(pool, size=min(count, len(pool)), replace=False)) if count and len(pool) else []


GROUPS = {
    "CHEAT": lambda s: s["type"] == "CHEAT",
    "CHEAT by volume": lambda s: s["type"] == "CHEAT" and s["by"] == "volume",
    "CHEAT by circuit only": lambda s: s["type"] == "CHEAT" and s["by"] == "circuit",
    "BREAKOUT": lambda s: s["type"] == "BREAKOUT",
    "NEAR-MISS": lambda s: s["type"] == "NEAR-MISS",
    BASELINE: lambda s: s["type"] == BASELINE,
}


def win_rates(rows: list[dict], cfg: dict) -> list[dict]:
    """One line per signal group and stop. Only signals whose whole window is over count:
    counting the ones that ended early would favour whichever of stop or target is nearer."""
    done, out = [s for s in rows if s["window_over"]], []
    for group, test in GROUPS.items():
        g = [s for s in done if test(s)]
        for stop in STOPS:
            trades = [s[stop] for s in g if s[stop]]
            out.append({"group": group, "stop": stop, "signals": len(g), "worked_pct": _pct(sum(s["result"] == WORKED for s in g), len(g)),
                        "avg_max_gain_pct": _mean([s["max_gain_pct"] for s in g]),
                        "trades": len(trades), "avg_risk_pct": _mean([t["risk_pct"] for t in trades]), **_by_target(trades, cfg, average=True)})
    return out


def per_stock(rows: list[dict], cfg: dict) -> list[dict]:
    """Signals, % that worked and average best gain for each stock, CHEAT and BREAKOUT apart."""
    groups: dict[tuple, list[dict]] = {}
    for s in rows:
        if s["type"] in ("CHEAT", "BREAKOUT"):
            groups.setdefault((s["symbol"], s["type"]), []).append(s)
    out = []
    for (symbol, kind), g in sorted(groups.items()):
        done = [s for s in g if s["window_over"]]
        out.append({"symbol": symbol, "type": kind, "signals": len(g), "finished": len(done),
                    "worked_pct": _pct(sum(s["result"] == WORKED for s in done), len(done)),
                    "failed_pct": _pct(sum(s["result"] == FAILED for s in done), len(done)),
                    "avg_max_gain_pct": _mean([s["max_gain_pct"] for s in done]),
                    **_by_target([s["trigger low"] for s in done if s["trigger low"]], cfg)})
    return out


def _by_target(trades: list[dict], cfg: dict, average: bool = False) -> dict:
    out = {}
    for k, target in enumerate(cfg["outcome"]["r_targets"]):
        out[f"win_{target}r"] = _pct(sum(t["targets"][k]["hit"] for t in trades), len(trades))
        if average:
            out[f"avg_{target}r"] = _mean([t["targets"][k]["r"] for t in trades])
    return out


def _pct(n: int, total: int) -> float | None:
    return n / total * 100 if total else None


def _mean(values: list) -> float | None:
    values = [v for v in values if v is not None]
    return float(np.mean(values)) if values else None
