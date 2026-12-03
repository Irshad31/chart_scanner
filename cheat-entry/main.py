"""Cheat-entry scanner: today's status, past signals and what happened after them.

  python main.py                               daily candles, the whole stock list
  python main.py -t 15m                        another timeframe: 1m 5m 10m 15m 30m 1h 1d 1wk
  python main.py -t all                        every timeframe, with one win-rate table at the end
  python main.py -s APOLLO,KPL,SIGMAADV        only these stocks
  python main.py --from 2026-09-01 --to 2026-11-30
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import zlib
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

import backtest
import data
import report
import rules

HERE = Path(__file__).resolve().parent


def analyse(symbol: str, timeframe: str, cfg: dict, store: data.Store, start, stop, include_live: bool, chart_bars: int) -> dict | None:
    """Everything the reports need about one stock on one timeframe."""
    daily = store.get(symbol, "1d")
    source = store.get(symbol, data.SOURCE[timeframe])
    d = rules.evaluate(data.build(source, daily, timeframe, store.now, cfg["min_turnover_cr"], include_live), cfg)
    status = rules.status_today(d, cfg)
    if status is None:
        return None
    rows = backtest.signals(symbol, d, cfg, start, stop, baseline_seed=zlib.crc32(symbol.encode()))
    return {"status": {"symbol": symbol, **status}, "signals": rows, "chart": report.chart_data(d, chart_bars), "first": d.index[0]}


def chart_around(symbol: str, timeframe: str, at: str, cfg: dict, store: data.Store, bars: int) -> str:
    """One stock's candles around a past signal, as JSON for the app's page."""
    d = rules.evaluate(data.build(store.get(symbol, data.SOURCE[timeframe]), store.get(symbol, "1d"), timeframe, store.now, cfg["min_turnover_cr"]), cfg)
    i = d.index.get_loc(at)
    i = i.start if isinstance(i, slice) else int(i)
    end = min(len(d), i + bars // 2)
    chart = {symbol: report.chart_data(d.iloc[:end], bars)}
    report.add_marks(chart, backtest.signals(symbol, d, cfg))
    return report.to_json(chart[symbol], timeframe)


def _job(args):
    try:
        return args[0], analyse(*args), None
    except Exception as e:  # reported at the end; the other stocks still count
        return args[0], None, f"{type(e).__name__}: {e}"


class Progress:
    """A counter on the terminal, or one JSON line per step for the app's page."""

    def __init__(self, as_json: bool):
        self.as_json, self.at = as_json, 0.0

    def __call__(self, step: str, done: int, total: int):
        if done < total and time.time() - self.at < 0.5:
            return
        self.at = time.time()
        if self.as_json:
            print(json.dumps({"step": step, "done": done, "total": total}), flush=True)
        elif sys.stderr.isatty():
            print(f"\r{step}: {done}/{total}", end="\n" if done == total else "", file=sys.stderr, flush=True)


def scan(timeframe: str, stocks: list[dict], config: dict, store: data.Store, args, progress: Progress, out_dir: Path) -> dict:
    cfg = rules.settings(config, timeframe)
    stop = args.to
    start = args.start or (store.now - timedelta(days=cfg["backtest_days"])).date().isoformat() if args.start or cfg.get("backtest_days") else None
    intervals = sorted({"1d", data.SOURCE[timeframe]})
    failed = {} if args.offline else data.load_all(stocks, intervals, store, config["data"]["workers"], lambda k, n: progress(f"{timeframe}: downloading", k, n))

    jobs = [(s["symbol"], timeframe, cfg, store, start, stop, args.include_live, config["report"]["chart_bars"]) for s in stocks if s["symbol"] not in failed]
    found, young = {}, []
    if len(jobs) > 20:
        with ProcessPoolExecutor(max(1, (os.cpu_count() or 2) - 1)) as pool:
            results = pool.map(_job, jobs, chunksize=8)
            results = _counted(results, len(jobs), lambda k, n: progress(f"{timeframe}: checking the rules", k, n))
    else:
        results = [_job(j) for j in jobs]
    for symbol, r, problem in results:
        if problem:
            failed[symbol] = problem
        elif r is None:
            young.append(symbol)
        else:
            found[symbol] = r
    if not found:
        raise SystemExit(f"{timeframe}: no stock could be read. First problem: {next(iter(failed.items()), 'too few candles')}")

    progress(f"{timeframe}: writing the reports", 0, 1)
    names = {s["symbol"]: s for s in stocks}
    rows = sorted((x for r in found.values() for x in r["signals"]), key=lambda x: (x["at"], x["symbol"]), reverse=True)
    result = {
        "timeframe": timeframe, "cfg": cfg, "generated_at": store.now, "failed": dict(sorted(failed.items())), "young": sorted(young),
        "requested": len(stocks), "loaded": len(found),
        "period": (start or min(r["first"] for r in found.values()).date().isoformat(), stop or max(r["status"]["bar_at"] for r in found.values()).date().isoformat()),
        "last_bar": max(r["status"]["bar_at"] for r in found.values()),
        "today": report.sort_today([{**names[s], **r["status"]} for s, r in found.items()]),
        "signals": [x for x in rows if x["type"] != backtest.BASELINE],
        "per_stock": backtest.per_stock(rows, cfg), "win_rates": backtest.win_rates(rows, cfg),
        "charts": {s: r["chart"] for s, r in found.items()},
    }
    report.write(result, out_dir / timeframe, html=not args.no_html)
    progress(f"{timeframe}: writing the reports", 1, 1)
    return result


