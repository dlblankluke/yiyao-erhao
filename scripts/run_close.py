#!/usr/bin/env python3
"""15:05 Close Settlement Pipeline: settle NAV, update return curve & drawdown, push to cloud."""
from __future__ import annotations

import argparse
import datetime
import json
import sys
from pathlib import Path
from typing import Any, Dict

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
DATA_DIR = ROOT_DIR / "data"
sys.path.insert(0, str(SCRIPT_DIR))

from bundle_writer import write_data_bundle
from git_sync import git_commit_and_push
from market_api import fetch_all_market_bundle, is_trading_day
from portfolio_math import compute_portfolio_snapshot, settle_close_nav
from strategy_engine import build_monitoring_matrix, generate_daily_strategy


def _load_json(path: Path) -> Dict[str, Any]:
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def _save_json(path: Path, data: Dict[str, Any]) -> None:
    with path.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")


def main() -> int:
    parser = argparse.ArgumentParser(description="医药二号 15:05 收盘净值结算脚本")
    parser.add_argument("--force", action="store_true", help="忽略休市日判断，强制运行")
    parser.add_argument("--no-push", action="store_true", help="不执行 git push")
    parser.add_argument("--dry-run", action="store_true", help="试运行并打印结算结果，不落盘修改 JSON")
    parser.add_argument("--date", default="", help="指定结算日期 YYYY-MM-DD（默认今日）")
    parser.add_argument("--summary", default="", help="覆盖当日操作摘要")
    args = parser.parse_args()

    config = _load_json(DATA_DIR / "config.json")
    today = datetime.date.fromisoformat(args.date) if args.date else datetime.date.today()
    today_str = today.isoformat()

    if not args.force and not is_trading_day(today, config.get("holidays", [])):
        print(f"[close] {today_str} 为非交易日（周末或法定节假日），自动跳过。")
        return 0

    ledger_path = DATA_DIR / "portfolio_ledger.json"
    nav_path = DATA_DIR / "nav_history.json"
    ledger = _load_json(ledger_path)
    nav_history = _load_json(nav_path)

    strategy_start = str(ledger.get("strategy_start_date") or "2026-12-14")
    if today_str < strategy_start and not args.dry_run:
        print(f"[close] {today_str} 早于策略起始日 {strategy_start}，不写入正式净值曲线（如需演练请加 --dry-run）。")
        return 0

    bundle = fetch_all_market_bundle(config)
    quotes = bundle["quotes"]
    sector_bk0727 = bundle["sector_bk0727"]

    record = settle_close_nav(
        ledger=ledger,
        nav_history=nav_history,
        close_date=today_str,
        quotes=quotes,
        sector_bk0727=sector_bk0727,
        config=config,
        summary=args.summary,
    )
    metrics = nav_history.get("summary_metrics", {})

    print(
        f"[close] 结算日期={today_str} | 总资产={record['total_assets']:.2f} | "
        f"NAV={record['nav']:.4f} | 当日={record['daily_return_pct']:+.2f}% | "
        f"累计={record['cum_return_pct']:+.2f}% | Alpha={record['alpha_pct']:+.2f}% | "
        f"最大回撤={metrics.get('max_drawdown_pct', 0.0):.2f}%"
    )

    if args.dry_run:
        print("[close] --dry-run 模式：未写入磁盘，保护原有基准文件。")
        return 0

    _save_json(ledger_path, ledger)
    _save_json(nav_path, nav_history)

    # Refresh daily_data.json snapshot with close prices
    snapshot = compute_portfolio_snapshot(ledger, quotes, config)
    matrix = build_monitoring_matrix(today_str, quotes, bundle["mas"], sector_bk0727, ledger, config)
    strategy = generate_daily_strategy(
        today_str,
        quotes,
        bundle["mas"],
        bundle["global"],
        sector_bk0727,
        ledger,
        config,
        bundle["news"],
        bundle["announcements"],
    )
    vane_codes = {
        it["code"]
        for grp in config.get("sector_vanes", [])
        for it in grp.get("items", [])
    }
    sector_vanes_quotes = {
        c: quotes[c] for c in vane_codes if c in quotes
    }
    prev_daily = {}
    daily_path = DATA_DIR / "daily_data.json"
    if daily_path.exists():
        try:
            prev_daily = _load_json(daily_path)
        except Exception:
            prev_daily = {}

    daily_data = {
        "updated_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "trading_date": today_str,
        "session_phase": "收盘已结算",
        "is_trading_day": is_trading_day(today, config.get("holidays", [])),
        "global": bundle["global"],
        "market_flow": bundle.get("market_flow") or prev_daily.get("market_flow"),
        "social_security_quote": bundle.get("social_security_quote") or prev_daily.get("social_security_quote"),
        "sector_bk0727": sector_bk0727,
        "portfolio": snapshot,
        "monitoring_matrix": matrix,
        "sector_vanes_quotes": sector_vanes_quotes,
        "strategy": strategy,
        "holding_strategies": ledger.get("holding_strategies", {}),
        "watchlist": ledger.get("watchlist", []),
        "tdx_indicators": ledger.get("tdx_indicators", {}),
        "errors": bundle["errors"],
    }
    _save_json(DATA_DIR / "daily_data.json", daily_data)
    write_data_bundle(DATA_DIR)

    sync_res = git_commit_and_push(
        ROOT_DIR,
        message=f"chore(close): {today_str} 15:05 收盘净值结算 (NAV {record['nav']:.4f})",
        files=["data/nav_history.json", "data/portfolio_ledger.json", "data/daily_data.json", "data/bundle.js"],
        push=not args.no_push,
    )
    print(f"[close] Git同步: {sync_res['detail']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
