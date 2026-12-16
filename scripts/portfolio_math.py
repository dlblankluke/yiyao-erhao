#!/usr/bin/env python3
"""Portfolio accounting, T+1 enforcement, A-share fee math, and share-based NAV calculations."""
from __future__ import annotations

import datetime
from typing import Any, Dict, List, Optional


def calc_trade_fee(
    direction: str,
    amount: float,
    config: Dict[str, Any],
    code: str = "",
    actual_fee: Optional[float] = None,
) -> float:
    """Calculate A-share trading fee (commission min 5 RMB + sell stamp duty + SH transfer fee)."""
    if actual_fee is not None:
        return round(float(actual_fee), 2)
    rules = config.get("rules", {})
    comm_rate = float(rules.get("commission_rate", 0.00025))
    min_comm = float(rules.get("min_commission", 5.0))
    stamp_rate = float(rules.get("stamp_duty_rate", 0.0005))
    transfer_rate = float(rules.get("transfer_fee_rate", 0.00001))

    commission = max(min_comm, amount * comm_rate)
    stamp_duty = amount * stamp_rate if direction == "sell" else 0.0
    # SH stocks (60xxxx / 5xxxxx) pay transfer fee; also tiny in SZ since 2022.
    transfer_fee = amount * transfer_rate if str(code).startswith(("6", "5")) else 0.0
    return round(commission + stamp_duty + transfer_fee, 2)


def roll_t1_unlock(ledger: Dict[str, Any], current_date: str) -> bool:
    """Unlock bought_today_shares when moving to a strictly newer trading date (T+1)."""
    last_date = str(ledger.get("last_trading_date") or "")
    if last_date and current_date <= last_date:
        return False
    changed = False
    for holding in ledger.get("holdings", {}).values():
        total = int(holding.get("total_shares", 0))
        if int(holding.get("sellable_shares", 0)) != total or int(holding.get("bought_today_shares", 0)) != 0:
            holding["sellable_shares"] = total
            holding["bought_today_shares"] = 0
            changed = True
    ledger["last_trading_date"] = current_date
    return changed or (last_date != current_date)


def _current_total_assets(ledger: Dict[str, Any], price_overrides: Optional[Dict[str, float]] = None) -> float:
    mv = 0.0
    overrides = price_overrides or {}
    for code, h in ledger.get("holdings", {}).items():
        px = float(overrides.get(code, h.get("last_price", h.get("avg_cost", 0.0))))
        mv += int(h.get("total_shares", 0)) * px
    return round(float(ledger.get("cash", 0.0)) + mv, 2)


