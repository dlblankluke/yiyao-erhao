#!/usr/bin/env python3
"""09:25 Morning Pipeline: fetch call auction, global markets & news, run strategy engine, push to cloud."""
from __future__ import annotations

import argparse
import datetime
import json
import sys
import time
from pathlib import Path
from typing import Any, Dict

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
DATA_DIR = ROOT_DIR / "data"
sys.path.insert(0, str(SCRIPT_DIR))

from bundle_writer import write_data_bundle
from git_sync import git_commit_and_push
from market_api import fetch_all_market_bundle, is_trading_day
from portfolio_math import compute_portfolio_snapshot, roll_t1_unlock
from strategy_engine import build_monitoring_matrix, generate_daily_strategy


def _load_json(path: Path) -> Dict[str, Any]:
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def _save_json(path: Path, data: Dict[str, Any]) -> None:
    with path.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")


def main() -> int:
    parser = argparse.ArgumentParser(description="医药二号 09:25 早盘竞价与策略生成脚本")
    parser.add_argument("--force", action="store_true", help="忽略休市日判断，强制立即执行")
    parser.add_argument("--no-push", action="store_true", help="仅生成本地 JSON，不执行 git push")
    parser.add_argument("--date", default="", help="指定日期 YYYY-MM-DD（默认今日）")
    parser.add_argument("--delay", type=int, default=0, help="启动后等待秒数（用于 launchd 09:25:15 精确抓竞价）")
    args = parser.parse_args()

    if args.delay > 0:
        print(f"[morning] 等待 {args.delay}s 以便集合竞价撮合数据落地...")
        time.sleep(args.delay)

    config = _load_json(DATA_DIR / "config.json")
    today = datetime.date.fromisoformat(args.date) if args.date else datetime.date.today()
    today_str = today.isoformat()

    if not args.force and not is_trading_day(today, config.get("holidays", [])):
        print(f"[morning] {today_str} 为非交易日（周末或法定节假日），自动跳过。")
        return 0

    ledger_path = DATA_DIR / "portfolio_ledger.json"
    ledger = _load_json(ledger_path)

    # T+1 unlock if moving into a new trading date
    t1_changed = roll_t1_unlock(ledger, today_str)
    if t1_changed:
        _save_json(ledger_path, ledger)
        print(f"[morning] 已触发 T+1 解锁：last_trading_date -> {today_str}")

    bundle = fetch_all_market_bundle(config)
    quotes = bundle["quotes"]
    sector_bk0727 = bundle["sector_bk0727"]
    mas = bundle["mas"]

    snapshot = compute_portfolio_snapshot(ledger, quotes, config)
    matrix = build_monitoring_matrix(today_str, quotes, mas, sector_bk0727, ledger, config)
    strategy = generate_daily_strategy(
        today_str,
        quotes,
        mas,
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

    now_ts = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    daily_data = {
        "updated_at": now_ts,
        "trading_date": today_str,
        "session_phase": "早盘竞价策略",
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
    print(f"[morning] 已生成 {DATA_DIR / 'daily_data.json'} (总资产={snapshot['total_assets']:.2f}, 仓位={snapshot['position_ratio_pct']:.2f}%)")

    if bundle["errors"]:
        print("[morning] 警告：", "; ".join(bundle["errors"]))

    sync_res = git_commit_and_push(
        ROOT_DIR,
        message=f"chore(morning): {today_str} 09:25 竞价与策略更新",
        files=["data/daily_data.json", "data/portfolio_ledger.json", "data/bundle.js"],
        push=not args.no_push,
    )
    print(f"[morning] Git同步: {sync_res['detail']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
