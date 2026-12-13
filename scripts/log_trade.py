#!/usr/bin/env python3
"""Interactive 10-second Trade Logger, TDX Indicator Updater, Balance Calibrator & PIN Manager."""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import sys
from pathlib import Path
from typing import Any, Dict, Optional

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
DATA_DIR = ROOT_DIR / "data"
sys.path.insert(0, str(SCRIPT_DIR))

from bundle_writer import write_data_bundle
from git_sync import git_commit_and_push
from portfolio_math import apply_trade, recalculate_nav_metrics


def _load_json(path: Path) -> Dict[str, Any]:
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def _save_json(path: Path, data: Dict[str, Any]) -> None:
    with path.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")


def _prompt_float(label: str, default: Optional[float] = None) -> Optional[float]:
    suffix = f" [回车保留 {default}]" if default is not None else " [可回车跳过]"
    raw = input(f"{label}{suffix}: ").strip()
    if not raw:
        return default
    return float(raw)


def _select_stock(config: Dict[str, Any]) -> str:
    stocks = list(config["stocks"].values())
    print("\n选择核心标的:")
    for idx, s in enumerate(stocks, 1):
        print(f"  {idx}. {s['code']} {s['name']} ({s['role_label']})")
    raw = input("输入序号或6位代码: ").strip()
    if raw.isdigit() and 1 <= int(raw) <= len(stocks):
        return stocks[int(raw) - 1]["code"]
    if raw in config["stocks"]:
        return raw
    raise ValueError(f"无效标的选择: {raw}")


def _interactive_trade(ledger: Dict[str, Any], nav_history: Dict[str, Any], config: Dict[str, Any]) -> None:
    print("\n--- 10秒极速记账 ---")
    print("  1. 买入 (buy)")
    print("  2. 卖出 (sell)")
    print("  3. 日内正T (intraday_t：先买后卖老仓)")
    print("  4. 现金分红 (dividend)")
    print("  5. 银证转入 (transfer_in)")
    print("  6. 银证转出 (transfer_out)")
    op_map = {
        "1": "buy",
        "2": "sell",
        "3": "intraday_t",
        "4": "dividend",
        "5": "transfer_in",
        "6": "transfer_out",
    }
    choice = input("请选择操作 [1-6]: ").strip()
    trade_type = op_map.get(choice)
    if not trade_type:
        print("取消操作。")
        return

    today_str = input(f"交易日期 [默认 {datetime.date.today().isoformat()}]: ").strip() or datetime.date.today().isoformat()
    code = ""
    price = 0.0
    sell_price = 0.0
    shares = 0
    amount = 0.0
    actual_fee: Optional[float] = None
    strict = True

    if trade_type in ("buy", "sell", "intraday_t"):
        code = _select_stock(config)
        if trade_type == "intraday_t":
            price = float(input("低吸买入成交价: ").strip())
            sell_price = float(input("老仓卖出成交价: ").strip())
            shares = int(input("正T股数 (100整数倍): ").strip())
        else:
            price = float(input("成交均价: ").strip())
            shares = int(input("成交股数 (100整数倍): ").strip())
        fee_raw = input("实扣总费用（回车按万2.5+印花税自动计算）: ").strip()
        if fee_raw:
            actual_fee = float(fee_raw)
        disc_raw = input("是否严格执行策略纪律？[Y/n]: ").strip().lower()
        strict = disc_raw != "n"
    elif trade_type == "dividend":
        code = _select_stock(config)
        amount = float(input("到账红利净额(元): ").strip())
    else:
        amount = float(input("银证转账金额(元): ").strip())

    note = input("备注（可选，回车跳过）: ").strip()
    entry = apply_trade(
        ledger=ledger,
        config=config,
        trade_type=trade_type,
        trade_date=today_str,
        code=code,
        price=price,
        shares=shares,
        sell_price=sell_price,
        amount=amount,
        actual_fee=actual_fee,
        strict_discipline=strict,
        note=note,
    )
    recalculate_nav_metrics(nav_history, ledger)
    print(f"\n[成功] 已记录：{entry['date']} {entry['type_label']} {entry['name']} | 资金流 {entry['net_cash_flow']:+.2f} | 当前可用现金 {ledger['cash']:.2f}")