def compute_portfolio_snapshot(
    ledger: Dict[str, Any],
    quotes: Dict[str, Dict[str, Any]],
    config: Dict[str, Any],
) -> Dict[str, Any]:
    """Compute real-time valuation, 70% redline budget, and dumbbell bucket weights."""
    stocks_cfg = config.get("stocks", {})
    rules = config.get("rules", {})
    max_pos_ratio = float(rules.get("max_position_ratio", 0.70))
    warn_pos_ratio = float(rules.get("warn_position_ratio", 0.65))

    cash = round(float(ledger.get("cash", 0.0)), 2)
    holdings_view: List[Dict[str, Any]] = []
    buckets = {"pharma_core": 0.0, "dividend_defense": 0.0, "consumer_offense": 0.0, "tactical_short": 0.0}
    total_mv = 0.0

    for code, h in ledger.get("holdings", {}).items():
        shares = int(h.get("total_shares", 0))
        if shares <= 0:
            continue
        q = quotes.get(code, {})
        price = float(q.get("price") or h.get("last_price") or h.get("avg_cost") or 0.0)
        avg_cost = float(h.get("avg_cost", price))
        mv = round(shares * price, 2)
        cost_val = round(shares * avg_cost, 2)
        unrealized_pnl = round(mv - cost_val, 2)
        unrealized_pct = round((price - avg_cost) / avg_cost * 100.0, 2) if avg_cost > 0 else 0.0
        role = h.get("role") or stocks_cfg.get(code, {}).get("role", "pharma_core")
        if role in buckets:
            buckets[role] += mv
        total_mv += mv

        holdings_view.append(
            {
                "code": code,
                "name": h.get("name") or stocks_cfg.get(code, {}).get("name", code),
                "role": role,
                "total_shares": shares,
                "sellable_shares": int(h.get("sellable_shares", 0)),
                "bought_today_shares": int(h.get("bought_today_shares", 0)),
                "avg_cost": round(avg_cost, 4),
                "price": round(price, 4),
                "chg_pct": float(q.get("chg_pct", 0.0)),
                "market_value": mv,
                "unrealized_pnl": unrealized_pnl,
                "unrealized_pct": unrealized_pct,
                "realized_t_pnl": round(float(h.get("realized_t_pnl", 0.0)), 2),
                "realized_swing_pnl": round(float(h.get("realized_swing_pnl", 0.0)), 2),
            }
        )

    total_mv = round(total_mv, 2)
    total_assets = round(cash + total_mv, 2)
    pos_ratio = round((total_mv / total_assets), 4) if total_assets > 0 else 0.0
    pos_ratio_pct = round(pos_ratio * 100.0, 2)
    max_mv_allowed = round(total_assets * max_pos_ratio + 1e-8, 2)
    remaining_budget_50pct = round(max(0.0, max_mv_allowed - total_mv), 2)
    over_limit_rmb = round(max(0.0, total_mv - max_mv_allowed), 2)
    safe_buy_budget = round(min(remaining_budget_50pct, max(0.0, cash)), 2)

    return {
        "cash": cash,
        "market_value": total_mv,
        "total_assets": total_assets,
        "position_ratio_pct": pos_ratio_pct,
        "cash_ratio_pct": round(100.0 - pos_ratio_pct, 2) if total_assets > 0 else 100.0,
        "max_position_pct": round(max_pos_ratio * 100.0, 1),
        "warn_position_pct": round(warn_pos_ratio * 100.0, 1),
        "is_over_warn": pos_ratio >= warn_pos_ratio,
        "is_over_limit": pos_ratio > max_pos_ratio + 1e-6,
        "max_mv_allowed": max_mv_allowed,
        "remaining_budget_50pct": remaining_budget_50pct,
        "over_limit_rmb": over_limit_rmb,
        "safe_buy_budget": safe_buy_budget,
        "buckets": {
            "pharma_mv": round(buckets["pharma_core"], 2),
            "short_mv": round(buckets["tactical_short"], 2),
            "dividend_mv": round(buckets["dividend_defense"], 2),
            "consumer_mv": round(buckets["consumer_offense"], 2),
            "cash": cash,
            "pharma_pct": round(buckets["pharma_core"] / total_assets * 100.0, 2) if total_assets else 0.0,
            "short_pct": round(buckets["tactical_short"] / total_assets * 100.0, 2) if total_assets else 0.0,
            "dividend_pct": round(buckets["dividend_defense"] / total_assets * 100.0, 2) if total_assets else 0.0,
            "consumer_pct": round(buckets["consumer_offense"] / total_assets * 100.0, 2) if total_assets else 0.0,
            "cash_pct": round(cash / total_assets * 100.0, 2) if total_assets else 100.0,
        },
        "holdings": holdings_view,
    }


