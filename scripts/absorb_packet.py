#!/usr/bin/env python3
"""Fixed Data Absorption Protocol for 【09:25 反重力竞价更新包】 and 【15:00 反重力盘后全量策略包】."""
from __future__ import annotations

import argparse
import datetime
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
DATA_DIR = ROOT_DIR / "data"
sys.path.insert(0, str(SCRIPT_DIR))

from bundle_writer import write_data_bundle
from git_sync import git_commit_and_push
from portfolio_math import roll_t1_unlock


def _parse_range_and_cond(segment: str) -> Tuple[float, float, str]:
    seg = segment.strip()
    m = re.search(r"(\d+(?:\.\d+)?)\s*[-–~]\s*(\d+(?:\.\d+)?)(.*)", seg)
    if not m:
        return 0.0, 0.0, seg
    low = float(m.group(1))
    high = float(m.group(2))
    cond = m.group(3).strip(" ：:|") or "按区间执行"
    return min(low, high), max(low, high), cond


def _stance_tone(stance: str) -> str:
    if any(k in stance for k in ("禁", "撤", "风险")):
        return "danger"
    if any(k in stance for k in ("守", "观望", "谨慎", "等")):
        return "warning"
    if any(k in stance for k in ("锁仓", "正T", "低吸", "进攻")):
        return "positive"
    return "neutral"


def _parse_event_line(ln: str, packet_date: str) -> Optional[Dict[str, Any]]:
    """Parse an event capsule line in pipe format or shorthand ('今日 千禾味业临时股东会')."""
    if "|" in ln:
        parts = [p.strip() for p in ln.split("|")]
        if len(parts) < 2:
            return None
        raw_date = parts[0]
        if "今日" in raw_date or "今天" in raw_date:
            ev_date = packet_date
        else:
            m_full = re.search(r"(\d{4}-\d{2}-\d{2})", raw_date)
            m_short = re.search(r"(\d{1,2})-(\d{1,2})", raw_date)
            if m_full:
                ev_date = m_full.group(1)
            elif m_short:
                ev_date = f"{packet_date[:4]}-{int(m_short.group(1)):02d}-{int(m_short.group(2)):02d}"
            else:
                ev_date = packet_date
        title = parts[1]
        detail = parts[2] if len(parts) > 2 else ""
        code_m = re.search(r"(\d{6})", parts[3]) if len(parts) > 3 else re.search(r"(\d{6})", title + detail)
        return {
            "date": ev_date,
            "title": title,
            "detail": detail,
            "code": code_m.group(1) if code_m else "",
        }

    # Shorthand: "今日 千禾味业临时股东会" or "2026-12-15 千禾味业临时股东会"
    ev_date = packet_date
    rest = ln.strip()
    m_full = re.match(r"^(\d{4}-\d{2}-\d{2})\s*(.*)$", rest)
    if m_full:
        ev_date = m_full.group(1)
        rest = m_full.group(2).strip()
    elif rest.startswith(("今日", "今天")):
        ev_date = packet_date
        rest = re.sub(r"^(?:今日|今天)\s*[:：]?\s*", "", rest).strip()
    if not rest:
        return None
    code_m = re.search(r"(\d{6})", rest)
    return {
        "date": ev_date,
        "title": rest,
        "detail": "",
        "code": code_m.group(1) if code_m else "",
    }