def _counted(results, total, tell):
    out = []
    for k, r in enumerate(results, 1):
        out.append(r)
        tell(k, total)
    return out


def parse_args(argv=None) -> argparse.Namespace:
    day = lambda s: datetime.strptime(s, "%Y-%m-%d").date().isoformat()
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("-t", "--timeframe", default="1d", help="one, several with commas, or all (default 1d)")
    p.add_argument("-s", "--symbols", help="NSE symbols with commas (default: the app's whole stock list)")
    p.add_argument("--from", dest="start", type=day, metavar="YYYY-MM-DD", help="first day of the past-signals period")
    p.add_argument("--to", type=day, metavar="YYYY-MM-DD", help="last day of the past-signals period")
    p.add_argument("--rows", type=int, default=25, help="rows per table in the terminal (the Excel file has them all)")
    p.add_argument("--include-live", action="store_true", help="also judge the candle that is still forming")
    p.add_argument("--offline", action="store_true", help="use only candles already downloaded")
    p.add_argument("--no-html", action="store_true", help="skip the HTML report")
    p.add_argument("--config", default=str(HERE / "config.yaml"))
    p.add_argument("--chart-at", help=argparse.SUPPRESS)  # used by the app's page
    p.add_argument("--progress-json", action="store_true", help=argparse.SUPPRESS)  # used by the app's page
    return p.parse_args(argv)


def main(argv=None) -> None:
    args = parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    config = rules.load_config(args.config)
    timeframes = list(config["timeframes"]) if args.timeframe == "all" else [t.strip() for t in args.timeframe.split(",")]
    unknown = [t for t in timeframes if t not in config["timeframes"] or t not in data.SOURCE]
    if unknown:
        raise SystemExit(f"Unknown timeframe {', '.join(unknown)}. Use: {' '.join(config['timeframes'])}")

    stocks = data.read_stocks(HERE / config["data"]["stock_list"])
    out_dir = HERE / config["data"]["output_dir"]
    if args.symbols:
        listed = {s["symbol"]: s for s in stocks}
        stocks = [listed.get(s, {"symbol": s, "name": s, "sector": "Other"}) for s in dict.fromkeys(x.strip().upper() for x in args.symbols.split(",") if x.strip())]
        out_dir = out_dir / "selected"  # keeps the full scan, which the app's page shows

    history: dict[str, int] = {}
    for t, v in config["timeframes"].items():
        history[data.SOURCE[t]] = max(history.get(data.SOURCE[t], 0), v["history_days"])
    store = data.Store(HERE / config["data"]["cache_dir"], history, offline=args.offline)
    if args.chart_at:
        print(chart_around(stocks[0]["symbol"], timeframes[0], args.chart_at, rules.settings(config, timeframes[0]), store, config["report"]["chart_bars"]))
        return
    progress = Progress(args.progress_json)
    results = []
    for t in timeframes:
        result = scan(t, stocks, config, store, args, progress, out_dir)
        if not args.progress_json:
            report.print_result(result, args.rows, out_dir / t)
        result["charts"] = result["signals"] = None  # large, and already written
        results.append(result)
    if len(results) > 1 and not args.progress_json:
        report.print_comparison(results)


if __name__ == "__main__":
    main()