def apply_trade(
    ledger: Dict[str, Any],
    config: Dict[str, Any],
    trade_type: str,
    trade_date: str,
    code: str = "",
    price: float = 0.0,
    shares: int = 0,
    sell_price: float = 0.0,
    amount: float = 0.0,
    actual_fee: Optional[float] = None,
    strict_discipline: bool = True,
    note: str = "",
) -> Dict[str, Any]:
    """Apply a trade, intraday T, dividend, capital transfer, or calibration to ledger."""
    roll_t1_unlock(ledger, trade_date)
    stocks_cfg = config.get("stocks", {})
    stock_meta = stocks_cfg.get(code, {})
    stock_name = stock_meta.get("name", code)
    holdings = ledger.setdefault("holdings", {})
    trades = ledger.setdefault("trades", [])

    if trade_type == "buy":
        if code not in stocks_cfg:
            raise ValueError(f"标的代码 {code} 不在「医药二号」核心锁池内，严禁池外交易")
        if shares <= 0 or shares % 100 != 0:
            raise ValueError("买入股数必须为 100 的正整数倍")
        gross = round(price * shares, 2)
        fee = calc_trade_fee("buy", gross, config, code=code, actual_fee=actual_fee)
        total_out = round(gross + fee, 2)
        if total_out > float(ledger["cash"]) + 1e-6:
            raise ValueError(f"可用现金不足：需要 {total_out:.2f} 元，当前现金 {ledger['cash']:.2f} 元")

        ledger["cash"] = round(float(ledger["cash"]) - total_out, 2)
        if code not in holdings:
            holdings[code] = {
                "code": code,
                "name": stock_name,
                "role": stock_meta.get("role", "pharma_core"),
                "total_shares": 0,
                "sellable_shares": 0,
                "bought_today_shares": 0,
                "avg_cost": 0.0,
                "last_price": price,
                "realized_swing_pnl": 0.0,
                "realized_t_pnl": 0.0,
            }
        h = holdings[code]
        old_shares = int(h["total_shares"])
        old_cost_total = float(h["avg_cost"]) * old_shares
        new_shares = old_shares + shares
        h["total_shares"] = new_shares
        # T+1: today's bought shares are NOT sellable until next trading day
        h["bought_today_shares"] = int(h.get("bought_today_shares", 0)) + shares
        h["avg_cost"] = round((old_cost_total + total_out) / new_shares, 4)
        h["last_price"] = round(price, 4)

        entry = {
            "id": f"{trade_date}-{len(trades)+1:03d}",
            "date": trade_date,
            "type": "buy",
            "type_label": "买入",
            "code": code,
            "name": stock_name,
            "price": round(price, 4),
            "shares": shares,
            "fee": fee,
            "net_cash_flow": round(-total_out, 2),
            "realized_pnl": 0.0,
            "strict_discipline": strict_discipline,
            "note": note,
        }
        trades.append(entry)
        return entry

    if trade_type == "sell":
        if code not in holdings:
            raise ValueError(f"当前未持有 {code}")
        h = holdings[code]
        sellable = int(h.get("sellable_shares", 0))
        if shares <= 0 or shares > sellable:
            raise ValueError(f"违反 A 股 T+1 铁律：{stock_name} 当前可卖老仓仅 {sellable} 股，无法卖出 {shares} 股")
        gross = round(price * shares, 2)
        fee = calc_trade_fee("sell", gross, config, code=code, actual_fee=actual_fee)
        net_in = round(gross - fee, 2)
        realized = round((price - float(h["avg_cost"])) * shares - fee, 2)

        ledger["cash"] = round(float(ledger["cash"]) + net_in, 2)
        h["total_shares"] = int(h["total_shares"]) - shares
        h["sellable_shares"] = sellable - shares
        h["last_price"] = round(price, 4)
        h["realized_swing_pnl"] = round(float(h.get("realized_swing_pnl", 0.0)) + realized, 2)
        if h["total_shares"] == 0:
            del holdings[code]

        entry = {
            "id": f"{trade_date}-{len(trades)+1:03d}",
            "date": trade_date,
            "type": "sell",
            "type_label": "卖出",
            "code": code,
            "name": stock_name,
            "price": round(price, 4),
            "shares": shares,
            "fee": fee,
            "net_cash_flow": net_in,
            "realized_pnl": realized,
            "strict_discipline": strict_discipline,
            "note": note,
        }
        trades.append(entry)
        return entry

    if trade_type == "intraday_t":
        if code not in holdings:
            raise ValueError(f"未持有 {code}，无法执行基于老仓的日内正T")
        h = holdings[code]
        sellable = int(h.get("sellable_shares", 0))
        if shares <= 0 or shares % 100 != 0 or shares > sellable:
            raise ValueError(f"违反 A 股 T+1 做T规则：{stock_name} 可用老仓 {sellable} 股，无法正T {shares} 股")
        if sell_price <= 0:
            raise ValueError("日内正T必须提供卖出价 sell_price")

        buy_amt = round(price * shares, 2)
        sell_amt = round(sell_price * shares, 2)
        if buy_amt + 5.0 > float(ledger["cash"]):
            raise ValueError(f"可用现金不足以执行正T买入（需约 {buy_amt:.2f} 元，现金 {ledger['cash']:.2f} 元）")

        if actual_fee is not None:
            total_fee = round(float(actual_fee), 2)
        else:
            buy_fee = calc_trade_fee("buy", buy_amt, config, code=code)
            sell_fee = calc_trade_fee("sell", sell_amt, config, code=code)
            total_fee = round(buy_fee + sell_fee, 2)

        net_profit = round((sell_amt - buy_amt) - total_fee, 2)
        ledger["cash"] = round(float(ledger["cash"]) + net_profit, 2)
        h["realized_t_pnl"] = round(float(h.get("realized_t_pnl", 0.0)) + net_profit, 2)
        # Positive T consumes old sellable shares and locks the newly bought T-lot until T+1
        h["sellable_shares"] = sellable - shares
        h["bought_today_shares"] = int(h.get("bought_today_shares", 0)) + shares
        # Reduce cost basis by net intraday profit
        total_shares = int(h["total_shares"])
        if total_shares > 0:
            h["avg_cost"] = round(max(0.001, (float(h["avg_cost"]) * total_shares - net_profit) / total_shares), 4)
        h["last_price"] = round(sell_price, 4)

        entry = {
            "id": f"{trade_date}-{len(trades)+1:03d}",
            "date": trade_date,
            "type": "intraday_t",
            "type_label": "日内正T",
            "code": code,
            "name": stock_name,
            "price": round(price, 4),
            "sell_price": round(sell_price, 4),
            "shares": shares,
            "fee": total_fee,
            "net_cash_flow": net_profit,
            "realized_pnl": net_profit,
            "strict_discipline": strict_discipline,
            "note": note or f"{price:.2f}买->{sell_price:.2f}卖",
        }
        trades.append(entry)
        return entry

    if trade_type == "dividend":
        if amount <= 0:
            raise ValueError("分红金额必须大于 0")
        ledger["cash"] = round(float(ledger["cash"]) + amount, 2)
        if code in holdings:
            h = holdings[code]
            ts = int(h["total_shares"])
            if ts > 0:
                h["avg_cost"] = round(max(0.001, float(h["avg_cost"]) - amount / ts), 4)
        entry = {
            "id": f"{trade_date}-{len(trades)+1:03d}",
            "date": trade_date,
            "type": "dividend",
            "type_label": "现金分红",
            "code": code,
            "name": stock_name or code,
            "price": 0.0,
            "shares": 0,
            "fee": 0.0,
            "net_cash_flow": round(amount, 2),
            "realized_pnl": round(amount, 2),
            "strict_discipline": True,
            "note": note or "红利到账",
        }
        trades.append(entry)
        return entry

    if trade_type in ("transfer_in", "transfer_out"):
        if amount <= 0:
            raise ValueError("银证转账金额必须大于 0")
        delta_cash = round(amount if trade_type == "transfer_in" else -amount, 2)
        if ledger["cash"] + delta_cash < -1e-6:
            raise ValueError("转出金额超过可用现金")
        prev_nav = float(ledger.get("last_nav") or 1.0)
        if prev_nav <= 0:
            prev_nav = 1.0
        delta_shares = delta_cash / prev_nav
        ledger["cash"] = round(float(ledger["cash"]) + delta_cash, 2)
        ledger["fund_total_shares"] = round(float(ledger.get("fund_total_shares", 0.0)) + delta_shares, 6)
        ledger["net_contributed_capital"] = round(float(ledger.get("net_contributed_capital", 0.0)) + delta_cash, 2)

        entry = {
            "id": f"{trade_date}-{len(trades)+1:03d}",
            "date": trade_date,
            "type": trade_type,
            "type_label": "银证转入" if trade_type == "transfer_in" else "银证转出",
            "code": "-",
            "name": "资金账户",
            "price": prev_nav,
            "shares": round(delta_shares, 2),
            "fee": 0.0,
            "net_cash_flow": delta_cash,
            "realized_pnl": 0.0,
            "strict_discipline": True,
            "note": note or f"按净值 {prev_nav:.4f} 折算份额 {delta_shares:+.2f}",
        }
        trades.append(entry)
        return entry

    raise ValueError(f"未知操作类型: {trade_type}")


