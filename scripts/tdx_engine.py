#!/usr/bin/env python3
"""TDX Three-Core Indicator Rule Engine & Pluggable Formula Interface.

Covers:
1. 《飞龙在天S》: 波 / 段 / 红色 S 信号
2. 《主力控盘监控》: 控盘度 / 控盘程度 / 变化趋势 / 连续下滑天数 / 盘中分时归零
3. 《主力捉妖》: 游资 / 散户 / 阶段成本安全垫乖离率
And outputs the 3-color tactical traffic light (🟢绿灯 / 🟡黄灯 / 🔴红灯).
"""
from __future__ import annotations

from typing import Any, Callable, Dict, List, Optional


# Pluggable registry for future Python implementations converted from TDX formula source code.
FormulaCalculator = Callable[[str, List[Dict[str, Any]]], Dict[str, Any]]
TDX_FORMULA_CALCULATORS: Dict[str, FormulaCalculator] = {}


def register_formula_calculator(name: str, fn: FormulaCalculator) -> None:
    """Register a Python formula calculator (e.g. 'feilong', 'kongpan', 'zhuoyao')."""
    TDX_FORMULA_CALCULATORS[name] = fn


def compute_tdx_from_ohlcv(
    code: str,
    ohlcv_rows: Optional[List[Dict[str, Any]]] = None,
    manual_tdx: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Compute TDX indicator values via registered formula hooks, falling back to manual_tdx."""
    merged: Dict[str, Any] = dict(manual_tdx or {})
    if not ohlcv_rows or not TDX_FORMULA_CALCULATORS:
        merged["_source"] = "manual"
        return merged

    used_auto = False
    for _, calc_fn in TDX_FORMULA_CALCULATORS.items():
        computed = calc_fn(code, ohlcv_rows)
        if computed:
            merged.update(computed)
            used_auto = True
    merged["_source"] = "formula" if used_auto else "manual"
    return merged


def _to_float(val: Any) -> Optional[float]:
    if val is None or val == "":
        return None
    try:
        return float(val)
    except (ValueError, TypeError):
        return None


def evaluate_feilong(tdx: Dict[str, Any]) -> Dict[str, Any]:
    """Evaluate 《飞龙在天S》 trend direction and overbought/oversold zones."""
    bo = _to_float(tdx.get("feilong_bo"))
    duan = _to_float(tdx.get("feilong_duan"))
    s_signal = bool(tdx.get("feilong_s_signal", False))

    if bo is not None and duan is not None:
        is_bullish: Optional[bool] = bo >= duan
        direction = "多头金叉/上行" if is_bullish else "空头死叉/回调"
    else:
        is_bullish = None
        direction = "方向待录入"

    if s_signal or (bo is not None and bo > 85.0):
        zone = "极度超买/钝化预警区"
        veto_new_buy = True
        score = -50
        tone = "danger"
        advice = "触发新开仓一票否决，严禁追高，仅等回踩支撑带再评估"
    elif bo is None:
        zone = "待录入"
        veto_new_buy = False
        score = 0
        tone = "muted"
        advice = "待盘后录入《飞龙在天S》数值"
    elif bo <= 25.0:
        zone = "冰点超卖区"
        veto_new_buy = False
        score = 30 if is_bullish else 25
        tone = "positive"
        advice = "随时准备止跌反抽，配合支撑位重点关注低吸"
    elif bo <= 65.0:
        zone = "黄金进攻区"
        veto_new_buy = False
        score = 35 if is_bullish else 20
        tone = "positive"
        advice = "安全且有向上空间，金叉状态下给予高优先级进攻分" if is_bullish else "处于黄金区间但短线死叉，观察企稳"
    else:
        # 65 < bo <= 85
        zone = "强势拉升区"
        veto_new_buy = False
        score = 10
        tone = "warning"
        advice = "持股待涨或仅做已有仓位正T，谨慎新开重仓"

    return {
        "bo": bo,
        "duan": duan,
        "s_signal": s_signal,
        "is_bullish": is_bullish,
        "direction": direction,
        "zone": zone,
        "veto_new_buy": veto_new_buy,
        "score": score,
        "tone": tone,
        "advice": advice,
    }


def evaluate_kongpan(tdx: Dict[str, Any]) -> Dict[str, Any]:
    """Evaluate 《主力控盘监控》 mid-term lock depth and loosening warnings."""
    degree = _to_float(tdx.get("kongpan_degree"))
    level = _to_float(tdx.get("kongpan_level"))
    trend = str(tdx.get("kongpan_trend") or "flat").lower()
    decline_days = int(tdx.get("kongpan_decline_days") or 0)
    intraday_zero = bool(tdx.get("kongpan_intraday_zero", False))

    trend_label = {"rising": "上升", "flat": "走平", "shrinking": "萎缩"}.get(trend, "走平")
    is_deep_lock = degree is not None and degree >= 100.0 and level is not None and level >= 100.0

    # Loose warning: 3 consecutive decline days, level < 30, or intraday zeroing
    if decline_days >= 3 or (level is not None and level < 30.0) or intraday_zero:
        reasons: List[str] = []
        if decline_days >= 3:
            reasons.append(f"控盘程度连降{decline_days}日")
        if level is not None and level < 30.0:
            reasons.append(f"控盘程度跌破30({level:.1f})")
        if intraday_zero:
            reasons.append("盘中分时控盘归零")
        return {
            "degree": degree,
            "level": level,
            "trend": trend,
            "trend_label": trend_label,
            "decline_days": decline_days,
            "intraday_zero": intraday_zero,
            "status": "控盘松动预警",
            "label": f"主力撤手/派发风险（{'、'.join(reasons)}），禁止抄底接飞刀",
            "is_deep_lock": is_deep_lock,
            "is_steady": False,
            "is_loose": True,
            "score": -35,
            "tone": "danger",
        }

    if degree is None or level is None:
        return {
            "degree": degree,
            "level": level,
            "trend": trend,
            "trend_label": trend_label,
            "decline_days": decline_days,
            "intraday_zero": intraday_zero,
            "status": "待录入",
            "label": "待盘后录入《主力控盘监控》",
            "is_deep_lock": False,
            "is_steady": None,
            "is_loose": False,
            "score": 0,
            "tone": "muted",
        }

    if is_deep_lock:
        return {
            "degree": degree,
            "level": level,
            "trend": trend,
            "trend_label": trend_label,
            "decline_days": decline_days,
            "intraday_zero": intraday_zero,
            "status": "中线高度控盘",
            "label": "机构深锁仓，回踩均线不易深跌（提高底仓/防守权重）",
            "is_deep_lock": True,
            "is_steady": True,
            "is_loose": False,
            "score": 30,
            "tone": "positive",
        }

    if degree >= 100.0 and 50.0 <= level < 100.0 and trend in ("rising", "flat"):
        return {
            "degree": degree,
            "level": level,
            "trend": trend,
            "trend_label": trend_label,
            "decline_days": decline_days,
            "intraday_zero": intraday_zero,
            "status": "控盘企稳回升",
            "label": "主力蓄势，具备波段启动基础",
            "is_deep_lock": False,
            "is_steady": True,
            "is_loose": False,
            "score": 25,
            "tone": "positive",
        }

    steady_flag = level >= 50.0 and trend != "shrinking"
    return {
        "degree": degree,
        "level": level,
        "trend": trend,
        "trend_label": trend_label,
        "decline_days": decline_days,
        "intraday_zero": intraday_zero,
        "status": "控盘常规观察",
        "label": f"控盘度 {degree:.0f} / 控盘程度 {level:.1f}（{trend_label}）",
        "is_deep_lock": False,
        "is_steady": steady_flag,
        "is_loose": False,
        "score": 10 if steady_flag else 0,
        "tone": "neutral",
    }


def evaluate_zhuoyao(tdx: Dict[str, Any], price: float) -> Dict[str, Any]:
    """Evaluate 《主力捉妖》 capital direction and main-cost safety cushion."""
    hot = _to_float(tdx.get("zhuoyao_hot"))
    retail = _to_float(tdx.get("zhuoyao_retail"))
    main_cost = _to_float(tdx.get("main_cost"))

    if hot is not None and retail is not None:
        if hot > 0 and retail < 0:
            cap_status = "主力净控筹（健康）"
            capital_healthy: Optional[bool] = True
            capital_reversal = False
            cap_score = 20
            cap_tone = "positive"
        elif retail > 0 and hot < 0:
            cap_status = "散户接盘/主力兑现（警戒）"
            capital_healthy = False
            capital_reversal = True
            cap_score = -40
            cap_tone = "danger"
        else:
            cap_status = "资金博弈过渡"
            capital_healthy = None
            capital_reversal = False
            cap_score = 0
            cap_tone = "neutral"
    else:
        cap_status = "资金方向待录入"
        capital_healthy = None
        capital_reversal = False
        cap_score = 0
        cap_tone = "muted"

    cost_bias_pct: Optional[float] = None
    cost_veto = False
    cost_score = 0
    if main_cost and main_cost > 0 and price > 0:
        cost_bias_pct = round((price - main_cost) / main_cost * 100.0, 2)
        if cost_bias_pct <= 0.0:
            cushion_label = "极厚安全垫"
            cushion_detail = "现价压在主力成本下方，下杀空间有限，适合底仓持有或深坑正T"
            cushion_tone = "positive"
            cost_score = 25
        elif cost_bias_pct <= 5.0:
            cushion_label = "紧贴主力成本带"
            cushion_detail = "贴近主力成本，缩量回踩时性价比最高，允许按计划低吸"
            cushion_tone = "positive"
            cost_score = 20
        elif cost_bias_pct <= 10.0:
            cushion_label = "轻度偏离成本"
            cushion_detail = "有一定浮盈抛压，等待回踩均线再评估"
            cushion_tone = "warning"
            cost_score = 5
        else:
            cushion_label = "严重偏离主力老本(>15%)" if cost_bias_pct > 15.0 else "严重偏离主力老本(>10%)"
            cushion_detail = "获利盘兑现风险极大，强制禁止追高，仅等回踩10/20日线消化乖离"
            cushion_tone = "danger"
            cost_veto = True
            cost_score = -45
    else:
        cushion_label = "阶段成本待录入"
        cushion_detail = "暂无阶段成本基准"
        cushion_tone = "muted"

    return {
        "hot": hot,
        "retail": retail,
        "main_cost": main_cost,
        "cap_status": cap_status,
        "capital_healthy": capital_healthy,
        "capital_reversal": capital_reversal,
        "cap_tone": cap_tone,
        "cost_bias_pct": cost_bias_pct,
        "cushion_label": cushion_label,
        "cushion_detail": cushion_detail,
        "cushion_tone": cushion_tone,
        "cost_veto": cost_veto,
        "score": cap_score + cost_score,
    }


def evaluate_stock_tdx(
    code: str,
    price: float,
    meta: Dict[str, Any],
    tdx_raw: Dict[str, Any],
    today_date: str,
    is_held: bool = False,
    ohlcv_rows: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Synthesize the 3 TDX indicators + 09:25 price + pool levels into a 3-color tactical badge."""
    tdx = compute_tdx_from_ohlcv(code, ohlcv_rows=ohlcv_rows, manual_tdx=tdx_raw)
    feilong = evaluate_feilong(tdx)
    kongpan = evaluate_kongpan(tdx)
    zhuoyao = evaluate_zhuoyao(tdx, price)

    sup_low = float(meta.get("support_low", 0.0))
    sup_high = float(meta.get("support_high", 0.0))
    no_chase = meta.get("no_chase_above")
    ex_date = meta.get("ex_dividend_date")

    red_triggers: List[str] = []
    if feilong["veto_new_buy"]:
        if feilong["s_signal"]:
            red_triggers.append("《飞龙在天S》亮红色 S 信号")
        if feilong["bo"] is not None and feilong["bo"] > 85.0:
            red_triggers.append(f"《飞龙在天S》波值 {feilong['bo']:.2f} > 85 极度超买")
    if zhuoyao["cost_veto"]:
        red_triggers.append(f"成本乖离率 {zhuoyao['cost_bias_pct']:+.2f}% > +10%（严重偏离主力老本）")
    if zhuoyao["capital_reversal"]:
        red_triggers.append("《主力捉妖》散户接盘/游资转负")
    if kongpan["is_loose"]:
        red_triggers.append(kongpan["label"])
    if ex_date and today_date < str(ex_date):
        red_triggers.append(f"处于除权前避税禁买期（除权日 {ex_date}）")
    if not is_held and no_chase is not None and price > float(no_chase):
        red_triggers.append(f"09:25 现价 {price:.2f} 高于禁追上限 {float(no_chase):.2f}（偏离买点）")

    resonance_score = feilong["score"] + kongpan["score"] + zhuoyao["score"]
    near_support = sup_high > 0 and price > 0 and price <= sup_high + 0.12
    near_cost = zhuoyao["cost_bias_pct"] is not None and zhuoyao["cost_bias_pct"] <= 5.0

    if red_triggers:
        light = "red"
        light_badge = "🔴 红灯 · 纪律禁买区"
        light_action = "管住手，严禁追高"
        light_tone = "danger"
    elif (
        feilong["bo"] is not None
        and feilong["bo"] < 65.0
        and not feilong["s_signal"]
        and kongpan["is_steady"] is True
        and zhuoyao["capital_healthy"] is True
        and (near_cost or near_support)
    ):
        light = "green"
        light_badge = "🟢 绿灯 · 高性价比狙击/正T区"
        light_action = "三指标健康共振且贴近成本/支撑，10:00 后缩量止跌按计划执行"
        light_tone = "positive"
    else:
        light = "yellow"
        light_badge = "🟡 黄灯 · 持股观察/博弈差价区"
        light_action = "老仓持有 / 仅做高抛低吸正T / 新仓继续等待"
        light_tone = "warning"

    return {
        "code": code,
        "source": tdx.get("_source", "manual"),
        "updated_at": tdx.get("updated_at", "--"),
        "light": light,
        "light_badge": light_badge,
        "light_action": light_action,
        "light_tone": light_tone,
        "resonance_score": resonance_score,
        "red_triggers": red_triggers,
        "feilong": feilong,
        "kongpan": kongpan,
        "zhuoyao": zhuoyao,
    }
