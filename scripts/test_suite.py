#!/usr/bin/env python3
"""Unit test suite for portfolio_math, T+1 enforcement, share-based NAV, and strategy_engine."""
from __future__ import annotations

import copy
import hashlib
import json
import sys
import unittest
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
DATA_DIR = SCRIPT_DIR.parent / "data"
sys.path.insert(0, str(SCRIPT_DIR))

from absorb_packet import absorb_packet_text
from feilong_scorer import evaluate_ambush_candidates, score_feilong_candidate
from market_api import classify_global_sentiment, merge_eastmoney_market_flow
from portfolio_math import (
    apply_trade,
    calc_trade_fee,
    compute_portfolio_snapshot,
    roll_t1_unlock,
    settle_close_nav,
)
from strategy_engine import generate_daily_strategy
from tdx_engine import (
    TDX_FORMULA_CALCULATORS,
    compute_tdx_from_ohlcv,
    evaluate_feilong,
    evaluate_kongpan,
    evaluate_stock_tdx,
    evaluate_zhuoyao,
    register_formula_calculator,
)


def _load_fixtures():
    with (DATA_DIR / "config.json").open("r", encoding="utf-8") as f:
        config = json.load(f)
    # Build an isolated T=0 baseline fixture (including T=0 TDX snapshot) so unit tests remain unaffected by live trades/updates
    ledger = {
        "account_name": "医药二号",
        "strategy_start_date": "2026-12-14",
        "baseline_date": "2026-12-11",
        "last_trading_date": "2026-12-11",
        "initial_total_assets": 30252.48,
        "net_contributed_capital": 30252.48,
        "fund_total_shares": 30252.48,
        "last_nav": 1.0,
        "cash": 22442.48,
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
        "tdx_indicators": {
            "603456": {
                "updated_at": "2026-12-11",
                "feilong_bo": 43.63,
                "feilong_duan": 41.43,
                "feilong_s_signal": False,
                "kongpan_level": 76.53,
                "kongpan_degree": 100.0,
                "kongpan_trend": "rising",
                "kongpan_decline_days": 0,
                "kongpan_intraday_zero": False,
                "zhuoyao_hot": 36.67,
                "zhuoyao_retail": -36.67,
                "main_cost": 15.85,
            },
            "601939": {
                "updated_at": "2026-12-11",
                "feilong_bo": None,
                "feilong_duan": None,
                "feilong_s_signal": False,
                "kongpan_level": None,
                "kongpan_degree": None,
                "kongpan_trend": "flat",
                "kongpan_decline_days": 0,
                "kongpan_intraday_zero": False,
                "zhuoyao_hot": None,
                "zhuoyao_retail": None,
                "main_cost": None,
            },
            "600901": {
                "updated_at": "2026-12-11",
                "feilong_bo": 92.86,
                "feilong_duan": 92.88,
                "feilong_s_signal": True,
                "kongpan_level": 377.76,
                "kongpan_degree": 100.0,
                "kongpan_trend": "shrinking",
                "kongpan_decline_days": 0,
                "kongpan_intraday_zero": True,
                "zhuoyao_hot": 73.07,
                "zhuoyao_retail": -73.07,
                "main_cost": 6.88,
            },
            "603027": {
                "updated_at": "2026-12-11",
                "feilong_bo": None,
                "feilong_duan": None,
                "feilong_s_signal": False,
                "kongpan_level": None,
                "kongpan_degree": None,
                "kongpan_trend": "flat",
                "kongpan_decline_days": 0,
                "kongpan_intraday_zero": False,
                "zhuoyao_hot": None,
                "zhuoyao_retail": None,
                "main_cost": 7.1,
            },
            "600258": {
                "updated_at": "2026-12-11",
                "feilong_bo": 90.0,
                "feilong_duan": 90.0,
                "feilong_s_signal": False,
                "kongpan_level": None,
                "kongpan_degree": None,
                "kongpan_trend": "flat",
                "kongpan_decline_days": 0,
                "kongpan_intraday_zero": False,
                "zhuoyao_hot": None,
                "zhuoyao_retail": None,
                "main_cost": None,
            },
        },
        "trades": [],
    }
    nav_history = {
        "benchmarks_anchor": {"sh000001": 3629.10, "BK0727": 1262.63},
        "records": [
            {
                "date": "2026-12-11",
                "is_anchor": True,
                "total_assets": 30252.48,
                "cash": 22442.48,
                "market_value": 7810.0,
                "position_ratio_pct": 25.82,
                "fund_total_shares": 30252.48,
                "nav": 1.0,
                "daily_return_pct": 0.0,
                "cum_return_pct": 0.0,
                "cum_pnl_rmb": 0.0,
                "strict_total_assets": 30252.48,
                "strict_nav": 1.0,
                "strict_cum_return_pct": 0.0,
                "strict_cum_pnl_rmb": 0.0,
                "discipline_gap_pct": 0.0,
                "discipline_gap_rmb": 0.0,
                "sh_close": 3629.1,
                "sh_cum_return_pct": 0.0,
                "med_close": 1262.63,
                "med_cum_return_pct": 0.0,
                "alpha_pct": 0.0,
                "drawdown_pct": 0.0,
                "summary": "T=0 基准锚点",
            }
        ],
        "summary_metrics": {},
    }
    return config, ledger, nav_history