def _interactive_tdx(ledger: Dict[str, Any], config: Dict[str, Any]) -> None:
    print("\n--- 盘后 30 秒录入通达信自定义指标 ---")
    code = _select_stock(config)
    tdx_map = ledger.setdefault("tdx_indicators", {})
    cur = tdx_map.get(code, {})
    today_str = datetime.date.today().isoformat()

    prev_level = cur.get("kongpan_level")
    cur["updated_at"] = today_str
    cur["feilong_bo"] = _prompt_float("《飞龙在天S》波数值 (0-100)", cur.get("feilong_bo"))
    cur["feilong_duan"] = _prompt_float("《飞龙在天S》段数值 (0-100)", cur.get("feilong_duan"))
    s_default = "y" if cur.get("feilong_s_signal") else "N"
    s_raw = input(f"《飞龙在天S》是否出现红色 S 信号？[y/N, 当前 {s_default}]: ").strip().lower()
    if s_raw:
        cur["feilong_s_signal"] = s_raw == "y"
    else:
        cur["feilong_s_signal"] = bool(cur.get("feilong_s_signal", False))

    note1 = input(f"飞龙备注 [回车保留 '{cur.get('feilong_note', '')}']: ").strip()
    if note1:
        cur["feilong_note"] = note1

    new_level = _prompt_float("《主力控盘监控》控盘程度", cur.get("kongpan_level"))
    cur["kongpan_level"] = new_level
    cur["kongpan_degree"] = _prompt_float("《主力控盘监控》控盘度 (0-100)", cur.get("kongpan_degree"))

    suggested_trend = cur.get("kongpan_trend", "flat")
    if prev_level is not None and new_level is not None:
        if new_level > float(prev_level) + 0.5:
            suggested_trend = "rising"
        elif new_level < float(prev_level) - 0.5:
            suggested_trend = "shrinking"
        else:
            suggested_trend = "flat"
    trend_raw = input(f"控盘较前日变化趋势 (rising上升 / flat走平 / shrinking萎缩) [回车 {suggested_trend}]: ").strip().lower()
    trend = trend_raw if trend_raw in ("rising", "flat", "shrinking") else suggested_trend
    cur["kongpan_trend"] = trend
    if trend == "shrinking":
        cur["kongpan_decline_days"] = int(cur.get("kongpan_decline_days", 0)) + 1
    else:
        cur["kongpan_decline_days"] = 0

    z_default = "y" if cur.get("kongpan_intraday_zero") else "N"
    z_raw = input(f"盘中分时控盘是否归零(0.00)？[y/N, 当前 {z_default}]: ").strip().lower()
    if z_raw:
        cur["kongpan_intraday_zero"] = z_raw == "y"
    else:
        cur["kongpan_intraday_zero"] = bool(cur.get("kongpan_intraday_zero", False))

    note2 = input(f"控盘备注 [回车保留 '{cur.get('kongpan_note', '')}']: ").strip()
    if note2:
        cur["kongpan_note"] = note2

    cur["zhuoyao_hot"] = _prompt_float("《主力捉妖》游资数值", cur.get("zhuoyao_hot"))
    cur["zhuoyao_retail"] = _prompt_float("《主力捉妖》散户数值", cur.get("zhuoyao_retail"))
    cur["main_cost"] = _prompt_float("《主力捉妖》阶段成本(元)", cur.get("main_cost"))

    tdx_map[code] = cur
    print(f"[成功] 已更新 {config['stocks'][code]['name']}({code}) 通达信指标。")


def _calibrate_balance(ledger: Dict[str, Any], nav_history: Dict[str, Any], cash_val: Optional[float] = None) -> None:
    print(f"\n当前账面现金: {ledger['cash']:.2f} 元 | 起始总资产基数: {ledger['initial_total_assets']:.2f} 元")
    new_cash = cash_val if cash_val is not None else float(input("输入券商实际可用现金余额(元): ").strip())
    diff = round(new_cash - float(ledger["cash"]), 2)
    ledger["cash"] = round(new_cash, 2)
    if not ledger.get("trades"):
        # Before first trade on 12-14, optionally align T=0 baseline anchor
        ledger["initial_total_assets"] = round(float(ledger["initial_total_assets"]) + diff, 2)
        ledger["net_contributed_capital"] = ledger["initial_total_assets"]
        ledger["fund_total_shares"] = ledger["initial_total_assets"]
        for rec in nav_history.get("records", []):
            if rec.get("is_anchor"):
                rec["cash"] = ledger["cash"]
                rec["total_assets"] = ledger["initial_total_assets"]
                rec["fund_total_shares"] = ledger["fund_total_shares"]
                rec["position_ratio_pct"] = round(rec["market_value"] / rec["total_assets"] * 100.0, 2)
    print(f"[成功] 现金已校准为 {ledger['cash']:.2f} 元（差额 {diff:+.2f}）。")


def _update_pin(config: Dict[str, Any], new_pin: Optional[str] = None) -> None:
    pin = new_pin or input("输入新的网页访问口令 PIN（建议 4-8 位）: ").strip()
    if len(pin) < 4:
        raise ValueError("PIN 长度至少 4 位")
    config.setdefault("security", {})["pin_sha256"] = hashlib.sha256(pin.encode("utf-8")).hexdigest()
    config["security"]["pin_enabled"] = True
    config["security"]["pin_hint"] = "已自定义口令（SHA-256 校验）"
    print("[成功] 网页访问口令已更新（本地/云端均需同步推送生效）。")


