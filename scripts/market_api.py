#!/usr/bin/env python3
"""Market data, moving averages, macro news, and company announcement fetchers.
Zero third-party dependencies — uses macOS built-in Python 3.9 standard library only.
"""
from __future__ import annotations

import datetime
import json
import re
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional


DEFAULT_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"


def is_trading_day(d: datetime.date, holidays: List[str]) -> bool:
    """Return True if d is a weekday (Mon-Fri) and not in China A-share holidays."""
    if d.weekday() >= 5:
        return False
    return d.isoformat() not in set(holidays or [])


def _http_get(
    url: str,
    headers: Optional[Dict[str, str]] = None,
    encoding: str = "utf-8",
    timeout: int = 8,
) -> str:
    req_headers = {"User-Agent": DEFAULT_UA}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode(encoding, errors="replace")


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        if val is None or val == "":
            return default
        return float(val)
    except (ValueError, TypeError):
        return default


def fetch_tencent_quotes(tx_codes: List[str]) -> Dict[str, Dict[str, Any]]:
    """Fetch real-time A-share quotes (including 09:25 call auction) from Tencent."""
    if not tx_codes:
        return {}
    url = "https://qt.gtimg.cn/q=" + ",".join(tx_codes)
    raw = _http_get(url, encoding="gbk")
    results: Dict[str, Dict[str, Any]] = {}

    for line in raw.strip().splitlines():
        if '="' not in line:
            continue
        lhs, rhs = line.split('="', 1)
        payload = rhs.rstrip('";')
        parts = payload.split("~")
        if len(parts) < 39:
            continue
        code = parts[2].strip()
        tx_key = lhs.replace("v_", "").strip()
        prev_close = _safe_float(parts[4])
        open_price = _safe_float(parts[5])
        raw_price = _safe_float(parts[3])
        # During 09:25-09:29 call auction window, Tencent may show price==0 before 09:25:05 or use open_price.
        price = raw_price if raw_price > 0 else (open_price if open_price > 0 else prev_close)
        chg = _safe_float(parts[31])
        chg_pct = _safe_float(parts[32])
        if raw_price == 0 and price > 0 and prev_close > 0:
            chg = round(price - prev_close, 4)
            chg_pct = round((price - prev_close) / prev_close * 100.0, 2)

        vol_hand = _safe_float(parts[6])
        amt_wan = _safe_float(parts[37])
        turnover_pct = _safe_float(parts[38])
        vol_ratio = _safe_float(parts[49]) if len(parts) > 49 else 0.0

        results[code] = {
            "code": code,
            "tx_code": tx_key,
            "name": parts[1].strip(),
            "price": round(price, 4),
            "prev_close": round(prev_close, 4),
            "open": round(open_price, 4),
            "high": round(_safe_float(parts[33]), 4),
            "low": round(_safe_float(parts[34]), 4),
            "chg": round(chg, 4),
            "chg_pct": round(chg_pct, 2),
            "vol_hand": round(vol_hand, 2),
            "amount_wan": round(amt_wan, 2),
            "turnover_pct": round(turnover_pct, 2),
            "vol_ratio": round(vol_ratio, 2),
            "timestamp": parts[30].strip(),
            "bid1_price": round(_safe_float(parts[9]), 4),
            "bid1_vol": int(_safe_float(parts[10])),
            "ask1_price": round(_safe_float(parts[19]), 4),
            "ask1_vol": int(_safe_float(parts[20])),
        }
    return results


def fetch_global_markets() -> Dict[str, Any]:
    """Fetch overnight US indices, FTSE A50 futures, and USD/CNH from Sina."""
    url = "https://hq.sinajs.cn/list=gb_ixic,gb_inx,gb_dji,hf_CHA50CFD,fx_susdcnh"
    raw = _http_get(url, headers={"Referer": "https://finance.sina.com.cn"}, encoding="gbk")
    items: Dict[str, Dict[str, Any]] = {}

    for line in raw.strip().splitlines():
        if '="' not in line:
            continue
        lhs, rhs = line.split('="', 1)
        key = lhs.replace("var hq_str_", "").strip()
        vals = rhs.rstrip('";').split(",")
        if key.startswith("gb_") and len(vals) >= 5:
            items[key] = {
                "key": key,
                "name": vals[0],
                "price": round(_safe_float(vals[1]), 2),
                "chg_pct": round(_safe_float(vals[2]), 2),
                "chg": round(_safe_float(vals[4]), 2),
                "time": vals[3],
            }
        elif key == "hf_CHA50CFD" and len(vals) >= 14:
            price = _safe_float(vals[0])
            prev_settle = _safe_float(vals[7]) or price
            chg = price - prev_settle
            chg_pct = (chg / prev_settle * 100.0) if prev_settle else 0.0
            items[key] = {
                "key": key,
                "name": vals[13] or "富时中国A50期货",
                "price": round(price, 2),
                "chg_pct": round(chg_pct, 2),
                "chg": round(chg, 2),
                "time": f"{vals[12]} {vals[6]}".strip(),
            }
        elif key == "fx_susdcnh" and len(vals) >= 12:
            price = _safe_float(vals[1])
            chg_pct = _safe_float(vals[10])
            chg = _safe_float(vals[11])
            date_str = vals[17] if len(vals) > 17 else ""
            items[key] = {
                "key": key,
                "name": "离岸人民币(USD/CNH)",
                "price": round(price, 4),
                "chg_pct": round(chg_pct, 2),
                "chg": round(chg, 4),
                "time": f"{date_str} {vals[0]}".strip(),
            }

    sentiment = classify_global_sentiment(items)
    return {"items": items, "sentiment": sentiment}