def compute_strict_shadow_snapshot(
    ledger: Dict[str, Any],
    quotes: Dict[str, Dict[str, Any]],
    config: Dict[str, Any],
    as_of_date: str,
) -> Dict[str, float]:
    """Replay trades from T=0 keeping ONLY strict_discipline=True trades (plus transfers/dividends)."""
    init_assets = float(ledger.get("initial_total_assets") or 30252.48)
    init_mv = 500 * 15.62
    shadow: Dict[str, Any] = {
        "last_trading_date": str(ledger.get("baseline_date") or "2026-12-11"),
        "initial_total_assets": init_assets,
        "net_contributed_capital": init_assets,
        "fund_total_shares": init_assets,
        "last_nav": 1.0,
        "cash": round(init_assets - init_mv, 2),
        "holdings": {
            "603456": {
                "code": "603456",
                "name": "九洲药业",
                "role": "pharma_core",
                "total_shares": 500,
                "sellable_shares": 500,
                "bought_today_shares": 0,
                "avg_cost": 15.565,
                "last_price": 15.62,
                "realized_swing_pnl": 0.0,
                "realized_t_pnl": 0.0,
            }
        },
        "trades": [],
    }

    trades = sorted(ledger.get("trades", []), key=lambda t: str(t.get("date", "")))
    for t in trades:
        t_date = str(t.get("date", ""))
        if t_date > as_of_date:
            continue
        t_type = t.get("type", "")
        is_capital = t_type in ("transfer_in", "transfer_out", "dividend")
        if not is_capital and not t.get("strict_discipline", True):
            continue
        try:
            apply_trade(
                ledger=shadow,
                config=config,
                trade_type=t_type,
                trade_date=t_date,
                code=str(t.get("code", "")),
                price=float(t.get("price", 0.0)),
                shares=int(t.get("shares", 0) or 0),
                sell_price=float(t.get("sell_price", 0.0)),
                amount=float(abs(t.get("net_cash_flow", 0.0))) if is_capital else 0.0,
                actual_fee=float(t["fee"]) if t.get("fee") is not None and not is_capital else None,
                strict_discipline=True,
                note=str(t.get("note", "")),
            )
        except ValueError:
            # e.g. selling a position that was skipped because the buy violated discipline
            continue

    snap = compute_portfolio_snapshot(shadow, quotes, config)
    s_assets = snap["total_assets"]
    s_shares = float(shadow["fund_total_shares"] or init_assets)
    s_nav = round(s_assets / s_shares, 6) if s_shares > 0 else 1.0
    s_cum_ret = round((s_nav - 1.0) * 100.0, 2)
    s_cum_pnl = round(s_assets - float(shadow["net_contributed_capital"]), 2)
    return {
        "strict_total_assets": s_assets,
        "strict_nav": round(s_nav, 4),
        "strict_cum_return_pct": s_cum_ret,
        "strict_cum_pnl_rmb": s_cum_pnl,
    }


