#!/usr/bin/env python3
"""Feilong 2.0 standalone 100-point scoring engine with blacklist veto and hard caps."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple


def _norm_code(raw: Any) -> str:
    s = str(raw or "").strip()
    if "." in s:
        s = s.split(".")[0].strip()
    if s.isdigit():
        return s.zfill(6)
    return s


def load_blacklist_codes(data_dir: Optional[Path] = None) -> Tuple[Set[str], str]:
    """Load blacklisted 6-digit stock codes from data/blacklist.json (read-only) with config fallback."""
    if data_dir is None:
        return set(), "none"
    bl_path = data_dir / "blacklist.json"
    if bl_path.exists():
        with bl_path.open("r", encoding="utf-8") as f:
            bl = json.load(f)
        codes: Set[str] = set()
        stocks = bl.get("stocks") if isinstance(bl, dict) else bl
        if isinstance(stocks, dict):
            for k, v in stocks.items():
                if isinstance(v, dict) and v.get("code"):
                    codes.add(_norm_code(v["code"]))
                else:
                    codes.add(_norm_code(k))
        elif isinstance(stocks, list):
            for item in stocks:
                if isinstance(item, dict) and item.get("code"):
                    codes.add(_norm_code(item["code"]))
                elif isinstance(item, str):
                    codes.add(_norm_code(item))
        return {c for c in codes if c}, "blacklist.json"

    cfg_path = data_dir / "config.json"
    if cfg_path.exists():
        with cfg_path.open("r", encoding="utf-8") as f:
            cfg = json.load(f)
        codes = {
            _norm_code(e.get("code"))
            for e in (cfg.get("watchlist_rules", {}).get("excluded_examples") or [])
            if isinstance(e, dict) and e.get("blacklisted") and e.get("code")
        }
        return {c for c in codes if c}, "config_fallback"

    return set(), "none"


def score_feilong_candidate(
    item: Dict[str, Any],
    blacklist_codes: Optional[Any] = None,
) -> Dict[str, Any]:
    """Score a Feilong 2.0 candidate out of 100 with blacklist veto and hard-cap clauses."""
    merged: Dict[str, Any] = {}
    if isinstance(item.get("scoring_input"), dict):
        merged.update(item["scoring_input"])
    for k, v in item.items():
        if k != "scoring_input":
            merged.setdefault(k, v)

    code = _norm_code(item.get("code") or merged.get("code"))

    bl_set: Set[str] = set()
    if isinstance(blacklist_codes, set):
        bl_set = {_norm_code(c) for c in blacklist_codes}
    elif isinstance(blacklist_codes, (list, tuple)):
        bl_set = {_norm_code(c) for c in blacklist_codes}
    elif isinstance(blacklist_codes, dict):
        stocks = blacklist_codes.get("stocks", blacklist_codes)
        if isinstance(stocks, dict):
            bl_set = {_norm_code(k) for k in stocks.keys()}
        elif isinstance(stocks, list):
            bl_set = {
                _norm_code(x["code"] if isinstance(x, dict) else x)
                for x in stocks
                if x
            }

    if code and code in bl_set:
        return {
            "code": code,
            "score": 0,
            "raw_score": 0,
            "grade": "BLACKLIST",
            "grade_label": "🚫 黑名单一票否决",
            "tier_label": "🚫 黑名单一票否决",
            "caps_applied": ["BLACKLIST"],
            "breakdown": {"ctrl": 0, "flow": 0, "sector": 0, "board": 0, "fund": 0},
        }

    # 1. 筹码控盘 (30)
    day_ctrl = float(merged.get("day_ctrl", 0.0) or 0.0)
    min30_ctrl = float(merged.get("min30_ctrl", 0.0) or 0.0)
    min30_red_line = bool(merged.get("min30_red_line", min30_ctrl > 0))

    if day_ctrl >= 150:
        ctrl_day_pts = 20
    elif day_ctrl >= 100:
        ctrl_day_pts = 16
    elif day_ctrl >= 60:
        ctrl_day_pts = 10
    elif day_ctrl > 0:
        ctrl_day_pts = 4
    else:
        ctrl_day_pts = 0

    if not min30_red_line or min30_ctrl <= 0:
        ctrl_30_pts = 0
    elif min30_ctrl >= 120:
        ctrl_30_pts = 10
    elif min30_ctrl >= 80:
        ctrl_30_pts = 7
    else:
        ctrl_30_pts = 3
    ctrl_pts = ctrl_day_pts + ctrl_30_pts

    # 2. 换手资金 (25)
    turnover = float(merged.get("turnover", 0.0) or 0.0)
    day_hot = float(merged.get("day_hot", 0.0) or 0.0)

    if 3.0 <= turnover <= 10.0:
        to_pts = 15
    elif 10.0 < turnover <= 12.0:
        to_pts = 11
    elif (0.0 < turnover < 3.0) or (12.0 < turnover <= 15.0):
        to_pts = 6
    elif 15.0 < turnover <= 18.0:
        to_pts = 3
    else:
        to_pts = 0

    if day_hot >= 30.0:
        hot_pts = 10
    elif day_hot >= 1.0:
        hot_pts = 6
    else:
        hot_pts = 0
    flow_pts = to_pts + hot_pts

    # 3. 板块主线 (20)
    sector_tier = str(merged.get("sector_tier") or "").strip().lower()
    sector_score_raw = merged.get("sector_score")
    sector_score = float(sector_score_raw) if sector_score_raw is not None else None
    is_cb = (sector_tier == "circuit_breaker") or (sector_score is not None and sector_score < 50.0)
    if is_cb:
        sector_pts = 0
    elif sector_tier == "main" or (sector_score is not None and sector_score >= 70.0):
        sector_pts = 20
    else:
        sector_pts = 12

    # 4. 封板形态 (15)
    day_red_line = bool(merged.get("day_red_line", False))
    day_green_pierce = bool(merged.get("day_green_pierce", False))
    line_pts = 5 if day_red_line else (2 if day_green_pierce else 0)

    blast_count = int(merged.get("blast_count", 0) or 0)
    seal_ratio = float(merged.get("seal_ratio_pct", 0.0) or 0.0)
    if blast_count >= 4:
        seal_pts = 0
    elif blast_count in (2, 3):
        seal_pts = 4
    elif blast_count == 1 and seal_ratio >= 5.0:
        seal_pts = 7
    elif blast_count == 0 and seal_ratio >= 10.0:
        seal_pts = 10
    elif blast_count == 0 and seal_ratio >= 3.0:
        seal_pts = 8
    elif seal_ratio < 3.0:
        seal_pts = 3
    else:
        seal_pts = 3
    board_pts = line_pts + seal_pts

    # 5. 基本面仓位 (10)
    is_loss = bool(merged.get("is_loss", False))
    pe_raw = merged.get("pe")
    pe = float(pe_raw) if pe_raw is not None and pe_raw != "" else None
    if is_loss or pe is None or pe <= 0:
        pe_pts = 0
    elif pe < 50.0:
        pe_pts = 5
    else:
        pe_pts = 2

    has_risk_warning = bool(merged.get("has_risk_warning", False))
    warn_pts = 1 if has_risk_warning else 3

    one_lot_cost = float(merged.get("one_lot_cost", 0.0) or 0.0)
    lot_pts = 2 if one_lot_cost <= 3500.0 else 0
    fund_pts = pe_pts + warn_pts + lot_pts

    raw_score = ctrl_pts + flow_pts + sector_pts + board_pts + fund_pts

    # Hard caps
    caps_applied: List[str] = []
    cap_vals: List[int] = [raw_score]

    if day_ctrl < 100.0 or turnover > 12.0:
        caps_applied.append("day_ctrl<100_or_turnover>12")
        cap_vals.append(74)
    if one_lot_cost > 3500.0:
        caps_applied.append("one_lot_cost>3500")
        cap_vals.append(60)
    if is_cb:
        caps_applied.append("sector_circuit_breaker")
        cap_vals.append(55)
    mv_raw = merged.get("float_mv_yi")
    float_mv_yi = float(mv_raw) if mv_raw is not None and mv_raw != "" else None
    if is_loss and float_mv_yi is not None and float_mv_yi < 25.0:
        caps_applied.append("loss_microcap<25yi")
        cap_vals.append(50)

    final_score = min(cap_vals)

    if final_score >= 80:
        grade = "A"
        grade_label = f"🟢 A级·{final_score}分(达标可挂)"
        tier_label = "🟢 A级·达标可挂"
    elif final_score >= 65:
        grade = "B"
        grade_label = f"🟡 B级·{final_score}分(禁盲挂)"
        tier_label = "🟡 B级·盘中观察(禁盲挂)"
    else:
        grade = "C"
        grade_label = f"🔴 C级·{final_score}分(淘汰/情绪锚)"
        tier_label = "🔴 C级·淘汰/情绪锚"

    return {
        "code": code,
        "score": final_score,
        "raw_score": raw_score,
        "grade": grade,
        "grade_label": grade_label,
        "tier_label": tier_label,
        "caps_applied": caps_applied,
        "breakdown": {
            "ctrl": ctrl_pts,
            "flow": flow_pts,
            "sector": sector_pts,
            "board": board_pts,
            "fund": fund_pts,
        },
    }


def evaluate_ambush_candidates(
    config: Dict[str, Any],
    data_dir: Optional[Path] = None,
    strict_blacklist: bool = True,
) -> List[Dict[str, Any]]:
    """Evaluate overnight ambush candidates with blacklist hard gate and auto-scoring."""
    blacklist_codes, _source = load_blacklist_codes(data_dir)
    candidates = config.get("overnight_ambush_rules", {}).get("candidates") or []
    results: List[Dict[str, Any]] = []
    for c in candidates:
        if not isinstance(c, dict):
            continue
        code = _norm_code(c.get("code"))
        name = str(c.get("name") or code)
        if strict_blacklist and code in blacklist_codes:
            raise AssertionError(f"BLACKLIST HIT in overnight_ambush_rules.candidates: {name} ({code})")
        if isinstance(c.get("scoring_input"), dict):
            res = score_feilong_candidate(c, blacklist_codes=blacklist_codes)
            c["feilong_score"] = res["score"]
            if not c.get("grade"):
                c["grade"] = res["grade_label"]
            c["score_breakdown"] = res["breakdown"]
            c["caps_applied"] = res["caps_applied"]
            results.append(res)
    return results
