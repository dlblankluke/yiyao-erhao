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

from portfolio_math import (
    apply_trade,
    calc_trade_fee,
    compute_portfolio_snapshot,
    roll_t1_unlock,
    settle_close_nav,
)
from strategy_engine import generate_daily_strategy


def _load_fixtures():
    with (DATA_DIR / "config.json").open("r", encoding="utf-8") as f:
        config = json.load(f)
    with (DATA_DIR / "portfolio_ledger.json").open("r", encoding="utf-8") as f:
        ledger = json.load(f)
    with (DATA_DIR / "nav_history.json").open("r", encoding="utf-8") as f:
        nav_history = json.load(f)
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
        # 50% of 30252.48 = 15126.24; minus 7810.00 = 7316.24
        self.assertAlmostEqual(snap["safe_buy_budget"], 7316.24, places=2)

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


if __name__ == "__main__":
    unittest.main(verbosity=2)
