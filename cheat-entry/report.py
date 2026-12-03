"""Terminal tables, the Excel file, the HTML report, and the JSON files the app's page reads."""
from __future__ import annotations

import json
import math
from datetime import datetime
from functools import lru_cache
from pathlib import Path

import pandas as pd
import xlsxwriter
from tabulate import tabulate

import rules

HERE = Path(__file__).resolve().parent
LABELS = {"1m": "1-min", "5m": "5-min", "10m": "10-min", "15m": "15-min", "30m": "30-min", "1h": "1-hour", "1d": "Daily", "1wk": "Weekly"}


# ---- shared shaping

def chart_data(d: pd.DataFrame, bars: int) -> dict:
    t = d.tail(bars)
    rounded = lambda column, places=2: [None if pd.isna(v) else round(float(v), places) for v in t[column]]
    return {"t": list(t.index), "o": rounded("open"), "h": rounded("high"), "l": rounded("low"), "c": rounded("close"),
            "v": [None if pd.isna(v) else int(v) for v in t["volume"]], "x": rounded("volume_x"), "e21": rounded("ema_fast"), "e50": rounded("ema_slow")}


def add_marks(charts: dict[str, dict], signals: list[dict]) -> None:
    """Put each signal on its stock's chart, where the chart goes back that far."""
    place = {symbol: {t: i for i, t in enumerate(c["t"])} for symbol, c in charts.items()}
    for c in charts.values():
        c["marks"] = []
    for s in sorted(signals, key=lambda s: s["at"]):
        i = place[s["symbol"]].get(s["at"])
        if i is not None:
            charts[s["symbol"]]["marks"].append({"i": i, "type": s["type"], "top": s["handle_top"], "low": s["handle_low"], "pivot": s["pivot"],
                                                 "result": s["result"], "gain": s["max_gain_pct"], "why": s["failed_rules"]})


def sort_today(rows: list[dict]) -> list[dict]:
    """Groups in order; inside a group, newest signal first, else closest to its trigger."""
    def key(r):
        newest = -r["signal_at"].timestamp() if r["signal_at"] is not None else 0
        return rules.STATUSES.index(r["status"]), newest, abs(r["to_trigger_pct"]), r["symbol"]
    return sorted(rows, key=key)


def hold_text(cfg: dict) -> str:
    if cfg["hold"] == "same_day":
        return f"same day, out at {cfg['same_day']['square_off']}"
    return f"up to {cfg['hold_days']} {'weeks' if cfg['timeframe'] == '1wk' else 'trading days'}"


@lru_cache(maxsize=200_000)  # the same candle times appear on every stock
def when(t, timeframe: str) -> str | None:
    return None if t is None else t.strftime("%Y-%m-%d" if timeframe in ("1d", "1wk") else "%Y-%m-%d %H:%M")


def group_name(status: str, timeframe: str) -> str:
    return status.replace("5 days", "5 weeks").replace("today", "this week") if timeframe == "1wk" else status


def flat_signal(s: dict, targets: list[int]) -> dict:
    """One row per signal, as listed in Excel and on the app's page."""
    row = {k: s[k] for k in ("at", "symbol", "type", "result", "close", "handle_low", "handle_top", "pivot", "pivot_at", "volume_x", "ema21", "ema50",
                             "max_high", "max_high_at", "max_gain_pct", "min_low", "min_low_at", "bars_after", "window_over", "at_circuit", "failed_rules")}
    row["trigger_low"] = s["low"]
    for stop, short in (("trigger low", "tl"), ("handle low", "hl")):
        trade = s[stop]
        row[f"risk_{short}_pct"] = trade["risk_pct"] if trade else None
        for k, target in enumerate(targets):
            x = trade["targets"][k] if trade else None
            row[f"{target}r_{short}"] = None if not x or x["r"] is None else x["r"]
            row[f"hit_{target}r_{short}"] = None if not x or x["r"] is None else x["hit"]
    return row


def _plain(value, timeframe: str):
    """JSON-ready: times as text, three decimals, and null for numbers that do not exist."""
    if value is None or isinstance(value, (str, bool, int)):
        return value
    if isinstance(value, float):  # numpy's float64 is one too
        return round(float(value), 3) if math.isfinite(value) else None
    if isinstance(value, datetime):  # so is pandas' Timestamp
        return when(value, timeframe)
    if isinstance(value, dict):
        return {k: _plain(v, timeframe) for k, v in value.items()}
    return [_plain(v, timeframe) for v in value]