def settle_close_nav(
    ledger: Dict[str, Any],
    nav_history: Dict[str, Any],
    close_date: str,
    quotes: Dict[str, Dict[str, Any]],
    sector_bk0727: Dict[str, Any],
    config: Dict[str, Any],
    summary: str = "",
) -> Dict[str, Any]:
    """Compute close valuation, share-based NAV, benchmark Alpha, and max drawdown."""
    # Update holding last_price from quotes
    for code, h in ledger.get("holdings", {}).items():
        if code in quotes and quotes[code].get("price", 0) > 0:
            h["last_price"] = round(float(quotes[code]["price"]), 4)

    snap = compute_portfolio_snapshot(ledger, quotes, config)
    total_assets = snap["total_assets"]
    fund_shares = float(ledger.get("fund_total_shares") or ledger.get("initial_total_assets") or 30252.48)
    nav = round(total_assets / fund_shares, 6) if fund_shares > 0 else 1.0
    cum_return_pct = round((nav - 1.0) * 100.0, 2)
    net_capital = float(ledger.get("net_contributed_capital") or ledger.get("initial_total_assets") or 30252.48)
    cum_pnl_rmb = round(total_assets - net_capital, 2)

    records: List[Dict[str, Any]] = [
        r for r in nav_history.get("records", []) if r.get("date") != close_date
    ]
    records.sort(key=lambda r: r["date"])
    prev_records = [r for r in records if r["date"] < close_date]
    prev_nav = float(prev_records[-1]["nav"]) if prev_records else 1.0
    daily_return_pct = round((nav / prev_nav - 1.0) * 100.0, 2) if prev_nav > 0 else 0.0

    # Benchmark comparison from 12-11 T=0 anchor
    anchor = nav_history.get("benchmarks_anchor", {})
    sh_anchor = float(anchor.get("sh000001") or 3629.10)
    med_anchor = float(anchor.get("BK0727") or 1262.63)

    sh_close = float(quotes.get("000001", {}).get("price") or (prev_records[-1].get("sh_close") if prev_records else sh_anchor))
    prev_med = float(prev_records[-1].get("med_close") if prev_records else med_anchor)
    if sector_bk0727.get("is_bk0727", True) and float(sector_bk0727.get("price") or 0) > 0:
        med_close = float(sector_bk0727["price"])
    elif sector_bk0727.get("chg_pct") is not None and not sector_bk0727.get("is_bk0727", True):
        med_close = round(prev_med * (1.0 + float(sector_bk0727["chg_pct"]) / 100.0), 2)
    else:
        med_close = prev_med

    sh_cum_pct = round((sh_close / sh_anchor - 1.0) * 100.0, 2) if sh_anchor > 0 else 0.0
    med_cum_pct = round((med_close / med_anchor - 1.0) * 100.0, 2) if med_anchor > 0 else 0.0
    alpha_pct = round(cum_return_pct - sh_cum_pct, 2)

    # Compute drawdown up to close_date
    peak_nav = max([float(r.get("nav", 1.0)) for r in prev_records] + [nav, 1.0])
    drawdown_pct = round((nav / peak_nav - 1.0) * 100.0, 2) if peak_nav > 0 else 0.0

    day_trades = [t for t in ledger.get("trades", []) if t.get("date") == close_date]
    auto_summary = summary.strip()
    if not auto_summary:
        if day_trades:
            parts = [f"{t.get('name','')}{t.get('type_label','')}" for t in day_trades]
            auto_summary = "、".join(parts)
        else:
            auto_summary = "持仓观察未动，严格遵守纪律"

    shadow = compute_strict_shadow_snapshot(ledger, quotes, config, close_date)
    discipline_gap_pct = round(cum_return_pct - shadow["strict_cum_return_pct"], 2)
    discipline_gap_rmb = round(cum_pnl_rmb - shadow["strict_cum_pnl_rmb"], 2)

    record = {
        "date": close_date,
        "is_anchor": False,
        "total_assets": total_assets,
        "cash": snap["cash"],
        "market_value": snap["market_value"],
        "position_ratio_pct": snap["position_ratio_pct"],
        "fund_total_shares": round(fund_shares, 4),
        "nav": round(nav, 4),
        "daily_return_pct": daily_return_pct,
        "cum_return_pct": cum_return_pct,
        "cum_pnl_rmb": cum_pnl_rmb,
        "strict_total_assets": shadow["strict_total_assets"],
        "strict_nav": shadow["strict_nav"],
        "strict_cum_return_pct": shadow["strict_cum_return_pct"],
        "strict_cum_pnl_rmb": shadow["strict_cum_pnl_rmb"],
        "discipline_gap_pct": discipline_gap_pct,
        "discipline_gap_rmb": discipline_gap_rmb,
        "sh_close": round(sh_close, 2),
        "sh_cum_return_pct": sh_cum_pct,
        "med_close": round(med_close, 2),
        "med_cum_return_pct": med_cum_pct,
        "alpha_pct": alpha_pct,
        "drawdown_pct": drawdown_pct,
        "summary": auto_summary,
    }

    records.append(record)
    records.sort(key=lambda r: r["date"])
    nav_history["records"] = records
    ledger["last_nav"] = round(nav, 6)
    recalculate_nav_metrics(nav_history, ledger, snap=snap)
    return record