def main() -> int:
    parser = argparse.ArgumentParser(description="医药二号 极简记账与指标录入工具")
    parser.add_argument("--tdx", action="store_true", help="直接进入通达信指标录入")
    parser.add_argument("--calibrate-cash", type=float, default=None, help="直接校准券商可用现金")
    parser.add_argument("--set-pin", default=None, help="直接设置新的网页访问 PIN 口令")
    parser.add_argument("--type", choices=["buy", "sell", "intraday_t", "dividend", "transfer_in", "transfer_out"], help="非交互模式：操作类型")
    parser.add_argument("--code", default="", help="非交互模式：股票代码")
    parser.add_argument("--price", type=float, default=0.0, help="非交互模式：成交价或正T买入价")
    parser.add_argument("--sell-price", type=float, default=0.0, help="非交互模式：正T卖出价")
    parser.add_argument("--shares", type=int, default=0, help="非交互模式：股数")
    parser.add_argument("--amount", type=float, default=0.0, help="非交互模式：分红或转账金额")
    parser.add_argument("--fee", type=float, default=None, help="非交互模式：实扣总费用")
    parser.add_argument("--date", default="", help="非交互模式：交易日期 YYYY-MM-DD")
    parser.add_argument("--non-strict", action="store_true", help="标记为偏离纪律")
    parser.add_argument("--note", default="", help="备注")
    parser.add_argument("--push", action="store_true", help="完成后自动 git push")
    parser.add_argument("--no-push", action="store_true", help="完成后不执行 git push")
    args = parser.parse_args()

    config_path = DATA_DIR / "config.json"
    ledger_path = DATA_DIR / "portfolio_ledger.json"
    nav_path = DATA_DIR / "nav_history.json"
    config = _load_json(config_path)
    ledger = _load_json(ledger_path)
    nav_history = _load_json(nav_path)

    modified_files = []
    if args.set_pin:
        _update_pin(config, args.set_pin)
        _save_json(config_path, config)
        modified_files.append("data/config.json")
    elif args.calibrate_cash is not None:
        _calibrate_balance(ledger, nav_history, args.calibrate_cash)
        _save_json(ledger_path, ledger)
        _save_json(nav_path, nav_history)
        modified_files.extend(["data/portfolio_ledger.json", "data/nav_history.json"])
    elif args.type:
        trade_date = args.date or datetime.date.today().isoformat()
        entry = apply_trade(
            ledger=ledger,
            config=config,
            trade_type=args.type,
            trade_date=trade_date,
            code=args.code,
            price=args.price,
            shares=args.shares,
            sell_price=args.sell_price,
            amount=args.amount,
            actual_fee=args.fee,
            strict_discipline=not args.non_strict,
            note=args.note,
        )
        recalculate_nav_metrics(nav_history, ledger)
        _save_json(ledger_path, ledger)
        _save_json(nav_path, nav_history)
        modified_files.extend(["data/portfolio_ledger.json", "data/nav_history.json"])
        print(f"[成功] {entry['date']} {entry['type_label']} {entry['name']} | 现金 {ledger['cash']:.2f}")
    elif args.tdx:
        _interactive_tdx(ledger, config)
        _save_json(ledger_path, ledger)
        modified_files.append("data/portfolio_ledger.json")
    else:
        print("=== 「医药二号」记账与指标控制台 ===")
        print("  1. 录入交易 / 日内正T / 分红 / 银证转账")
        print("  2. 盘后录入通达信指标（飞龙在天S / 主力控盘 / 捉妖）")
        print("  3. 校准券商实际可用现金（12-14 早盘微调）")
        print("  4. 修改网页访问口令 PIN")
        mode = input("请选择功能 [1-4]: ").strip()
        if mode == "1":
            _interactive_trade(ledger, nav_history, config)
            _save_json(ledger_path, ledger)
            _save_json(nav_path, nav_history)
            modified_files.extend(["data/portfolio_ledger.json", "data/nav_history.json"])
        elif mode == "2":
            _interactive_tdx(ledger, config)
            _save_json(ledger_path, ledger)
            modified_files.append("data/portfolio_ledger.json")
        elif mode == "3":
            _calibrate_balance(ledger, nav_history)
            _save_json(ledger_path, ledger)
            _save_json(nav_path, nav_history)
            modified_files.extend(["data/portfolio_ledger.json", "data/nav_history.json"])
        elif mode == "4":
            _update_pin(config)
            _save_json(config_path, config)
            modified_files.append("data/config.json")
        else:
            print("已退出。")
            return 0

    if modified_files:
        write_data_bundle(DATA_DIR)
        modified_files.append("data/bundle.js")

    do_push = args.push
    if not args.push and not args.no_push:
        ans = input("\n是否立即刷新本地看板并推送云端？[Y/n]: ").strip().lower()
        do_push = ans != "n"

    if do_push and modified_files:
        # Also run run_close/morning lightweight refresh if daily_data exists
        sync_res = git_commit_and_push(
            ROOT_DIR,
            message=f"chore(ledger): {datetime.datetime.now().strftime('%Y-%m-%d %H:%M')} 更新账本/指标",
            files=modified_files,
            push=True,
        )
        print(f"[Git] {sync_res['detail']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