class TestYiyaoErhao(unittest.TestCase):
    def setUp(self):
        self.config, self.ledger, self.nav_history = _load_fixtures()

    def test_baseline_snapshot(self):
        quotes = {"603456": {"price": 15.62, "chg_pct": -0.83}}
        snap = compute_portfolio_snapshot(self.ledger, quotes, self.config)
        self.assertAlmostEqual(snap["total_assets"], 30252.48, places=2)
        self.assertAlmostEqual(snap["market_value"], 7810.00, places=2)
        self.assertAlmostEqual(snap["position_ratio_pct"], 25.82, places=2)
        # 70% of 30252.48 = 21176.74; minus 7810.00 = 13366.74
        self.assertAlmostEqual(snap["safe_buy_budget"], 13366.74, places=2)

    def test_fee_calculation(self):
        # Small buy hits 5.0 min commission + SH transfer fee 0.001%
        buy_fee = calc_trade_fee("buy", 3600.0, self.config, code="601939")
        self.assertAlmostEqual(buy_fee, 5.04, places=2)
        # Sell adds 0.05% stamp duty (1.80) + 5.00 + 0.04 = 6.84
        sell_fee = calc_trade_fee("sell", 3600.0, self.config, code="601939")
        self.assertAlmostEqual(sell_fee, 6.84, places=2)

    def test_t1_lock_and_unlock(self):
        ledger = copy.deepcopy(self.ledger)
        # Buy 400 shares of 603027 on 2026-12-14
        apply_trade(ledger, self.config, "buy", "2026-12-14", code="603027", price=7.20, shares=400)
        h = ledger["holdings"]["603027"]
        self.assertEqual(h["total_shares"], 400)
        self.assertEqual(h["sellable_shares"], 0)
        self.assertEqual(h["bought_today_shares"], 400)

        # Selling same day must fail T+1 check
        with self.assertRaises(ValueError):
            apply_trade(ledger, self.config, "sell", "2026-12-14", code="603027", price=7.40, shares=400)

        # Next trading day unlocks
        roll_t1_unlock(ledger, "2026-12-15")
        self.assertEqual(ledger["holdings"]["603027"]["sellable_shares"], 400)

    def test_intraday_positive_t_reduces_cost(self):
        ledger = copy.deepcopy(self.ledger)
        entry = apply_trade(
            ledger,
            self.config,
            "intraday_t",
            "2026-12-14",
            code="603456",
            price=15.35,
            sell_price=15.65,
            shares=300,
            actual_fee=12.45,
        )
        # Gross profit = 0.30 * 300 = 90.00; net = 77.55
        self.assertAlmostEqual(entry["realized_pnl"], 77.55, places=2)
        h = ledger["holdings"]["603456"]
        self.assertEqual(h["total_shares"], 500)
        self.assertEqual(h["sellable_shares"], 200)
        self.assertEqual(h["bought_today_shares"], 300)
        self.assertLess(h["avg_cost"], 15.565)
        self.assertAlmostEqual(ledger["cash"], 22442.48 + 77.55, places=2)

    def test_share_based_nav_invariant_on_transfer(self):
        ledger = copy.deepcopy(self.ledger)
        nav_hist = copy.deepcopy(self.nav_history)
        # Day 1: 2026-12-14 market flat, deposit 10,000 RMB
        apply_trade(ledger, self.config, "transfer_in", "2026-12-14", amount=10000.0)
        quotes = {"603456": {"price": 15.62}, "000001": {"price": 3629.10}}
        rec = settle_close_nav(ledger, nav_hist, "2026-12-14", quotes, {"price": 1262.63}, self.config)
        # Adding cash must NOT inflate NAV or cumulative return!
        self.assertAlmostEqual(rec["nav"], 1.0, places=4)
        self.assertAlmostEqual(rec["cum_return_pct"], 0.0, places=2)
        self.assertAlmostEqual(rec["total_assets"], 40252.48, places=2)

    def test_strategy_rules_ccb_pre_ex_and_consumer_no_chase(self):
        quotes = {
            "603456": {"price": 15.48, "chg_pct": -0.90, "turnover_pct": 1.0},
            "601939": {"price": 12.04, "chg_pct": 0.50},
            "600901": {"price": 7.99, "chg_pct": 1.65},
            "603027": {"price": 7.70, "chg_pct": 0.52},
            "600258": {"price": 15.06, "chg_pct": 1.35},
            "000001": {"price": 3629.10, "chg_pct": -0.65},
        }
        mas = {k: {"ma5": 0, "ma10": 0, "ma20": 0, "ma60": 0} for k in self.config["stocks"]}
        global_info = {"sentiment": {"label": "中性", "tone": "neutral", "reason": "test"}, "items": {}}

        # Before 2026-12-14 ex-dividend, CCB must be forbidden
        strat_pre = generate_daily_strategy("2026-12-11", quotes, mas, global_info, {"price": 1262.63}, self.ledger, self.config, [], [])
        ccb_pre = [c for c in strat_pre["dividend"]["candidates"] if c["code"] == "601939"][0]
        self.assertIn("避红利税陷阱", ccb_pre["decision"])
        self.assertEqual(ccb_pre["rec_shares"], 0)

        # Consumer stocks above 7.25 / 13.85 must trigger no-chase warning
        qh = [c for c in strat_pre["consumer"]["candidates"] if c["code"] == "603027"][0]
        self.assertEqual(qh["decision"], "严禁追高，继续空仓熬买点")
        self.assertEqual(qh["tone"], "danger")

        # On 2026-12-14, if CCB drops into 11.60-11.84 sniper zone, it recommends 300 shares
        quotes_ex = copy.deepcopy(quotes)
        quotes_ex["601939"]["price"] = 11.78
        strat_ex = generate_daily_strategy("2026-12-14", quotes_ex, mas, global_info, {"price": 1262.63}, self.ledger, self.config, [], [])
        ccb_ex = [c for c in strat_ex["dividend"]["candidates"] if c["code"] == "601939"][0]
        self.assertEqual(ccb_ex["rec_shares"], 300)

    def test_default_pin_hash(self):
        sec = self.config["security"]
        stored = sec["pin_sha256"]
        self.assertEqual(len(stored), 64)
        if "0925" in sec.get("pin_hint", ""):
            self.assertEqual(stored, hashlib.sha256(b"0925").hexdigest())

    def test_tdx_feilong_zones_and_veto(self):
        self.assertEqual(evaluate_feilong({"feilong_bo": 18.0, "feilong_duan": 15.0})["zone"], "冰点超卖区")
        gold = evaluate_feilong({"feilong_bo": 43.63, "feilong_duan": 41.43})
        self.assertEqual(gold["zone"], "黄金进攻区")
        self.assertTrue(gold["is_bullish"])
        self.assertFalse(gold["veto_new_buy"])
        self.assertEqual(evaluate_feilong({"feilong_bo": 72.0, "feilong_duan": 70.0})["zone"], "强势拉升区")
        over = evaluate_feilong({"feilong_bo": 92.86, "feilong_duan": 92.88, "feilong_s_signal": True})
        self.assertTrue(over["veto_new_buy"])
        self.assertEqual(over["zone"], "极度超买/钝化预警区")

    def test_tdx_kongpan_states(self):
        deep = evaluate_kongpan({"kongpan_degree": 100.0, "kongpan_level": 377.76, "kongpan_trend": "rising"})
        self.assertEqual(deep["status"], "中线高度控盘")
        self.assertTrue(deep["is_steady"])
        steady = evaluate_kongpan({"kongpan_degree": 100.0, "kongpan_level": 76.53, "kongpan_trend": "rising"})
        self.assertEqual(steady["status"], "控盘企稳回升")
        self.assertTrue(steady["is_steady"])
        self.assertTrue(evaluate_kongpan({"kongpan_degree": 80.0, "kongpan_level": 25.0})["is_loose"])
        self.assertTrue(evaluate_kongpan({"kongpan_degree": 100.0, "kongpan_level": 60.0, "kongpan_decline_days": 3})["is_loose"])
        self.assertTrue(evaluate_kongpan({"kongpan_degree": 100.0, "kongpan_level": 377.76, "kongpan_intraday_zero": True})["is_loose"])

    def test_tdx_zhuoyao_capital_and_cost_bias(self):
        # Price below main cost => <=0% cushion
        low = evaluate_zhuoyao({"zhuoyao_hot": 36.67, "zhuoyao_retail": -36.67, "main_cost": 15.85}, 15.62)
        self.assertTrue(low["capital_healthy"])
        self.assertEqual(low["cushion_label"], "极厚安全垫")
        self.assertFalse(low["cost_veto"])
        # +0-5% cushion
        tight = evaluate_zhuoyao({"zhuoyao_hot": 20.0, "zhuoyao_retail": -20.0, "main_cost": 10.0}, 10.30)
        self.assertEqual(tight["cushion_label"], "紧贴主力成本带")
        # > +10% / +15% => veto
        high = evaluate_zhuoyao({"zhuoyao_hot": 73.07, "zhuoyao_retail": -73.07, "main_cost": 6.88}, 7.99)
        self.assertTrue(high["cost_veto"])
        self.assertGreater(high["cost_bias_pct"], 15.0)
        # Capital reversal => retail > 0 and hot < 0
        rev = evaluate_zhuoyao({"zhuoyao_hot": -12.0, "zhuoyao_retail": 12.0, "main_cost": 10.0}, 10.0)
        self.assertTrue(rev["capital_reversal"])

    def test_tdx_three_color_lights_and_formula_hook(self):
        tdx_map = self.ledger["tdx_indicators"]
        stocks = self.config["stocks"]
        # 九洲药业 15.62 -> Green
        jz = evaluate_stock_tdx("603456", 15.62, stocks["603456"], tdx_map["603456"], "2026-12-14", is_held=True)
        self.assertEqual(jz["light"], "green")
        # 江苏金租 7.99 -> Red (Feilong >85 + S signal + bias >15% + intraday_zero + no_chase)
        js = evaluate_stock_tdx("600901", 7.99, stocks["600901"], tdx_map["600901"], "2026-12-14", is_held=False)
        self.assertEqual(js["light"], "red")
        # 千禾味业 7.70 -> Red (> 7.25)
        qh = evaluate_stock_tdx("603027", 7.70, stocks["603027"], tdx_map["603027"], "2026-12-14", is_held=False)
        self.assertEqual(qh["light"], "red")
        # 建设银行 11.78 on 12-14 with pending TDX -> Yellow
        ccb = evaluate_stock_tdx("601939", 11.78, stocks["601939"], tdx_map["601939"], "2026-12-14", is_held=False)
        self.assertEqual(ccb["light"], "yellow")

        # Test pluggable formula hook
        try:
            register_formula_calculator("mock", lambda c, rows: {"feilong_bo": 30.0, "feilong_duan": 25.0})
            res = compute_tdx_from_ohlcv("601939", [{"close": 11.8}], tdx_map["601939"])
            self.assertEqual(res["_source"], "formula")
            self.assertEqual(res["feilong_bo"], 30.0)
        finally:
            TDX_FORMULA_CALCULATORS.pop("mock", None)

    def test_actual_vs_strict_discipline_comparison(self):
        ledger = copy.deepcopy(self.ledger)
        nav_hist = copy.deepcopy(self.nav_history)
        # Strict intraday T on Jiuzhou
        apply_trade(
            ledger, self.config, "intraday_t", "2026-12-14",
            code="603456", price=15.35, sell_price=15.65, shares=300,
            actual_fee=12.45, strict_discipline=True,
        )
        quotes1 = {"603456": {"price": 15.62}, "000001": {"price": 3629.10}}
        rec1 = settle_close_nav(ledger, nav_hist, "2026-12-14", quotes1, {"price": 1262.63}, self.config)
        self.assertAlmostEqual(rec1["cum_return_pct"], rec1["strict_cum_return_pct"], places=2)
        self.assertAlmostEqual(rec1["discipline_gap_pct"], 0.0, places=2)

        # Day 2: User violates discipline chasing Qianhe at 7.70, closes down at 7.20
        apply_trade(
            ledger, self.config, "buy", "2026-12-15",
            code="603027", price=7.70, shares=400, strict_discipline=False,
        )
        quotes2 = {"603456": {"price": 15.62}, "603027": {"price": 7.20}, "000001": {"price": 3629.10}}
        rec2 = settle_close_nav(ledger, nav_hist, "2026-12-15", quotes2, {"price": 1262.63}, self.config)
        # Strict shadow skipped the bad chase, so actual underperforms strict shadow!
        self.assertLess(rec2["cum_pnl_rmb"], rec2["strict_cum_pnl_rmb"])
        self.assertLess(rec2["discipline_gap_rmb"], 0.0)
        self.assertLess(rec2["discipline_gap_pct"], 0.0)

    def test_absorb_0925_and_1500_packets(self):
        ledger = copy.deepcopy(self.ledger)
        # Simulate CCB bought on 2026-12-14 (sellable_shares=0)
        apply_trade(ledger, self.config, "buy", "2026-12-14", code="601939", price=11.62, shares=400, actual_fee=5.05)
        self.assertEqual(ledger["holdings"]["601939"]["sellable_shares"], 0)

        # 09:25 packet on 2026-12-15 should auto-unlock CCB 400 shares and update holding strategy
        pkt_0925 = """【09:25 反重力竞价更新包】
日期: 2026-12-15
[账户校准]
可用现金: 17789.43
[持仓策略]
603456 | 底仓锁仓 / 仅做正T | 15.40-15.55 10:00后缩量止跌买300股 | 15.85-15.95 缩量滞涨挂卖300股 | 可正T | 20日线15.52 / 主力成本15.85
601939 | 只守不补 / 压舱石 | 11.40-11.50 除权深踩再看 | 11.85-12.00 填权遇阻再看 | 无做T机会 | 成本11.633 / 控盘267.67
"""
        res1 = absorb_packet_text(pkt_0925, ledger)
        self.assertEqual(res1["packet_type"], "morning_0925")
        self.assertTrue(res1["t1_unlocked"])
        self.assertEqual(ledger["holdings"]["601939"]["sellable_shares"], 400)
        self.assertEqual(ledger["holding_strategies"]["603456"]["buy_t_low"], 15.40)

        # 15:00 packet updates watchlist and TDX indicators
        pkt_1500 = """【15:00 反重力盘后全量策略包】
日期: 2026-12-15
[观察个股]
603027 | 千禾味业 | 消费进攻·第一顺位 | 7.10-7.25 | 400 | 10:00后缩量回踩企稳低吸
600258 | 首旅酒店 | 消费进攻·备选 | 13.60-13.85 | 200 | 等超买降温后回踩
[通达信指标]
千禾味业(603027): 飞龙 波52.10/段43.00 | 控盘 45.20/100 | 捉妖 游资+68.00 散户-68.00 成本7.15
"""
        res2 = absorb_packet_text(pkt_1500, ledger)
        self.assertEqual(res2["packet_type"], "close_1500")
        self.assertEqual(res2["updated_watchlist_count"], 2)
        self.assertEqual(ledger["watchlist"][0]["plan_shares"], 400)
        self.assertEqual(ledger["tdx_indicators"]["603027"]["kongpan_level"], 45.2)
        self.assertFalse(ledger["tdx_indicators"]["603027"]["kongpan_intraday_zero"])

    def test_global_six_indices_sentiment(self):
        bull = classify_global_sentiment({
            "gb_ixic": {"chg_pct": 1.1},
            "gb_inx": {"chg_pct": 0.7},
            "gb_dji": {"chg_pct": 0.4},
            "hf_CHA50CFD": {"chg_pct": 0.6},
            "znb_NKY": {"chg_pct": 1.2},
            "znb_KOSPI": {"chg_pct": 0.8},
        })
        self.assertEqual(bull["label"], "顺风")
        self.assertEqual(bull["tone"], "positive")
        self.assertIn("6指均值", bull["reason"])

        bear = classify_global_sentiment({
            "gb_ixic": {"chg_pct": -1.4},
            "gb_inx": {"chg_pct": -1.0},
            "gb_dji": {"chg_pct": -0.7},
            "hf_CHA50CFD": {"chg_pct": -1.2},
            "znb_NKY": {"chg_pct": -0.9},
            "znb_KOSPI": {"chg_pct": -0.6},
        })
        self.assertEqual(bear["label"], "冰点避险")
        self.assertEqual(bear["tone"], "danger")

        mild = classify_global_sentiment({
            "gb_ixic": {"chg_pct": 0.3},
            "gb_inx": {"chg_pct": 0.1},
            "gb_dji": {"chg_pct": -0.1},
            "hf_CHA50CFD": {"chg_pct": -0.1},
            "znb_NKY": {"chg_pct": 0.2},
            "znb_KOSPI": {"chg_pct": 0.0},
        })
        self.assertEqual(mild["label"], "中性")

    def test_market_flow_merge_calculation(self):
        # 2026-12-14 SH & SZ real daykline sample values
        sh_row = "2026-12-14,-2049716224.0,2961006592.0,-911286272.0,-3380973568.0,1331257344.0"
        sz_row = "2026-12-14,-1530540032.0,3352633344.0,-1822093312.0,-4477157376.0,2946617344.0"
        flow = merge_eastmoney_market_flow(sh_row, sz_row, is_intraday=False, source="eastmoney_daykline")
        self.assertEqual(flow["date"], "2026-12-14")
        self.assertAlmostEqual(flow["super_large_yi"], 42.78, places=2)
        self.assertAlmostEqual(flow["main_yi"], -35.80, places=2)
        self.assertAlmostEqual(flow["large_yi"], -78.58, places=2)
        self.assertAlmostEqual(flow["retail_yi"], 35.80, places=2)
        self.assertAlmostEqual(flow["super_large_yi"] + flow["large_yi"], flow["main_yi"], places=2)

    def test_absorb_packet_replaces_events(self):
        ledger = copy.deepcopy(self.ledger)
        cfg = copy.deepcopy(self.config)
        pkt = """【09:25 反重力竞价更新包】
日期: 2026-12-15
[事件提醒]
今日 | 千禾味业临时股东会 | 关注内需调味品催化 | 603027
2026-12-21 | 九洲药业第四次临时股东大会 | 关注治理与订单预期 | 603456
"""
        res = absorb_packet_text(pkt, ledger, config=cfg)
        self.assertEqual(len(res["updated_events"]), 2)
        self.assertEqual(cfg["events"][0]["date"], "2026-12-15")
        self.assertEqual(cfg["events"][0]["title"], "千禾味业临时股东会")
        self.assertEqual(cfg["events"][0]["code"], "603027")

    def test_absorb_packet_social_security_optional_override(self):
        ledger = copy.deepcopy(self.ledger)
        cfg = copy.deepcopy(self.config)
        orig_ss = copy.deepcopy(cfg.get("social_security"))

        # 1. Packet without [社保风向] must preserve existing social_security snapshot unchanged
        pkt_plain = """【09:25 反重力竞价更新包】
日期: 2026-12-15
[账户校准]
可用现金: 17789.43
"""
        res1 = absorb_packet_text(pkt_plain, ledger, config=cfg)
        self.assertEqual(res1["updated_social_security"], {})
        self.assertEqual(cfg.get("social_security"), orig_ss)

        # 2. Packet with [社保风向] overrides selectively
        pkt_ss = """【15:00 反重力盘后全量策略包】
日期: 2026-12-15
[社保风向]
周期: 2026年报 增配+4.20%
稳健底仓: 大型银行 | 锁仓 · 5800亿总盘
新进增持: 创新药 · 半导体 · 消费龙头
池内社保背书: 千禾味业(604组合) · 九洲药业(108组合)
注: 仅盘中参考 BK0520
"""
        res2 = absorb_packet_text(pkt_ss, ledger, config=cfg)
        self.assertEqual(res2["updated_social_security"]["period_badge"], "2026年报 增配+4.20%")
        self.assertEqual(cfg["social_security"]["base_label"], "大型银行")
        self.assertEqual(cfg["social_security"]["base_detail"], "锁仓 · 5800亿总盘")
        self.assertEqual(cfg["social_security"]["add_sectors"], ["创新药", "半导体", "消费龙头"])
        self.assertEqual(cfg["social_security"]["pool_endorse"], "千禾味业(604组合) · 九洲药业(108组合)")
        self.assertEqual(cfg["social_security"]["footnote"], "注：仅盘中参考 BK0520")

    def test_feilong_scorer_blacklist_and_six_stocks(self):
        # Blacklist veto
        bl_res = score_feilong_candidate(
            {"code": "002785", "day_ctrl": 200, "min30_ctrl": 200, "turnover": 5, "day_hot": 50, "sector_tier": "main"},
            blacklist_codes={"002785"},
        )
        self.assertEqual(bl_res["score"], 0)
        self.assertEqual(bl_res["grade"], "BLACKLIST")

        # 6 real 12-30 stocks exact scores
        s_000688 = score_feilong_candidate({
            "code": "000688", "day_ctrl": 21.7, "min30_ctrl": 121.79, "min30_red_line": True,
            "turnover": 3.16, "day_hot": 33.94, "sector_tier": "branch",
            "day_red_line": True, "blast_count": 0, "seal_ratio_pct": 9.75,
            "pe": 12.72, "is_loss": False, "has_risk_warning": True, "one_lot_cost": 1970,
        })
        self.assertEqual(s_000688["score"], 72)
        self.assertEqual(s_000688["grade"], "B")
        self.assertEqual(s_000688["breakdown"], {"ctrl": 14, "flow": 25, "sector": 12, "board": 13, "fund": 8})

        s_001257 = score_feilong_candidate({
            "code": "001257", "day_ctrl": 80.53, "min30_ctrl": 152.17, "min30_red_line": True,
            "turnover": 16.35, "day_hot": 22.01, "sector_tier": "branch",
            "day_red_line": True, "blast_count": 0, "seal_ratio_pct": 17.17,
            "pe": 25.64, "is_loss": False, "has_risk_warning": False, "one_lot_cost": 1893,
        })
        self.assertEqual(s_001257["score"], 66)
        self.assertEqual(s_001257["grade"], "B")
        self.assertEqual(s_001257["breakdown"], {"ctrl": 20, "flow": 9, "sector": 12, "board": 15, "fund": 10})

        s_603876 = score_feilong_candidate({
            "code": "603876", "day_ctrl": 0.0, "min30_ctrl": 102.37, "min30_red_line": True,
            "turnover": 4.93, "day_hot": -7.0, "sector_tier": "main",
            "day_green_pierce": True, "blast_count": 1, "seal_ratio_pct": 12.0,
            "pe": 12.05, "is_loss": False, "has_risk_warning": True, "one_lot_cost": 1227,
        })
        self.assertEqual(s_603876["score"], 59)
        self.assertEqual(s_603876["grade"], "C")

        s_002812 = score_feilong_candidate({
            "code": "002812", "day_ctrl": 0.0, "min30_ctrl": 78.18, "min30_red_line": True,
            "turnover": 4.66, "day_hot": -0.75, "sector_tier": "main",
            "day_green_pierce": True, "blast_count": 0, "seal_ratio_pct": 0.88,
            "pe": 17.75, "is_loss": False, "has_risk_warning": False, "one_lot_cost": 4329,
        })
        self.assertEqual(s_002812["score"], 51)
        self.assertIn("one_lot_cost>3500", s_002812["caps_applied"])

        s_000151 = score_feilong_candidate({
            "code": "000151", "day_ctrl": 0.0, "min30_ctrl": 91.88, "min30_red_line": True,
            "turnover": 9.43, "day_hot": -10.3, "sector_tier": "branch",
            "day_green_pierce": True, "blast_count": 7, "seal_ratio_pct": 1.0,
            "pe": 963.56, "is_loss": False, "has_risk_warning": False, "one_lot_cost": 913,
        })
        self.assertEqual(s_000151["score"], 43)

        s_002105 = score_feilong_candidate({
            "code": "002105", "day_ctrl": 26.39, "min30_ctrl": 98.20, "min30_red_line": True,
            "turnover": 6.47, "day_hot": -8.36, "sector_tier": "circuit_breaker",
            "day_green_pierce": True, "blast_count": 0, "seal_ratio_pct": 10.0,
            "is_loss": True, "float_mv_yi": 18.41, "has_risk_warning": False, "one_lot_cost": 505,
        })
        self.assertEqual(s_002105["score"], 43)
        self.assertIn("sector_circuit_breaker", s_002105["caps_applied"])
        self.assertIn("loss_microcap<25yi", s_002105["caps_applied"])

    def test_feilong_scorer_hard_caps_and_a_grade(self):
        # A-grade clean pass (>=80)
        a_res = score_feilong_candidate({
            "code": "600001", "day_ctrl": 160, "min30_ctrl": 150, "min30_red_line": True,
            "turnover": 6.0, "day_hot": 45.0, "sector_tier": "main",
            "day_red_line": True, "blast_count": 0, "seal_ratio_pct": 12.0,
            "pe": 20.0, "is_loss": False, "has_risk_warning": False, "one_lot_cost": 2000,
        })
        self.assertEqual(a_res["score"], 100)
        self.assertEqual(a_res["grade"], "A")
        self.assertEqual(a_res["caps_applied"], [])

        # Cap 74 when day_ctrl < 100 despite high raw score
        c74 = score_feilong_candidate({
            "code": "600002", "day_ctrl": 90, "min30_ctrl": 150, "min30_red_line": True,
            "turnover": 6.0, "day_hot": 45.0, "sector_tier": "main",
            "day_red_line": True, "blast_count": 0, "seal_ratio_pct": 12.0,
            "pe": 20.0, "is_loss": False, "has_risk_warning": False, "one_lot_cost": 2000,
        })
        self.assertGreater(c74["raw_score"], 74)
        self.assertEqual(c74["score"], 74)

        # Cap 60 when one_lot_cost > 3500
        c60 = score_feilong_candidate({
            "code": "600003", "day_ctrl": 160, "min30_ctrl": 150, "min30_red_line": True,
            "turnover": 6.0, "day_hot": 45.0, "sector_tier": "main",
            "day_red_line": True, "blast_count": 0, "seal_ratio_pct": 12.0,
            "pe": 20.0, "is_loss": False, "has_risk_warning": False, "one_lot_cost": 4000,
        })
        self.assertEqual(c60["score"], 60)

        # Cap 55 when sector circuit breaker
        c55 = score_feilong_candidate({
            "code": "600004", "day_ctrl": 160, "min30_ctrl": 150, "min30_red_line": True,
            "turnover": 6.0, "day_hot": 45.0, "sector_score": 40,
            "day_red_line": True, "blast_count": 0, "seal_ratio_pct": 12.0,
            "pe": 20.0, "is_loss": False, "has_risk_warning": False, "one_lot_cost": 2000,
        })
        self.assertEqual(c55["score"], 55)

        # Cap 50 when loss + float_mv_yi < 25
        c50 = score_feilong_candidate({
            "code": "600005", "day_ctrl": 160, "min30_ctrl": 150, "min30_red_line": True,
            "turnover": 6.0, "day_hot": 45.0, "sector_tier": "main",
            "day_red_line": True, "blast_count": 0, "seal_ratio_pct": 12.0,
            "is_loss": True, "float_mv_yi": 20.0, "has_risk_warning": False, "one_lot_cost": 1000,
        })
        self.assertEqual(c50["score"], 50)

    def test_evaluate_ambush_candidates_and_blacklist_gate(self):
        cfg = copy.deepcopy(self.config)
        res = evaluate_ambush_candidates(cfg, data_dir=DATA_DIR, strict_blacklist=True)
        self.assertEqual([r["code"] for r in res], ["002380", "600131", "603039"])
        self.assertEqual([r["score"] for r in res], [86, 74, 60])

        # Injecting blacklisted 002785 must raise AssertionError
        cfg_bad = copy.deepcopy(self.config)
        cfg_bad["overnight_ambush_rules"]["candidates"].append({"code": "002785", "name": "万里石"})
        with self.assertRaises(AssertionError):
            evaluate_ambush_candidates(cfg_bad, data_dir=DATA_DIR, strict_blacklist=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
