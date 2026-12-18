#!/usr/bin/env python3
"""Strategy Engine for 「医药二号」: enforces T+1, 70% cap, dumbbell pool, and point matrix."""
from __future__ import annotations

import datetime
import math
from typing import Any, Dict, List, Optional

from portfolio_math import compute_portfolio_snapshot
from tdx_engine import evaluate_stock_tdx


def _pct_diff(price: float, ref: Optional[float]) -> Optional[float]:
    if not ref or ref <= 0 or price <= 0:
        return None
    return round((price - ref) / ref * 100.0, 2)


def _calc_lots(budget: float, price: float, plan_shares: int) -> int:
    if price <= 0 or budget < price * 100:
        return 0
    affordable = int(math.floor(budget / (price * 100.0))) * 100
    return min(plan_shares, affordable)


def _countdown_days(target_date: str, today_date: str) -> int:
    d1 = datetime.date.fromisoformat(target_date)
    d0 = datetime.date.fromisoformat(today_date)
    return (d1 - d0).days


def build_monitoring_matrix(
    today_date: str,
    quotes: Dict[str, Dict[str, Any]],
    mas: Dict[str, Dict[str, Optional[float]]],
    sector_bk0727: Dict[str, Any],
    ledger: Dict[str, Any],
    config: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """Build Module C call auction & live monitoring matrix for 5 core stocks + thermometers."""
    rows: List[Dict[str, Any]] = []
    stocks_cfg = config.get("stocks", {})
    tdx_map = ledger.get("tdx_indicators", {})

    holdings = ledger.get("holdings", {})

    for code, meta in stocks_cfg.items():
        q = quotes.get(code, {})
        ma = mas.get(code, {})
        tdx = tdx_map.get(code, {})
        price = float(q.get("price") or ma.get("last_close") or 0.0)
        is_held = code in holdings and int(holdings[code].get("total_shares", 0)) > 0
        tdx_eval = evaluate_stock_tdx(code, price, meta, tdx, today_date, is_held=is_held)
        sup_low = float(meta.get("support_low", 0.0))
        sup_high = float(meta.get("support_high", 0.0))
        res_low = meta.get("resist_low")
        res_high = meta.get("resist_high")
        ex_date = meta.get("ex_dividend_date")

        # Deviation vs target support upper bound
        target_ref = sup_high
        dev_support = _pct_diff(price, target_ref)
        dev_resist = _pct_diff(price, float(res_low)) if res_low else None

        badge = "区间观察"
        badge_tone = "neutral"
        if ex_date and today_date < ex_date:
            badge = "除权前避税禁买"
            badge_tone = "danger"
        elif ex_date and today_date == ex_date:
            badge = "今日除权·看贴权"
            badge_tone = "warning"
        elif tdx_eval["light"] == "red":
            badge = "🔴 纪律禁买"
            badge_tone = "danger"
        elif sup_low <= price <= sup_high:
            badge = "🟢 踩支撑可狙击" if tdx_eval["light"] == "green" else "踩支撑待观察"
            badge_tone = "positive"
        elif res_low and price >= float(res_low):
            badge = "逼近压力区"
            badge_tone = "warning"
        elif price < sup_low and sup_low > 0:
            badge = "跌破支撑防急杀"
            badge_tone = "warning"

        rows.append(
            {
                "code": code,
                "name": meta["name"],
                "role_label": meta["role_label"],
                "tradable": True,
                "price": round(price, 2),
                "prev_close": q.get("prev_close", 0.0),
                "chg_pct": q.get("chg_pct", 0.0),
                "amount_wan": q.get("amount_wan", 0.0),
                "vol_ratio": q.get("vol_ratio", 0.0),
                "turnover_pct": q.get("turnover_pct", 0.0),
                "support_zone": f"{sup_low:.2f}-{sup_high:.2f}",
                "resist_zone": f"{res_low:.2f}-{res_high:.2f}" if res_low and res_high else "-",
                "dev_support_pct": dev_support,
                "dev_resist_pct": dev_resist,
                "cost_bias_pct": tdx_eval["zhuoyao"]["cost_bias_pct"],
                "light": tdx_eval["light"],
                "light_badge": tdx_eval["light_badge"],
                "ma5": ma.get("ma5"),
                "ma10": ma.get("ma10"),
                "ma20": ma.get("ma20"),
                "ma60": ma.get("ma60"),
                "badge": badge,
                "badge_tone": badge_tone,
            }
        )

    # Add thermometers (monitor-only)
    for t in config.get("thermometers", []):
        code = t["code"]
        if t.get("source") == "eastmoney":
            q = sector_bk0727
        else:
            q = quotes.get(code, {})
        rows.append(
            {
                "code": code,
                "name": t["name"],
                "role_label": t["role_label"],
                "tradable": False,
                "price": q.get("price", 0.0),
                "prev_close": q.get("prev_close", 0.0),
                "chg_pct": q.get("chg_pct", 0.0),
                "amount_wan": q.get("amount_wan", 0.0),
                "vol_ratio": q.get("vol_ratio", 0.0),
                "turnover_pct": q.get("turnover_pct", 0.0),
                "support_zone": "-",
                "resist_zone": "-",
                "dev_support_pct": None,
                "dev_resist_pct": None,
                "ma5": None,
                "ma10": None,
                "ma20": None,
                "ma60": None,
                "badge": "仅温度计·禁买" if code != "000001" else "基准锚点",
                "badge_tone": "muted",
            }
        )
    return rows


def generate_daily_strategy(
    today_date: str,
    quotes: Dict[str, Dict[str, Any]],
    mas: Dict[str, Dict[str, Optional[float]]],
    global_info: Dict[str, Any],
    sector_bk0727: Dict[str, Any],
    ledger: Dict[str, Any],
    config: Dict[str, Any],
    news: List[Dict[str, Any]],
    announcements: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Generate Module E structured directives strictly complying with iron laws."""
    snap = compute_portfolio_snapshot(ledger, quotes, config)
    safe_budget = snap["safe_buy_budget"]
    holdings = ledger.get("holdings", {})
    stocks_cfg = config.get("stocks", {})
    tdx_map = ledger.get("tdx_indicators", {})
    sentiment = global_info.get("sentiment", {})

    # Pre-compute TDX three-indicator resonance assessments for all 5 core stocks
    tdx_assessments: Dict[str, Dict[str, Any]] = {}
    for code, meta in stocks_cfg.items():
        q = quotes.get(code, {})
        ma = mas.get(code, {})
        h = holdings.get(code, {})
        is_held = int(h.get("total_shares", 0)) > 0
        px = float(q.get("price") or h.get("last_price") or ma.get("last_close") or 0.0)
        tdx_assessments[code] = evaluate_stock_tdx(
            code=code,
            price=px,
            meta=meta,
            tdx_raw=tdx_map.get(code, {}),
            today_date=today_date,
            is_held=is_held,
        )

    # 1. Pharma Core: 九洲药业 (603456)
    jz_meta = stocks_cfg["603456"]
    jz_q = quotes.get("603456", {})
    jz_ma = mas.get("603456", {})
    jz_tdx = tdx_map.get("603456", {})
    jz_eval = tdx_assessments["603456"]
    jz_hold = holdings.get("603456", {})
    jz_price = float(jz_q.get("price") or jz_hold.get("last_price") or 15.62)
    jz_chg = float(jz_q.get("chg_pct", 0.0))
    jz_turn = float(jz_q.get("turnover_pct", 0.0))
    jz_total = int(jz_hold.get("total_shares", 0))
    jz_sellable = int(jz_hold.get("sellable_shares", 0))
    t_shares = min(int(jz_meta.get("t_shares", 300)), jz_sellable)

    jz_sup_low = float(jz_meta.get("support_low", 15.95))
    jz_sup_high = float(jz_meta.get("support_high", 16.05))
    jz_res_low = float(jz_meta.get("resist_low", 16.41))
    jz_res_high = float(jz_meta.get("resist_high", 16.80))
    jz_sup_break = round(jz_sup_low - 0.02, 2)
    jz_main_cost = float(jz_tdx.get("main_cost") or jz_res_low)
    jz_ma20_ref = float(jz_ma.get("ma20") or jz_sup_high)
    jz_ma60_ref = float(jz_ma.get("ma60") or jz_res_high)

    pharma_actions: List[str] = []
    if jz_eval["light"] == "red":
        pharma_status = "🔴 红灯 · 纪律禁买/高抛观察"
        pharma_tone = "danger"
        pharma_actions.append(f"触发红灯禁买：{'；'.join(jz_eval['red_triggers'])}。")
        pharma_actions.append("管住手严禁追高加仓；若持有老仓可逢冲高滞涨做差价落袋。")
    elif jz_total == 0:
        pharma_status = "空仓观察"
        pharma_tone = "neutral"
        pharma_actions.append(
            f"当前未持仓，若10:00后缩量回踩 {jz_sup_low:.2f}-{jz_sup_high:.2f} 元企稳，可按底仓计划低吸。"
        )
    else:
        bias_txt = (
            f"成本乖离 {jz_eval['zhuoyao']['cost_bias_pct']:+.2f}%（{jz_eval['zhuoyao']['cushion_label']}）"
            if jz_eval["zhuoyao"]["cost_bias_pct"] is not None
            else ""
        )
        if jz_sellable < 100:
            pharma_status = "T+1锁定中"
            pharma_tone = "warning"
            pharma_actions.append(f"当前持有 {jz_total} 股但可用老仓为 {jz_sellable} 股（T+1锁定），今日严禁卖出或做T。")
        elif jz_price >= jz_res_low:
            pharma_status = "冲刺压力区·盯换手"
            pharma_tone = "positive"
            pharma_actions.append(
                f"现价 {jz_price:.2f} 元逼近/站上 {jz_res_low:.2f}-{jz_res_high:.2f} 核心阻力（主力成本 {jz_main_cost:.2f} + MA60 {jz_ma60_ref:.2f}），{bias_txt}。"
            )
            pharma_actions.append(
                f"核心判断：若盘中放量（换手 >= {jz_meta['breakout_turnover_min']}%）有效站稳 {jz_res_low:.2f}，则 {jz_sellable} 股锁仓吃主升；若缩量冲高滞涨，可提前挂 {jz_res_low:.2f}-{jz_res_high:.2f} 元卖 {t_shares} 股老仓高抛做差价。"
            )
        elif jz_price <= jz_sup_high + 0.05:
            pharma_status = "踩支撑·准备日内正T"
            pharma_tone = "positive"
            can_t_shares = _calc_lots(safe_budget, jz_price, t_shares)
            if can_t_shares >= 100:
                target_sell = round(max(jz_price + 0.25, jz_sup_high + 0.15), 2)
                pharma_actions.append(
                    f"竞价/现价 {jz_price:.2f} 元（{jz_chg:+.2f}%）回落至 {jz_sup_low:.2f}-{jz_sup_high:.2f} 强支撑带（MA20={jz_ma20_ref:.2f}），{bias_txt}。"
                )
                pharma_actions.append(
                    f"执行剧本：09:30-10:00 管住手只看承接；10:00 后缩量止跌未放量破位 {jz_sup_break:.2f}，可用 {can_t_shares} 股机动正T（预算约 {can_t_shares*jz_price:.0f} 元）。买入成交后立即提前挂卖 {can_t_shares} 股老仓于 {target_sell:.2f}-{jz_res_low:.2f} 元抢占时间优先队列！"
                )
            else:
                pharma_actions.append(f"现价踩支撑但距{int(snap['max_position_pct'])}%红线预算仅 {safe_budget:.0f} 元，不足以买入100股正T，持仓 {jz_total} 股不动。")
        else:
            pharma_status = "中枢震荡·耐心盯盘"
            pharma_tone = "neutral"
            pharma_actions.append(
                f"现价 {jz_price:.2f} 元位于 {jz_sup_high:.2f}-{jz_res_low:.2f} 箱体中枢（飞龙 {jz_eval['feilong']['zone']} · {jz_eval['kongpan']['status']} · {bias_txt}）。"
            )
            pharma_actions.append(
                f"双向预案：急杀回踩 {jz_sup_low:.2f}-{jz_sup_high:.2f} 且 10:00 后缩量止跌，复刻 {t_shares} 股正T；无坑则持 {jz_total} 股老仓锁仓，拉升至 {jz_res_low:.2f}+ 盯换手。"
            )

    # 2. Dividend Defense Pair (严格二选一: 601939 vs 600901)
    ccb_held = "601939" in holdings and holdings["601939"].get("total_shares", 0) > 0
    js_held = "600901" in holdings and holdings["600901"].get("total_shares", 0) > 0

    def _eval_dividend(code: str, sibling_held: bool) -> Dict[str, Any]:
        meta = stocks_cfg[code]
        q = quotes.get(code, {})
        ma = mas.get(code, {})
        tdx_eval = tdx_assessments[code]
        price = float(q.get("price") or ma.get("last_close") or 0.0)
        ex_date = meta.get("ex_dividend_date")
        sup_low, sup_high = float(meta["support_low"]), float(meta["support_high"])
        plan_shares = int(meta["plan_shares"])
        max_b = min(float(meta["budget_max"]), safe_budget)
        rec_shares = _calc_lots(max_b, price, plan_shares)

        if sibling_held:
            return {
                "code": code,
                "name": meta["name"],
                "price": price,
                "chg_pct": q.get("chg_pct", 0.0),
                "decision": "锁定观望（红利二选一已持仓另一只）",
                "tone": "muted",
                "rec_shares": 0,
                "est_amount": 0.0,
                "detail": "严守「红利防守严格二选一，绝不同时买两只」铁律。",
                "score": -999,
                "tdx_assessment": tdx_eval,
            }
        if code in holdings and holdings[code].get("total_shares", 0) > 0:
            return {
                "code": code,
                "name": meta["name"],
                "price": price,
                "chg_pct": q.get("chg_pct", 0.0),
                "decision": f"已持仓 {holdings[code]['total_shares']} 股·防守持有",
                "tone": "positive",
                "rec_shares": 0,
                "est_amount": 0.0,
                "detail": f"可用老仓 {holdings[code].get('sellable_shares',0)} 股，发挥高股息压舱石作用。",
                "score": 100,
                "tdx_assessment": tdx_eval,
            }
        if ex_date and today_date < ex_date:
            return {
                "code": code,
                "name": meta["name"],
                "price": price,
                "chg_pct": q.get("chg_pct", 0.0),
                "decision": f"禁买（{ex_date} 除权前避红利税陷阱）",
                "tone": "danger",
                "rec_shares": 0,
                "est_amount": 0.0,
                "detail": meta["note"],
                "score": -100,
                "tdx_assessment": tdx_eval,
            }
        if tdx_eval["light"] == "red":
            return {
                "code": code,
                "name": meta["name"],
                "price": price,
                "chg_pct": q.get("chg_pct", 0.0),
                "decision": "管住手，严禁追高（红灯一票否决）",
                "tone": "danger",
                "rec_shares": 0,
                "est_amount": 0.0,
                "detail": f"触发红灯：{'；'.join(tdx_eval['red_triggers'])}。死守回踩 {sup_low:.2f}-{sup_high:.2f}（MA10={ma.get('ma10') or '-'} / MA20={ma.get('ma20') or '-'}）。",
                "score": -50 + tdx_eval["resonance_score"],
                "tdx_assessment": tdx_eval,
            }
        if price > 0 and sup_low <= price <= sup_high:
            return {
                "code": code,
                "name": meta["name"],
                "price": price,
                "chg_pct": q.get("chg_pct", 0.0),
                "decision": f"进入狙击区 · 10:00后可低吸 {rec_shares} 股" if rec_shares >= 100 else "进入狙击区但预算不足",
                "tone": "positive" if rec_shares >= 100 else "warning",
                "rec_shares": rec_shares,
                "est_amount": round(rec_shares * price, 2),
                "detail": f"现价 {price:.2f} 落入 {sup_low:.2f}-{sup_high:.2f} 狙击区；若10:00后缩量企稳且未破支撑，占用预算约 {rec_shares*price:.0f} 元。",
                "score": 80 + tdx_eval["resonance_score"] * 0.2,
                "tdx_assessment": tdx_eval,
            }
        if price > sup_high:
            over_pct = _pct_diff(price, sup_high) or 0.0
            return {
                "code": code,
                "name": meta["name"],
                "price": price,
                "chg_pct": q.get("chg_pct", 0.0),
                "decision": f"高出狙击区 +{over_pct:.2f}% · 严禁追高",
                "tone": "warning",
                "rec_shares": 0,
                "est_amount": 0.0,
                "detail": f"死守回踩 {sup_low:.2f}-{sup_high:.2f}（MA10={ma.get('ma10') or '-'} / MA20={ma.get('ma20') or '-'}），不到位空仓等。",
                "score": 40 - over_pct + tdx_eval["resonance_score"] * 0.2,
                "tdx_assessment": tdx_eval,
            }
        return {
            "code": code,
            "name": meta["name"],
            "price": price,
            "chg_pct": q.get("chg_pct", 0.0),
            "decision": "贴权深蹲·观察承接",
            "tone": "warning",
            "rec_shares": rec_shares,
            "est_amount": round(rec_shares * price, 2),
            "detail": f"低于 {sup_low:.2f} 下沿，10:00 后确认止跌再评估建仓 {rec_shares} 股，谨防放量破位。",
            "score": 60 + tdx_eval["resonance_score"] * 0.2,
            "tdx_assessment": tdx_eval,
        }

    ccb_eval = _eval_dividend("601939", js_held)
    js_eval = _eval_dividend("600901", ccb_held)
    # Pick primary recommendation if neither held
    if not ccb_held and not js_held:
        div_winner = "601939" if ccb_eval["score"] >= js_eval["score"] else "600901"
        div_headline = f"优先盯防 {stocks_cfg[div_winner]['name']}（{div_winner}），另一只自动锁定观望"
    elif ccb_held:
        div_winner = "601939"
        div_headline = "已选择 建设银行(601939)，江苏金租永久锁定观望"
    else:
        div_winner = "600901"
        div_headline = "已选择 江苏金租(600901)，建设银行永久锁定观望"

    # 3. Consumer / Tactical Offense Pool (3-pick-1: 603027 千禾味业第一顺位 / 600258 首旅酒店备选 / 600821 金开新能第三候补)
    consumer_codes = [
        c
        for c, m in sorted(stocks_cfg.items(), key=lambda kv: int(kv[1].get("priority", 99)))
        if m.get("pair_group") == "consumer"
    ]
    held_consumers = [c for c in consumer_codes if c in holdings and holdings[c].get("total_shares", 0) > 0]

    def _eval_consumer(code: str) -> Dict[str, Any]:
        meta = stocks_cfg[code]
        q = quotes.get(code, {})
        ma = mas.get(code, {})
        tdx_eval = tdx_assessments[code]
        price = float(q.get("price") or ma.get("last_close") or 0.0)
        sup_low, sup_high = float(meta["support_low"]), float(meta["support_high"])
        no_chase = float(meta.get("no_chase_above", sup_high))
        plan_shares = int(meta["plan_shares"])
        max_b = min(float(meta["budget_max"]), safe_budget)
        rec_shares = _calc_lots(max_b, price, plan_shares)
        prio = int(meta.get("priority", 99))
        priority_tag = "第一顺位" if prio == 1 else ("备选" if prio == 2 else f"第{prio}候补")
        sibling_held = any(hc != code for hc in held_consumers)

        if sibling_held:
            return {
                "code": code,
                "name": meta["name"],
                "priority_tag": priority_tag,
                "price": price,
                "chg_pct": q.get("chg_pct", 0.0),
                "decision": "锁定观望（候补多选一已持仓另一只）",
                "tone": "muted",
                "rec_shares": 0,
                "detail": "避免进攻候补仓位分散，集中火力。",
                "tdx_assessment": tdx_eval,
            }
        if code in holdings and holdings[code].get("total_shares", 0) > 0:
            return {
                "code": code,
                "name": meta["name"],
                "priority_tag": priority_tag,
                "price": price,
                "chg_pct": q.get("chg_pct", 0.0),
                "decision": f"已持仓 {holdings[code]['total_shares']} 股",
                "tone": "positive",
                "rec_shares": 0,
                "detail": f"可用老仓 {holdings[code].get('sellable_shares',0)} 股。",
                "tdx_assessment": tdx_eval,
            }
        if price > no_chase:
            over_pct = _pct_diff(price, no_chase) or 0.0
            detail_msg = meta.get("custom_playbook") or (
                f"现价 {price:.2f} 高于狙击上限 {no_chase:.2f}（偏离 +{over_pct:.2f}%），绝不追高接飞刀！"
            )
            return {
                "code": code,
                "name": meta["name"],
                "priority_tag": priority_tag,
                "price": price,
                "chg_pct": q.get("chg_pct", 0.0),
                "decision": "严禁追高，继续空仓熬买点",
                "tone": "danger",
                "rec_shares": 0,
                "detail": detail_msg,
                "tdx_assessment": tdx_eval,
            }
        if tdx_eval["light"] == "red":
            return {
                "code": code,
                "name": meta["name"],
                "priority_tag": priority_tag,
                "price": price,
                "chg_pct": q.get("chg_pct", 0.0),
                "decision": "管住手，严禁追高（红灯一票否决）",
                "tone": "danger",
                "rec_shares": 0,
                "detail": f"触发红灯：{'；'.join(tdx_eval['red_triggers'])}。",
                "tdx_assessment": tdx_eval,
            }
        if sup_low <= price <= sup_high:
            return {
                "code": code,
                "name": meta["name"],
                "priority_tag": priority_tag,
                "price": price,
                "chg_pct": q.get("chg_pct", 0.0),
                "decision": f"进入狙击区 · 建议低吸 {rec_shares} 股" if rec_shares >= 100 else "进入狙击区但预算不足",
                "tone": "positive" if rec_shares >= 100 else "warning",
                "rec_shares": rec_shares,
                "detail": f"落入 {sup_low:.2f}-{sup_high:.2f} 黄金坑，等待 10:00 后缩量止跌或 14:30 尾盘分批低吸（约 {rec_shares*price:.0f} 元）。",
                "tdx_assessment": tdx_eval,
            }
        return {
            "code": code,
            "name": meta["name"],
            "priority_tag": priority_tag,
            "price": price,
            "chg_pct": q.get("chg_pct", 0.0),
            "decision": "跌破下沿·观察企稳",
            "tone": "warning",
            "rec_shares": rec_shares,
            "detail": f"现价 {price:.2f} 低于 {sup_low:.2f}，确认止跌不放量杀跌再低吸。",
            "tdx_assessment": tdx_eval,
        }

    consumer_candidates = [_eval_consumer(c) for c in consumer_codes]

    # Event countdowns
    events_out: List[Dict[str, Any]] = []
    for ev in config.get("events", []):
        days_left = _countdown_days(ev["date"], today_date)
        events_out.append(
            {
                "date": ev["date"],
                "title": ev["title"],
                "detail": ev["detail"],
                "code": ev.get("code", ""),
                "days_left": days_left,
                "status": "今日" if days_left == 0 else (f"还有 {days_left} 天" if days_left > 0 else f"已过去 {abs(days_left)} 天"),
            }
        )

    return {
        "date": today_date,
        "global_tone": sentiment.get("tone", "neutral"),
        "tdx_assessments": tdx_assessments,
        "pharma": {
            "code": "603456",
            "name": "九洲药业",
            "shares": jz_total,
            "sellable_shares": jz_sellable,
            "price": round(jz_price, 2),
            "chg_pct": jz_chg,
            "turnover_pct": jz_turn,
            "status": pharma_status,
            "tone": pharma_tone,
            "actions": pharma_actions,
            "tdx_assessment": jz_eval,
        },
        "dividend": {
            "headline": div_headline,
            "preferred": div_winner,
            "candidates": [ccb_eval, js_eval],
        },
        "consumer": {
            "candidates": consumer_candidates,
        },
        "events": events_out,
        "discipline_bar": [
            f"当日安全可用预算上限：{safe_budget:,.2f} 元（距 {int(snap['max_position_pct'])}% 总仓位红线 {snap['max_mv_allowed']:,.2f} 元，当前仓位 {snap['position_ratio_pct']:.2f}%；单只标的过夜上限建议 30%-35%）",
            "09:30–10:00 管住手只看不买：规避早盘情绪冲高与假反抽锁死 T+1，低吸确认放在 10:00 后缩量止跌或 14:30 尾盘",
            f"严格遵循 A 股 T+1 铁律：当日买入筹码不可卖出；当前九洲药业可卖老仓 {jz_sellable} 股，池外标的严禁乱追高",
        ],
        "news_highlights": news[:6],
        "announcements": announcements[:6],
    }