def recalculate_nav_metrics(
    nav_history: Dict[str, Any],
    ledger: Dict[str, Any],
    snap: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Recompute summary KPI cards (max drawdown, T profit, swing PnL, win rate, discipline)."""
    records = sorted(nav_history.get("records", []), key=lambda r: r["date"])
    nav_history["records"] = records

    peak = 1.0
    max_dd = 0.0
    for r in records:
        nav = float(r.get("nav", 1.0))
        if nav > peak:
            peak = nav
        dd = (nav / peak - 1.0) * 100.0 if peak > 0 else 0.0
        r["drawdown_pct"] = round(dd, 2)
        if dd < max_dd:
            max_dd = dd

    latest = records[-1] if records else {}
    trades = ledger.get("trades", [])
    t_profit = sum(float(t.get("realized_pnl", 0.0)) for t in trades if t.get("type") == "intraday_t")
    realized_swing = sum(float(t.get("realized_pnl", 0.0)) for t in trades if t.get("type") == "sell")
    unrealized_swing = 0.0
    if snap:
        unrealized_swing = sum(float(h.get("unrealized_pnl", 0.0)) for h in snap.get("holdings", []))
    else:
        for h in ledger.get("holdings", {}).values():
            unrealized_swing += (float(h.get("last_price", 0.0)) - float(h.get("avg_cost", 0.0))) * int(h.get("total_shares", 0))

    closing_trades = [t for t in trades if t.get("type") in ("sell", "intraday_t")]
    wins = sum(1 for t in closing_trades if float(t.get("realized_pnl", 0.0)) > 0)
    win_rate = round(wins / len(closing_trades) * 100.0, 1) if closing_trades else None

    strict_eligible = [t for t in trades if t.get("type") not in ("transfer_in", "transfer_out")]
    strict_count = sum(1 for t in strict_eligible if t.get("strict_discipline", True))
    discipline_score = round(strict_count / len(strict_eligible) * 100.0, 1) if strict_eligible else 100.0

    metrics = {
        "cum_return_pct": round(float(latest.get("cum_return_pct", 0.0)), 2),
        "cum_pnl_rmb": round(float(latest.get("cum_pnl_rmb", 0.0)), 2),
        "strict_cum_return_pct": round(float(latest.get("strict_cum_return_pct", latest.get("cum_return_pct", 0.0))), 2),
        "strict_cum_pnl_rmb": round(float(latest.get("strict_cum_pnl_rmb", latest.get("cum_pnl_rmb", 0.0))), 2),
        "discipline_gap_pct": round(float(latest.get("discipline_gap_pct", 0.0)), 2),
        "discipline_gap_rmb": round(float(latest.get("discipline_gap_rmb", 0.0)), 2),
        "alpha_pct": round(float(latest.get("alpha_pct", 0.0)), 2),
        "max_drawdown_pct": round(max_dd, 2),
        "t_profit_total": round(t_profit, 2),
        "swing_pnl_total": round(realized_swing + unrealized_swing, 2),
        "win_rate_pct": win_rate,
        "discipline_score_pct": discipline_score,
        "total_trades": len(strict_eligible),
        "closed_trades": len(closing_trades),
    }
    nav_history["summary_metrics"] = metrics
    return metrics