def classify_global_sentiment(items: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    """Classify overnight external risk appetite as 顺风 / 中性 / 冰点避险."""
    ixic = _safe_float(items.get("gb_ixic", {}).get("chg_pct"))
    inx = _safe_float(items.get("gb_inx", {}).get("chg_pct"))
    a50 = _safe_float(items.get("hf_CHA50CFD", {}).get("chg_pct"))
    usdcnh = _safe_float(items.get("fx_susdcnh", {}).get("chg_pct"))
    # USD/CNH falling means RMB appreciating (positive for A-shares)
    score = a50 * 0.45 + ixic * 0.25 + inx * 0.20 - usdcnh * 0.30

    if a50 <= -1.0 or (ixic <= -1.5 and inx <= -1.0) or score <= -0.75:
        label = "冰点避险"
        tone = "danger"
        reason = "外围或A50明显承压，开盘警惕情绪冲击，严守10:00前不买铁律"
    elif a50 >= 0.4 and score >= 0.35:
        label = "顺风"
        tone = "positive"
        reason = "外围与A50偏暖，留意高开后是否放量承接，忌盲目追高"
    else:
        label = "中性"
        tone = "neutral"
        reason = "外围波动温和，聚焦核心标的均线支撑位与自身量价节奏"

    return {
        "label": label,
        "tone": tone,
        "score": round(score, 2),
        "reason": reason,
    }


def fetch_eastmoney_sector(secid: str = "90.BK0727") -> Dict[str, Any]:
    """Fetch Eastmoney sector index (BK0727 医疗服务), falling back to Tencent sz399989 if blocked."""
    try:
        url = (
            f"https://push2.eastmoney.com/api/qt/stock/get"
            f"?secid={secid}&fields=f43,f57,f58,f60,f169,f170"
        )
        data = json.loads(_http_get(url)).get("data") or {}
        price = _safe_float(data.get("f43")) / 100.0
        prev_close = _safe_float(data.get("f60")) / 100.0
        chg = _safe_float(data.get("f169")) / 100.0
        chg_pct = _safe_float(data.get("f170")) / 100.0
        if price > 0:
            return {
                "code": data.get("f57", secid.split(".")[-1]),
                "name": data.get("f58", "医疗服务"),
                "price": round(price, 2),
                "prev_close": round(prev_close, 2),
                "chg": round(chg, 2),
                "chg_pct": round(chg_pct, 2),
                "is_bk0727": True,
            }
    except Exception:
        pass

    # Fallback: Tencent 中证医疗指数 (sz399989) for intraday thermometer display
    q = fetch_tencent_quotes(["sz399989"]).get("399989")
    if q:
        return {
            "code": "399989",
            "name": "中证医疗(备)",
            "price": q["price"],
            "prev_close": q["prev_close"],
            "chg": q["chg"],
            "chg_pct": q["chg_pct"],
            "is_bk0727": False,
        }
    raise RuntimeError("BK0727 与备选 399989 均无法获取")


def fetch_moving_averages(secid: str, tx_code: str = "") -> Dict[str, Optional[float]]:
    """Fetch daily closes (Tencent qfq primary, Eastmoney fallback) and compute MA5/10/20/60."""
    closes: List[float] = []
    dates: List[str] = []

    if tx_code:
        try:
            url_tx = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={tx_code},day,,,65,qfq"
            res_tx = json.loads(_http_get(url_tx))
            d_tx = (res_tx.get("data") or {}).get(tx_code) or {}
            rows = d_tx.get("qfqday") or d_tx.get("day") or []
            for row in rows:
                if len(row) >= 3:
                    dates.append(str(row[0]))
                    closes.append(_safe_float(row[2]))
        except Exception:
            closes = []
            dates = []

    if not closes:
        url = (
            f"https://push2his.eastmoney.com/api/qt/stock/kline/get"
            f"?secid={secid}&fields1=f1,f2,f3&fields2=f51,f53&klt=101&fqt=1&end=20500101&lmt=65"
        )
        res = json.loads(_http_get(url, headers={"Connection": "close"}))
        klines = (res.get("data") or {}).get("klines") or []
        for row in klines:
            parts = str(row).split(",")
            if len(parts) >= 2:
                dates.append(parts[0])
                closes.append(_safe_float(parts[1]))

    def _ma(n: int) -> Optional[float]:
        if len(closes) < n:
            return None
        return round(sum(closes[-n:]) / n, 2)

    return {
        "last_kline_date": dates[-1] if dates else None,
        "last_close": round(closes[-1], 2) if closes else None,
        "ma5": _ma(5),
        "ma10": _ma(10),
        "ma20": _ma(20),
        "ma60": _ma(60),
    }


def _strip_html(text: str) -> str:
    return re.sub(r"<[^>]+>", "", text or "").strip()


def fetch_macro_news(keywords: List[str], limit: int = 10) -> List[Dict[str, Any]]:
    """Fetch Sina 7x24 live financial telegraph and rank keyword-matched headlines first."""
    url = (
        "https://zhibo.sina.com.cn/api/zhibo/feed"
        "?page=1&page_size=30&zhibo_id=152&tag_id=0&dire=f&dpc=1&pagesize=30"
    )
    payload = json.loads(_http_get(url))
    items = (
        payload.get("result", {})
        .get("data", {})
        .get("feed", {})
        .get("list", [])
    )
    parsed: List[Dict[str, Any]] = []
    for it in items:
        text = _strip_html(it.get("rich_text", ""))
        if not text:
            continue
        matched = [kw for kw in keywords if kw in text]
        parsed.append(
            {
                "time": it.get("create_time", ""),
                "text": text,
                "url": it.get("docurl", ""),
                "matched_keywords": matched,
                "is_priority": len(matched) > 0,
            }
        )
    # Prioritize keyword-relevant items while preserving chronological order inside each bucket
    parsed.sort(key=lambda x: (0 if x["is_priority"] else 1))
    return parsed[:limit]


def fetch_stock_announcements(codes: List[str], limit: int = 8) -> List[Dict[str, Any]]:
    """Fetch Eastmoney A-share announcements for the core stock pool."""
    if not codes:
        return []
    url = (
        "https://np-anotice-stock.eastmoney.com/api/security/ann"
        f"?page_size={limit}&page_index=1&ann_type=A&stock_list={','.join(codes)}"
    )
    payload = json.loads(_http_get(url))
    rows = (payload.get("data") or {}).get("list") or []
    result: List[Dict[str, Any]] = []
    for row in rows:
        code_info = (row.get("codes") or [{}])[0]
        art_code = row.get("art_code", "")
        result.append(
            {
                "date": str(row.get("notice_date", ""))[:10],
                "code": code_info.get("stock_code", ""),
                "name": code_info.get("short_name", ""),
                "title": row.get("title", ""),
                "url": f"https://data.eastmoney.com/notices/detail/{code_info.get('stock_code', '')}/{art_code}.html"
                if art_code
                else "",
            }
        )
    return result


def fetch_all_market_bundle(config: Dict[str, Any]) -> Dict[str, Any]:
    """Fetch quotes, global markets, sector index, MAs, news, and announcements safely."""
    errors: List[str] = []
    stocks_cfg = config.get("stocks", {})
    thermo_cfg = config.get("thermometers", [])

    tx_codes = [s["tx_code"] for s in stocks_cfg.values() if s.get("tx_code")]
    for t in thermo_cfg:
        if t.get("source") == "tencent" and t.get("tx_code"):
            tx_codes.append(t["tx_code"])
    for group in config.get("sector_vanes", []):
        for item in group.get("items", []):
            if item.get("tx_code"):
                tx_codes.append(item["tx_code"])
    tx_codes = list(dict.fromkeys(tx_codes))

    quotes: Dict[str, Dict[str, Any]] = {}
    try:
        quotes = fetch_tencent_quotes(tx_codes)
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        errors.append(f"腾讯行情抓取失败: {exc}")

    global_info: Dict[str, Any] = {"items": {}, "sentiment": {"label": "未知", "tone": "neutral", "score": 0.0, "reason": "外围接口暂不可用"}}
    try:
        global_info = fetch_global_markets()
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        errors.append(f"外围市场抓取失败: {exc}")

    sector_bk0727: Dict[str, Any] = {"code": "BK0727", "name": "医疗服务", "price": 0.0, "prev_close": 0.0, "chg": 0.0, "chg_pct": 0.0}
    try:
        sector_bk0727 = fetch_eastmoney_sector("90.BK0727")
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        errors.append(f"医疗服务指数抓取失败: {exc}")

    mas: Dict[str, Dict[str, Optional[float]]] = {}
    for code, meta in stocks_cfg.items():
        try:
            mas[code] = fetch_moving_averages(meta["secid"], tx_code=meta.get("tx_code", ""))
        except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
            errors.append(f"{meta['name']}均线抓取失败: {exc}")
            mas[code] = {"last_kline_date": None, "last_close": None, "ma5": None, "ma10": None, "ma20": None, "ma60": None}

    news: List[Dict[str, Any]] = []
    try:
        news = fetch_macro_news(config.get("news_keywords", []), limit=10)
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        errors.append(f"宏观快讯抓取失败: {exc}")

    announcements: List[Dict[str, Any]] = []
    try:
        announcements = fetch_stock_announcements(list(stocks_cfg.keys()), limit=8)
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        errors.append(f"个股公告抓取失败: {exc}")

    return {
        "quotes": quotes,
        "global": global_info,
        "sector_bk0727": sector_bk0727,
        "mas": mas,
        "news": news,
        "announcements": announcements,
        "errors": errors,
    }