def absorb_packet_text(
    text: str,
    ledger: Dict[str, Any],
    default_date: Optional[str] = None,
    config: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Parse structured 09:25/15:00 packet text and apply updates to ledger (and optionally config) in place."""
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    packet_type = "morning_0925" if "09:25" in text else ("close_1500" if "15:00" in text else "custom")

    packet_date = default_date or datetime.date.today().isoformat()
    for ln in lines[:5]:
        m_date = re.search(r"(\d{4}-\d{2}-\d{2})", ln)
        if m_date:
            packet_date = m_date.group(1)
            break

    t1_unlocked = roll_t1_unlock(ledger, packet_date)

    section = ""
    updated_strategies: List[str] = []
    updated_watchlist: List[Dict[str, Any]] = []
    updated_tdx: List[str] = []
    updated_events: List[Dict[str, Any]] = []
    updated_social_security: Dict[str, Any] = {}
    cash_updated: Optional[float] = None

    for ln in lines:
        if ln.startswith("【") or re.match(r"^日期[:：]", ln):
            continue
        if ln.startswith("[") and ln.endswith("]"):
            section = ln.strip("[]").strip()
            continue

        if section == "账户校准":
            m_cash = re.search(r"可用现金[:：]\s*([0-9]+(?:\.[0-9]+)?)", ln)
            if m_cash:
                cash_updated = round(float(m_cash.group(1)), 2)
                ledger["cash"] = cash_updated
            m_sell = re.search(r"可卖老仓\s*(\d{6})[:：]\s*(\d+)", ln)
            if m_sell and m_sell.group(1) in ledger.get("holdings", {}):
                ledger["holdings"][m_sell.group(1)]["sellable_shares"] = int(m_sell.group(2))
            continue

        if section == "持仓策略":
            parts = [p.strip() for p in ln.split("|")]
            if len(parts) < 6:
                continue
            m_code = re.search(r"(\d{6})", parts[0])
            if not m_code:
                continue
            code = m_code.group(1)
            stance = parts[1]
            b_low, b_high, b_cond = _parse_range_and_cond(parts[2])
            s_low, s_high, s_cond = _parse_range_and_cond(parts[3])
            t_opp = parts[4]
            key_levels = parts[5]
            ledger.setdefault("holding_strategies", {})[code] = {
                "strategy_date": packet_date,
                "stance": stance,
                "stance_tone": _stance_tone(stance),
                "buy_t_low": b_low,
                "buy_t_high": b_high,
                "buy_t_cond": b_cond,
                "sell_t_low": s_low,
                "sell_t_high": s_high,
                "sell_t_cond": s_cond,
                "t_opportunity": t_opp,
                "key_levels": key_levels,
            }
            updated_strategies.append(code)
            continue

        if section == "观察个股":
            parts = [p.strip() for p in ln.split("|")]
            if len(parts) < 6:
                continue
            m_code = re.search(r"(\d{6})", parts[0])
            if not m_code:
                continue
            code = m_code.group(1)
            name = parts[1]
            role_tag = parts[2]
            b_low, b_high, _ = _parse_range_and_cond(parts[3])
            m_sh = re.search(r"(\d+)", parts[4])
            plan_shares = int(m_sh.group(1)) if m_sh else 100
            note = parts[5]
            updated_watchlist.append(
                {
                    "code": code,
                    "name": name,
                    "role_tag": role_tag,
                    "buy_low": b_low,
                    "buy_high": b_high,
                    "plan_shares": plan_shares,
                    "strategy_note": note,
                }
            )
            continue

        if section in ("事件提醒", "重要事件", "事件胶囊"):
            ev = _parse_event_line(ln, packet_date)
            if ev:
                updated_events.append(ev)
            continue

        if section in ("社保风向", "社保配置"):
            m_kv = re.match(r"^(周期|稳健底仓|新进增持|池内社保背书|池内背书|备注|注)[:：]\s*(.+)$", ln)
            if not m_kv:
                continue
            k, val = m_kv.group(1), m_kv.group(2).strip()
            if k == "周期":
                updated_social_security["period_badge"] = val
            elif k == "稳健底仓":
                if "|" in val:
                    b_label, b_detail = [p.strip() for p in val.split("|", 1)]
                    updated_social_security["base_label"] = b_label
                    updated_social_security["base_detail"] = b_detail
                else:
                    m_paren = re.match(r"^([^（(]+)[（(]([^）)]+)[）)]$", val)
                    if m_paren:
                        updated_social_security["base_label"] = m_paren.group(1).strip()
                        updated_social_security["base_detail"] = m_paren.group(2).strip()
                    else:
                        updated_social_security["base_label"] = val
            elif k == "新进增持":
                sectors = [s.strip() for s in re.split(r"[·、/,，]+", val) if s.strip()]
                if sectors:
                    updated_social_security["add_sectors"] = sectors
            elif k in ("池内社保背书", "池内背书"):
                updated_social_security["pool_endorse"] = val
            elif k in ("备注", "注"):
                updated_social_security["footnote"] = val if val.startswith("注") else f"注：{val}"
            continue

        if section == "通达信指标":
            # Format: 名称(代码): 飞龙 波44.46/段42.44 [S] | 控盘 77.82/100 [归零] | 捉妖 游资+33.34 散户-33.34 成本15.85
            m_head = re.search(r"(\d{6})", ln)
            if not m_head:
                continue
            code = m_head.group(1)
            cur = dict(ledger.setdefault("tdx_indicators", {}).get(code, {}))
            prev_lvl = cur.get("kongpan_level")
            cur["updated_at"] = packet_date

            m_fl = re.search(r"波\s*(-?\d+(?:\.\d+)?)\s*/\s*段\s*(-?\d+(?:\.\d+)?)", ln)
            if m_fl:
                cur["feilong_bo"] = float(m_fl.group(1))
                cur["feilong_duan"] = float(m_fl.group(2))
            cur["feilong_s_signal"] = bool(re.search(r"(?:红色\s*S|S信号|\bS\b)", ln))

            m_kp = re.search(r"控盘\s*(-?\d+(?:\.\d+)?)\s*/\s*(-?\d+(?:\.\d+)?)", ln)
            if m_kp:
                new_lvl = float(m_kp.group(1))
                cur["kongpan_level"] = new_lvl
                cur["kongpan_degree"] = float(m_kp.group(2))
                if prev_lvl is not None:
                    if new_lvl > float(prev_lvl) + 0.5:
                        cur["kongpan_trend"] = "rising"
                        cur["kongpan_decline_days"] = 0
                    elif new_lvl < float(prev_lvl) - 0.5:
                        cur["kongpan_trend"] = "shrinking"
                        cur["kongpan_decline_days"] = int(cur.get("kongpan_decline_days", 0)) + 1
                    else:
                        cur["kongpan_trend"] = "flat"
                        cur["kongpan_decline_days"] = 0
                cur["kongpan_intraday_zero"] = (new_lvl <= 0.0) or ("归零" in ln)

            m_hot = re.search(r"游资\s*([+-]?\d+(?:\.\d+)?)", ln)
            m_ret = re.search(r"散户\s*([+-]?\d+(?:\.\d+)?)", ln)
            m_cost = re.search(r"成本\s*(\d+(?:\.\d+)?)", ln)
            if m_hot:
                cur["zhuoyao_hot"] = float(m_hot.group(1))
            if m_ret:
                cur["zhuoyao_retail"] = float(m_ret.group(1))
            if m_cost:
                cur["main_cost"] = float(m_cost.group(1))

            ledger["tdx_indicators"][code] = cur
            updated_tdx.append(code)

    if updated_watchlist:
        ledger["watchlist"] = updated_watchlist
    if updated_events and config is not None:
        config["events"] = updated_events
    if updated_social_security and config is not None:
        config.setdefault("social_security", {}).update(updated_social_security)

    return {
        "packet_type": packet_type,
        "packet_date": packet_date,
        "t1_unlocked": t1_unlocked,
        "cash_updated": cash_updated,
        "updated_strategies": updated_strategies,
        "updated_watchlist_count": len(updated_watchlist),
        "updated_tdx": updated_tdx,
        "updated_events": updated_events,
        "updated_social_security": updated_social_security,
    }


def _sync_daily_events(daily_path: Path, events_cfg: List[Dict[str, Any]]) -> bool:
    """Update strategy.events inside daily_data.json if present so UI capsules refresh immediately."""
    if not daily_path.exists():
        return False
    with daily_path.open("r", encoding="utf-8") as f:
        daily = json.load(f)
    today_date = str(daily.get("trading_date") or datetime.date.today().isoformat())
    d0 = datetime.date.fromisoformat(today_date)
    events_out: List[Dict[str, Any]] = []
    for ev in events_cfg:
        d1 = datetime.date.fromisoformat(ev["date"])
        days_left = (d1 - d0).days
        events_out.append(
            {
                "date": ev["date"],
                "title": ev["title"],
                "detail": ev.get("detail", ""),
                "code": ev.get("code", ""),
                "days_left": days_left,
                "status": "今日" if days_left == 0 else (f"还有 {days_left} 天" if days_left > 0 else f"已过去 {abs(days_left)} 天"),
            }
        )
    daily.setdefault("strategy", {})["events"] = events_out
    with daily_path.open("w", encoding="utf-8") as f:
        json.dump(daily, f, ensure_ascii=False, indent=2)
        f.write("\n")
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description="吸收 09:25 / 15:00 固定格式策略数据包并更新账本")
    parser.add_argument("--file", default="", help="数据包文本路径（不填则从标准输入读取）")
    parser.add_argument("--date", default="", help="覆盖日期 YYYY-MM-DD")
    parser.add_argument("--no-push", action="store_true", help="仅本地落盘，不推送 GitHub")
    args = parser.parse_args()

    if args.file:
        text = Path(args.file).read_text(encoding="utf-8")
    else:
        text = sys.stdin.read()

    ledger_path = DATA_DIR / "portfolio_ledger.json"
    config_path = DATA_DIR / "config.json"
    daily_path = DATA_DIR / "daily_data.json"
    with ledger_path.open("r", encoding="utf-8") as f:
        ledger = json.load(f)
    with config_path.open("r", encoding="utf-8") as f:
        config = json.load(f)

    summary = absorb_packet_text(text, ledger, default_date=args.date or None, config=config)
    with ledger_path.open("w", encoding="utf-8") as f:
        json.dump(ledger, f, ensure_ascii=False, indent=2)
        f.write("\n")

    changed_files = ["data/portfolio_ledger.json", "data/bundle.js"]
    if summary["updated_events"] or summary["updated_social_security"]:
        with config_path.open("w", encoding="utf-8") as f:
            json.dump(config, f, ensure_ascii=False, indent=2)
            f.write("\n")
        changed_files.append("data/config.json")
    if summary["updated_events"]:
        if _sync_daily_events(daily_path, config.get("events", [])):
            changed_files.append("data/daily_data.json")

    write_data_bundle(DATA_DIR)
    print(
        f"[absorb] 已吸收 {summary['packet_type']} ({summary['packet_date']}) | "
        f"T+1解锁={summary['t1_unlocked']} | 持仓策略={summary['updated_strategies']} | "
        f"观察股={summary['updated_watchlist_count']} | TDX={summary['updated_tdx']} | "
        f"事件={len(summary['updated_events'])}"
    )

    if not args.no_push:
        sync_res = git_commit_and_push(
            ROOT_DIR,
            message=f"chore(packet): {summary['packet_date']} {summary['packet_type']} 策略包同步",
            files=changed_files,
            push=True,
        )
        print(f"[absorb] Git同步: {sync_res['detail']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