def to_json(value, timeframe: str) -> str:
    return json.dumps(_plain(value, timeframe), separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def _save(path: Path, text: str) -> None:
    tmp = path.with_name(path.name + ".tmp")  # a reader never sees half a file
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


# Columns of a signal the app's page does not show; its 1-min file is large enough without them.
EXCEL_ONLY = {"handle_low", "handle_top", "pivot", "pivot_at", "ema21", "ema50", "bars_after", "trigger_low", "risk_tl_pct", "risk_hl_pct"}


def write(result: dict, folder: Path, html: bool = True) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    tf, cfg = result["timeframe"], result["cfg"]
    targets = cfg["outcome"]["r_targets"]
    flat = [flat_signal(s, targets) for s in result["signals"]]

    charts = result["charts"]
    add_marks(charts, result["signals"])

    groups: dict[str, int] = {g: 0 for g in rules.STATUSES}
    for r in result["today"]:
        groups[r["status"]] += 1
    summary = {"timeframe": tf, "label": LABELS[tf], "generatedAt": result["generated_at"].strftime("%Y-%m-%d %H:%M"), "lastBar": result["last_bar"],
               "from": result["period"][0], "to": result["period"][1], "hold": hold_text(cfg), "costPct": cfg["cost_pct"], "targets": targets,
               "handleBars": cfg["rules"]["handle_bars"], "workedGainPct": cfg["outcome"]["worked_gain_pct"], "minRiskPct": cfg["outcome"]["min_risk_pct"],
               "minTurnoverCr": cfg["min_turnover_cr"], "requested": result["requested"], "loaded": result["loaded"],
               "failed": result["failed"], "young": result["young"], "groups": groups, "signals": len(flat), "winRates": result["win_rates"]}
    today_text, charts_text, summary_text = to_json(result["today"], tf), to_json(charts, tf), to_json(summary, tf)
    _save(folder / "today.json", today_text)
    _save(folder / "signals.json", to_json([{k: v for k, v in s.items() if k not in EXCEL_ONLY} for s in flat], tf))
    _save(folder / "per_stock.json", to_json(result["per_stock"], tf))
    _save(folder / "charts.json", charts_text)
    write_excel(result, flat, folder / f"cheat_{tf}.xlsx")
    if html:
        groups_text = to_json({g: group_name(g, tf) for g in rules.STATUSES}, tf)
        write_html(f'{{"summary":{summary_text},"today":{today_text},"charts":{charts_text},"groups":{groups_text}}}', folder / f"cheat_{tf}.html", tf)
    _save(folder / "summary.json", summary_text)  # last: the page treats it as "the scan is ready"


# ---- Excel

TODAY_COLUMNS = {
    "status": "Status", "symbol": "Symbol", "name": "Name", "sector": "Sector", "signal": "Signal", "signal_at": "Signal on", "close": "Close",
    "ema21": "EMA21", "ema50": "EMA50", "handle_low": "Handle low", "handle_top": "Handle top", "trigger": "Trigger price", "to_trigger_pct": "To trigger %",
    "pivot": "Pivot", "pivot_at": "Pivot on", "volume_x": "Volume x avg", "trigger_low": "Stop: trigger low", "risk_trigger_low_pct": "Risk to trigger low %",
    "risk_handle_low_pct": "Risk to handle low %", "note": "Note"}
SIGNAL_COLUMNS = {
    "at": "Signal on", "symbol": "Symbol", "type": "Type", "result": "Result", "close": "Close", "handle_low": "Handle low", "handle_top": "Handle top",
    "pivot": "Pivot", "pivot_at": "Pivot on", "volume_x": "Volume x avg", "ema21": "EMA21", "ema50": "EMA50", "trigger_low": "Trigger low",
    "max_high": "Highest high after", "max_high_at": "Highest on", "max_gain_pct": "Gain to high %", "min_low": "Lowest low after", "min_low_at": "Lowest on",
    "bars_after": "Candles checked", "window_over": "Window over", "at_circuit": "Closed at circuit", "failed_rules": "Rules failed (near-miss)"}
RATE_COLUMNS = {"group": "Signal", "stop": "Stop", "signals": "Signals", "worked_pct": "Worked %", "avg_max_gain_pct": "Avg max gain %", "trades": "Trades tested", "avg_risk_pct": "Avg risk %"}
STOCK_COLUMNS = {"symbol": "Symbol", "type": "Type", "signals": "Signals", "finished": "Finished", "worked_pct": "Worked %", "failed_pct": "Failed %", "avg_max_gain_pct": "Avg max gain %"}


def rate_columns(targets: list[int]) -> dict[str, str]:
    return {**RATE_COLUMNS, **{f"win_{t}r": f"Win rate {t}R %" for t in targets}, **{f"avg_{t}r": f"Avg R at {t}R" for t in targets}}


def write_excel(result: dict, flat: list[dict], path: Path) -> None:
    tf, cfg = result["timeframe"], result["cfg"]
    targets = cfg["outcome"]["r_targets"]
    signal_columns = {**SIGNAL_COLUMNS}
    for short, name in (("tl", "trigger low"), ("hl", "handle low")):
        signal_columns[f"risk_{short}_pct"] = f"Risk to {name} %"
        signal_columns.update({f"{t}r_{short}": f"R made, {t}R target, stop {name}" for t in targets})
    names = {r["symbol"]: r["name"] for r in result["today"]}
    today = [{**r, "status": group_name(r["status"], tf)} for r in result["today"]]
    stocks = [{**r, "name": names.get(r["symbol"], "")} for r in result["per_stock"]]
    stock_columns = {"symbol": "Symbol", "name": "Name", **STOCK_COLUMNS, **{f"win_{t}r": f"Win rate {t}R %" for t in targets}}
    notes = [
        ("Timeframe", LABELS[tf]), ("Last candle", when(result["last_bar"], tf)), ("Signals from", result["period"][0]), ("Signals to", result["period"][1]),
        ("Holding period", hold_text(cfg)), ("Entry", "Close of the signal candle"), ("Costs taken off each trade", f"{cfg['cost_pct']}% of price"),
        ("WORKED", f"Gained {cfg['outcome']['worked_gain_pct']:g}% before the trigger candle's low was broken"),
        ("FAILED", "The trigger candle's low was broken first (or in the same candle)"),
        ("Win rate at 1R, 2R, ...", "Share of trades that reached that multiple of the risk before the stop. Not reached in time counts as not won"),
        ("Avg R", "Average result after costs, with trades that reached neither closed at the end of the holding period"),
        ("Counted", "Only signals whose whole holding period is over"),
        ("CHEAT (repeat)", "Later candles of a run of CHEAT candles: listed, not counted"),
        ("Any strong close", "Random candles of the same stocks that closed in the top 40% of their range, for comparison"),
        ("Stocks without candles", ", ".join(result["failed"]) or "none"), ("Stocks too new", ", ".join(result["young"]) or "none"),
    ]
    with xlsxwriter.Workbook(path, {"constant_memory": True}) as book:
        dates = "dd mmm yyyy" if tf in ("1d", "1wk") else "dd mmm yyyy hh:mm"
        style = {"date": book.add_format({"num_format": dates, "align": "left"}), "number": book.add_format({"num_format": "#,##0.00"}),
                 "head": book.add_format({"bold": True, "text_wrap": True, "valign": "top", "bottom": 1})}
        _sheet(book, style, "Today", today, TODAY_COLUMNS)
        _sheet(book, style, "Past signals", flat, signal_columns)
        _sheet(book, style, "Per stock", stocks, stock_columns)
        _sheet(book, style, "Win rates", result["win_rates"], rate_columns(targets))
        _sheet(book, style, "Notes", [{"what": a, "note": b} for a, b in notes], {"what": "What", "note": "Meaning"})


WIDTHS = {"note": 100, "failed_rules": 60, "name": 26, "sector": 26, "status": 24, "group": 24, "what": 28}


def _sheet(book: xlsxwriter.Workbook, style: dict, name: str, rows: list[dict], columns: dict[str, str]) -> None:
    rows = rows[:1_048_000]  # Excel's row limit; signals are newest first
    sheet = book.add_worksheet(name)
    sheet.freeze_panes(1, 2)
    for i, (key, title) in enumerate(columns.items()):
        sheet.set_column(i, i, WIDTHS.get(key, 17 if key == "at" or key.endswith("_at") else 13))
        sheet.write_string(0, i, title, style["head"])
    for n, row in enumerate(rows, 1):
        for i, key in enumerate(columns):
            v = row[key]
            if v is None or v is pd.NaT:
                continue
            if isinstance(v, str):
                sheet.write_string(n, i, v)
            elif isinstance(v, datetime):
                sheet.write_datetime(n, i, v, style["date"])
            elif isinstance(v, bool):
                sheet.write_boolean(n, i, v)
            elif math.isfinite(v):
                sheet.write_number(n, i, v, None if isinstance(v, int) else style["number"])
    if rows:
        sheet.autofilter(0, 0, len(rows), len(columns) - 1)


# ---- terminal

def _num(v, places=2, suffix="") -> str:
    return "-" if v is None or (isinstance(v, float) and not math.isfinite(v)) else f"{round(v, places) + 0.0:,.{places}f}{suffix}"


def print_result(result: dict, limit: int, folder: Path) -> None:
    tf, today = result["timeframe"], result["today"]
    print(f"\n=== {LABELS[tf]} candles, last finished one {when(result['last_bar'], tf)} ({result['loaded']} of {result['requested']} stocks) ===")
    if result["failed"]:
        print(f"Not scanned: {len(result['failed'])} ({', '.join(list(result['failed'])[:6])}{', ...' if len(result['failed']) > 6 else ''})")
    for group in rules.STATUSES:
        rows = [r for r in today if r["status"] == group]
        print(f"\n{group_name(group, tf)}: {len(rows)}")
        if not rows or (group in (rules.NO_SETUP, rules.EXTENDED) and len(today) > limit):
            continue
        print(tabulate([[
            r["symbol"], f"{r['signal']} {when(r['signal_at'], tf)}" if r["signal"] else "", _num(r["close"]), _num(r["ema21"]), _num(r["ema50"]),
            f"{_num(r['handle_low'])} - {_num(r['handle_top'])}", _num(r["trigger"]), f"{_num(r['pivot'])} ({when(r['pivot_at'], tf)})", _num(r["volume_x"], 2, "x"),
            f"{_num(r['trigger_low'])} ({_num(r['risk_trigger_low_pct'], 1, '%')})" if r["trigger_low"] else "-", f"{_num(r['handle_low'])} ({_num(r['risk_handle_low_pct'], 1, '%')})",
            r["note"][:70]] for r in rows[:limit]],
            headers=["Stock", "Signal", "Close", "EMA21", "EMA50", "Handle", "Trigger", "Pivot", "Volume", "Trigger low (risk)", "Handle low (risk)", "Note"], disable_numparse=True))
        if len(rows) > limit:
            print(f"... and {len(rows) - limit} more in the Excel file")

    signals = result["signals"]
    print(f"\nPast signals, {result['period'][0]} to {result['period'][1]}: {len(signals)}")
    print(tabulate([[
        when(s["at"], tf), s["symbol"], s["type"], _num(s["close"]), _num(s["handle_top"]), _num(s["pivot"]), _num(s["volume_x"], 2, "x"), s["result"],
        f"{_num(s['max_high'])} ({when(s['max_high_at'], tf)})" if s["max_high_at"] is not None else "-", _num(s["max_gain_pct"], 1, "%"),
        f"{_num(s['min_low'])} ({when(s['min_low_at'], tf)})" if s["min_low_at"] is not None else "-", s["failed_rules"][:60]] for s in signals[:limit]],
        headers=["Date", "Stock", "Type", "Close", "Handle top", "Pivot", "Volume", "Result", "Highest after", "Gain", "Lowest after", "Rules failed"], disable_numparse=True))
    if len(signals) > limit:
        print(f"... and {len(signals) - limit} more in the Excel file")

    if result["loaded"] <= limit and result["per_stock"]:
        print("\nPer stock")
        print(tabulate([[r["symbol"], r["type"], r["signals"], r["finished"], _num(r["worked_pct"], 0, "%"), _num(r["avg_max_gain_pct"], 1, "%")] for r in result["per_stock"]],
                       headers=["Stock", "Type", "Signals", "Finished", "Worked", "Avg max gain"], disable_numparse=True))
    print(f"\nWin rates (held {hold_text(result['cfg'])}; {result['cfg']['cost_pct']}% costs; worked = +{result['cfg']['outcome']['worked_gain_pct']:g}% before the trigger low broke)")
    _print_rates([({}, r) for r in result["win_rates"]], result["cfg"]["outcome"]["r_targets"])
    print(f"\nFiles: {folder}")


def print_comparison(results: list[dict]) -> None:
    print("\n=== CHEAT win rates on every timeframe ===")
    rows = [({"Timeframe": LABELS[r["timeframe"]]}, w) for r in results for w in r["win_rates"] if w["group"] in ("CHEAT", "Any strong close")]
    _print_rates(rows, results[0]["cfg"]["outcome"]["r_targets"])


def _print_rates(rows: list[tuple[dict, dict]], targets: list[int]) -> None:
    print(tabulate([[*extra.values(), w["group"], w["stop"], w["signals"], _num(w["worked_pct"], 1, "%"), _num(w["avg_max_gain_pct"], 1, "%"), w["trades"], _num(w["avg_risk_pct"], 1, "%"),
                     *[f"{_num(w[f'win_{t}r'], 1, '%')} ({_num(w[f'avg_{t}r'])}R)" if w["trades"] else "-" for t in targets]] for extra, w in rows],
                   headers=[*(rows[0][0] if rows else {}), "Signal", "Stop", "Signals", "Worked", "Avg max gain", "Trades", "Avg risk", *[f"{t}R win (avg)" for t in targets]], disable_numparse=True))


# ---- HTML

def write_html(payload: str, path: Path, timeframe: str) -> None:
    """One self-contained file: the charts are drawn in the browser from the data inside it."""
    page = (HERE / "report_template.html").read_text(encoding="utf-8")
    path.write_text(page.replace("__TITLE__", f"Cheat entries, {LABELS[timeframe]}").replace("__DATA__", payload.replace("</", "<\\/")), encoding="utf-8")
