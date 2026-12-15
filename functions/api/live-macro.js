// Cloudflare Pages Function: /api/live-macro
// Proxies 6 global indices + SH/SZ combined capital flows with automatic fallback.

const GLOBAL_META = {
  gb_ixic: { key: "gb_ixic", emCode: "IXIC", short_name: "纳斯达克", name: "纳斯达克" },
  gb_inx: { key: "gb_inx", emCode: "SPX", short_name: "标普500", name: "标普500" },
  gb_dji: { key: "gb_dji", emCode: "DJIA", short_name: "道琼斯", name: "道琼斯" },
  hf_CHA50CFD: { key: "hf_CHA50CFD", emCode: "CN00Y", short_name: "富时A50", name: "富时A50期货" },
  znb_NKY: { key: "znb_NKY", emCode: "N225", short_name: "日经225", name: "日经225" },
  znb_KOSPI: { key: "znb_KOSPI", emCode: "KS11", short_name: "韩国综合", name: "韩国综合" },
};

const EM_CODE_TO_KEY = {
  IXIC: "gb_ixic",
  SPX: "gb_inx",
  DJIA: "gb_dji",
  CN00Y: "hf_CHA50CFD",
  N225: "znb_NKY",
  KS11: "znb_KOSPI",
};

function toNum(v, fallback = 0) {
  if (v === null || v === undefined || v === "" || v === "-") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function nowBJTString() {
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date());
  } catch (_) {
    return new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19);
  }
}

function isWithinMinutesBJT(dateStr, timeStr, maxMinutes = 15) {
  if (!dateStr || !timeStr) return false;
  const mDate = String(dateStr).match(/(\d{4}-\d{2}-\d{2})/);
  const mTime = String(timeStr).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!mDate || !mTime) return false;
  const hh = mTime[1].padStart(2, "0");
  const mm = mTime[2].padStart(2, "0");
  const ss = (mTime[3] || "00").padStart(2, "0");
  const targetMs = Date.parse(`${mDate[1]}T${hh}:${mm}:${ss}+08:00`);
  if (!Number.isFinite(targetMs)) return false;
  const diffMin = Math.abs(Date.now() - targetMs) / 60000;
  return diffMin <= maxMinutes;
}

function classifyGlobalSentiment(items) {
  const keys = Object.keys(GLOBAL_META);
  const vals = keys.map((k) => items[k]).filter((it) => it && Number.isFinite(Number(it.chg_pct)));
  if (!vals.length) {
    return {
      label: "待抓取",
      tone: "neutral",
      avg_pct: 0,
      reason: "外围指数暂未返回实时数据，聚焦核心标的均线支撑与量价节奏",
    };
  }
  const avgPct = round2(vals.reduce((s, it) => s + Number(it.chg_pct || 0), 0) / vals.length);
  const usKeys = ["gb_ixic", "gb_inx", "gb_dji"];
  const apacKeys = ["hf_CHA50CFD", "znb_NKY", "znb_KOSPI"];
  const usVals = usKeys.map((k) => items[k]).filter(Boolean);
  const apacVals = apacKeys.map((k) => items[k]).filter(Boolean);
  const usAvg = usVals.length ? usVals.reduce((s, it) => s + Number(it.chg_pct || 0), 0) / usVals.length : avgPct;
  const apacAvg = apacVals.length ? apacVals.reduce((s, it) => s + Number(it.chg_pct || 0), 0) / apacVals.length : avgPct;
  const a50 = toNum(items.hf_CHA50CFD?.chg_pct, 0);
  const signedAvg = `${avgPct >= 0 ? "+" : ""}${avgPct.toFixed(2)}%`;

  if (usAvg >= 0.45 && apacAvg >= 0.35 && avgPct >= 0.5) {
    return {
      label: "顺风",
      tone: "positive",
      avg_pct: avgPct,
      reason: `美股与亚太共振走强（6指均值 ${signedAvg}），留意高开承接忌盲目追高`,
    };
  }
  if (avgPct >= 0.35 || (a50 >= 0.4 && usAvg >= 0.2)) {
    return {
      label: "偏暖",
      tone: "positive",
      avg_pct: avgPct,
      reason: `外围情绪整体偏暖（6指均值 ${signedAvg}），关注核心池顺势承接节奏`,
    };
  }
  if (avgPct <= -0.5 || a50 <= -1.0 || (usAvg <= -0.8 && apacAvg <= -0.4)) {
    return {
      label: "冰点避险",
      tone: "danger",
      avg_pct: avgPct,
      reason: `外围承压偏弱（6指均值 ${signedAvg}），严守10:00前不买铁律`,
    };
  }
  return {
    label: "中性",
    tone: "neutral",
    avg_pct: avgPct,
    reason: `外围分化温和（6指均值 ${signedAvg}），聚焦核心标的均线支撑与量价节奏`,
  };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 5500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGlobalFromEastmoney() {
  const url =
    "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f2,f3,f4,f12,f13,f14,f18,f292&secids=100.IXIC,100.SPX,100.DJIA,104.CN00Y,100.N225,100.KS11";
  const res = await fetchWithTimeout(url, {
    headers: { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" },
  });
  if (!res.ok) throw new Error(`EM global HTTP ${res.status}`);
  const data = await res.json();
  const diff = data?.data?.diff || [];
  const items = {};
  for (const row of diff) {
    const key = EM_CODE_TO_KEY[String(row.f12 || "").trim()];
    if (!key) continue;
    const meta = GLOBAL_META[key];
    const price = toNum(row.f2, 0);
    if (price <= 0) continue;
    items[key] = {
      key,
      name: meta.name,
      short_name: meta.short_name,
      price: round2(price),
      chg_pct: round2(toNum(row.f3, 0)),
      chg: round2(toNum(row.f4, 0)),
      time: nowBJTString(),
      status: Number(row.f292) === 2 ? "交易中" : "已收盘",
      source: "eastmoney",
    };
  }
  if (Object.keys(items).length < 6) {
    throw new Error(`EM global incomplete: ${Object.keys(items).length}`);
  }
  return items;
}

async function fetchGlobalFromSina() {
  const url = "https://hq.sinajs.cn/list=gb_ixic,gb_inx,gb_dji,hf_CHA50CFD,znb_NKY,znb_KOSPI";
  const res = await fetchWithTimeout(url, {
    headers: { "User-Agent": "Mozilla/5.0", Referer: "https://finance.sina.com.cn" },
  });
  if (!res.ok) throw new Error(`Sina global HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  const raw = new TextDecoder("utf-8", { fatal: false }).decode(buf);
  const items = {};
  const bjtToday = nowBJTString().slice(0, 10);

  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf('="');
    if (idx === -1) continue;
    const lhs = line.slice(0, idx).replace("var hq_str_", "").trim();
    const rhs = line.slice(idx + 2).replace(/";?\s*$/, "");
    const vals = rhs.split(",");
    const meta = GLOBAL_META[lhs];
    if (!meta) continue;

    if (lhs.startsWith("gb_") && vals.length >= 5) {
      const timeStr = String(vals[3] || "").trim();
      const [dPart = "", tPart = ""] = timeStr.split(" ");
      items[lhs] = {
        key: lhs,
        name: meta.name,
        short_name: meta.short_name,
        price: round2(toNum(vals[1], 0)),
        chg_pct: round2(toNum(vals[2], 0)),
        chg: round2(toNum(vals[4], 0)),
        time: timeStr,
        status: isWithinMinutesBJT(dPart, tPart, 15) ? "交易中" : "已收盘",
        source: "sina",
      };
    } else if (lhs === "hf_CHA50CFD" && vals.length >= 14) {
      const price = toNum(vals[0], 0);
      const prevSettle = toNum(vals[7], 0) || price;
      const chg = price - prevSettle;
      const chgPct = prevSettle ? (chg / prevSettle) * 100 : 0;
      const dPart = String(vals[12] || "").trim();
      const tPart = String(vals[6] || "").trim();
      items[lhs] = {
        key: lhs,
        name: meta.name,
        short_name: meta.short_name,
        price: round2(price),
        chg_pct: round2(chgPct),
        chg: round2(chg),
        time: `${dPart} ${tPart}`.trim(),
        status: isWithinMinutesBJT(dPart, tPart, 15) ? "交易中" : "已收盘",
        source: "sina",
      };
    } else if (lhs.startsWith("znb_") && vals.length >= 8) {
      // znb_NKY / znb_KOSPI: name,price,chg,chg_pct,local_hm,ts,date,time,...
      const price = toNum(vals[1], 0);
      const chg = toNum(vals[2], 0);
      const chgPct = toNum(vals[3], 0);
      const dPart = String(vals[6] || bjtToday).trim();
      const tPart = String(vals[7] || "").trim();
      items[lhs] = {
        key: lhs,
        name: meta.name,
        short_name: meta.short_name,
        price: round2(price),
        chg_pct: round2(chgPct),
        chg: round2(chg),
        time: `${dPart} ${tPart}`.trim(),
        status: isWithinMinutesBJT(dPart, tPart, 15) ? "交易中" : "已收盘",
        source: "sina",
      };
    }
  }
  return items;
}

async function fetchGlobal6() {
  let items = {};
  try {
    items = await fetchGlobalFromEastmoney();
  } catch (_) {
    items = await fetchGlobalFromSina();
  }
  return {
    items,
    sentiment: classifyGlobalSentiment(items),
  };
}

function buildFlowPayload(dateStr, updatedAt, isIntraday, superLargeYuan, mainYuan, largeYuan, retailYuan, source) {
  const toYi = (v) => round2(v / 1e8);
  return {
    date: dateStr,
    updated_at: updatedAt,
    is_intraday: Boolean(isIntraday),
    super_large_yi: toYi(superLargeYuan),
    main_yi: toYi(mainYuan),
    large_yi: toYi(largeYuan),
    retail_yi: toYi(retailYuan),
    source,
  };
}

async function fetchMarketFlowFromUlist() {
  const url =
    "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f2,f3,f12,f14,f62,f66,f72,f78,f84&secids=1.000001,0.399001";
  const res = await fetchWithTimeout(url, {
    headers: { "User-Agent": "Mozilla/5.0", Referer: "https://data.eastmoney.com/" },
  });
  if (!res.ok) throw new Error(`EM flow ulist HTTP ${res.status}`);
  const data = await res.json();
  const rows = data?.data?.diff || [];
  if (rows.length < 2) throw new Error("EM flow ulist incomplete");
  let superLarge = 0;
  let mainFlow = 0;
  let largeFlow = 0;
  let retailFlow = 0;
  for (const r of rows) {
    if (r.f62 === "-" || r.f66 === "-" || r.f72 === "-" || r.f78 === "-" || r.f84 === "-") {
      throw new Error("EM flow ulist empty fields");
    }
    mainFlow += toNum(r.f62, 0);
    superLarge += toNum(r.f66, 0);
    largeFlow += toNum(r.f72, 0);
    retailFlow += toNum(r.f78, 0) + toNum(r.f84, 0);
  }
  if (superLarge === 0 && mainFlow === 0 && largeFlow === 0 && retailFlow === 0) {
    throw new Error("EM flow ulist all zero");
  }
  const nowStr = nowBJTString();
  return buildFlowPayload(nowStr.slice(0, 10), nowStr.slice(11, 16), true, superLarge, mainFlow, largeFlow, retailFlow, "eastmoney_ulist");
}

async function fetchMarketFlowFromKline(baseUrl, klt, isIntraday, sourceTag) {
  const fetchOne = async (secid) => {
    const url = `${baseUrl}?lmt=1&klt=${klt}&secid=${secid}&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56`;
    const res = await fetchWithTimeout(url, {
      headers: { "User-Agent": "Mozilla/5.0", Referer: "https://data.eastmoney.com/" },
    });
    if (!res.ok) throw new Error(`${sourceTag} HTTP ${res.status}`);
    const payload = await res.json();
    const klines = payload?.data?.klines || [];
    if (!klines.length) throw new Error(`${sourceTag} empty klines`);
    return String(klines[klines.length - 1]).split(",");
  };

  const [sh, sz] = await Promise.all([fetchOne("1.000001"), fetchOne("0.399001")]);
  // f51:time/date, f52:main, f53:small, f54:medium, f55:large, f56:super_large
  const ts = String(sh[0] || "");
  const dateStr = ts.slice(0, 10);
  const timePart = ts.length > 10 ? ts.slice(11, 16) : "15:00";
  const mainFlow = toNum(sh[1]) + toNum(sz[1]);
  const retailFlow = toNum(sh[2]) + toNum(sh[3]) + toNum(sz[2]) + toNum(sz[3]);
  const largeFlow = toNum(sh[4]) + toNum(sz[4]);
  const superLarge = toNum(sh[5]) + toNum(sz[5]);
  return buildFlowPayload(dateStr, timePart, isIntraday, superLarge, mainFlow, largeFlow, retailFlow, sourceTag);
}

function isBjtTradingNow() {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Shanghai",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    const isWeekday = map.weekday !== "Sat" && map.weekday !== "Sun";
    const h = Number(map.hour === "24" ? 0 : map.hour);
    const m = Number(map.minute);
    const mins = h * 60 + m;
    return isWeekday && ((mins >= 570 && mins <= 690) || (mins >= 780 && mins <= 900));
  } catch (_) {
    return false;
  }
}

async function fetchMarketFlow() {
  const trading = isBjtTradingNow();
  const attempts = trading
    ? [
        () => fetchMarketFlowFromUlist(),
        () =>
          fetchMarketFlowFromKline(
            "https://push2.eastmoney.com/api/qt/stock/fflow/kline/get",
            1,
            true,
            "eastmoney_fflow"
          ),
        () =>
          fetchMarketFlowFromKline(
            "https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get",
            101,
            false,
            "eastmoney_daykline"
          ),
      ]
    : [
        () =>
          fetchMarketFlowFromKline(
            "https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get",
            101,
            false,
            "eastmoney_daykline"
          ),
        () => fetchMarketFlowFromUlist(),
        () =>
          fetchMarketFlowFromKline(
            "https://push2.eastmoney.com/api/qt/stock/fflow/kline/get",
            1,
            false,
            "eastmoney_fflow"
          ),
      ];
  let lastErr = null;
  for (const fn of attempts) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("market flow unavailable");
}

async function fetchSocialSecurityBK0520() {
  const nowStr = nowBJTString();
  let price = null;
  let chgPct = null;
  let mainYi = null;
  let dateStr = nowStr.slice(0, 10);
  let source = "eastmoney_ulist";

  try {
    const ulistUrl =
      "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f2,f3,f4,f12,f14,f62&secids=90.BK0520";
    const res = await fetchWithTimeout(ulistUrl, {
      headers: { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" },
    });
    if (res.ok) {
      const data = await res.json();
      const row = (data?.data?.diff || [])[0];
      if (row) {
        if (row.f2 !== undefined && row.f2 !== "-") price = round2(toNum(row.f2, 0));
        if (row.f3 !== undefined && row.f3 !== "-") chgPct = round2(toNum(row.f3, 0));
        if (row.f62 !== undefined && row.f62 !== "-") mainYi = round2(toNum(row.f62, 0) / 1e8);
      }
    }
  } catch (_) {}

  if (price === null || chgPct === null || mainYi === null) {
    const quoteFallback = async () => {
      try {
        const res = await fetchWithTimeout(
          "https://push2.eastmoney.com/api/qt/stock/get?secid=90.BK0520&fields=f43,f57,f58,f60,f62,f169,f170",
          { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" } }
        );
        if (res.ok) {
          const d = (await res.json())?.data;
          if (d && d.f43 !== undefined && d.f43 !== "-") {
            return {
              price: round2(toNum(d.f43, 0) / 100),
              chgPct: round2(toNum(d.f170, 0) / 100),
              mainYi: d.f62 !== undefined && d.f62 !== "-" ? round2(toNum(d.f62, 0) / 1e8) : null,
              source: "eastmoney_stock_get",
            };
          }
        }
      } catch (_) {}
      const kRes = await fetchWithTimeout(
        "https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=90.BK0520&klt=101&fqt=1&lmt=1&end=20500101&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55,f56,f59",
        { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" } }
      );
      if (!kRes.ok) throw new Error(`BK0520 kline HTTP ${kRes.status}`);
      const klines = (await kRes.json())?.data?.klines || [];
      if (!klines.length) throw new Error("BK0520 empty klines");
      const parts = String(klines[klines.length - 1]).split(",");
      return {
        date: parts[0],
        price: round2(toNum(parts[2], 0)),
        chgPct: round2(toNum(parts[6], 0)),
        mainYi: null,
        source: "eastmoney_his_kline",
      };
    };

    const flowFallback = async () => {
      const endpoints = [
        ["https://push2.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=1&klt=1&secid=90.BK0520&fields1=f1,f2,f3,f7&fields2=f51,f52", "eastmoney_fflow"],
        ["https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=1&klt=101&secid=90.BK0520&fields1=f1,f2,f3,f7&fields2=f51,f52", "eastmoney_daykline"],
      ];
      for (const [url, tag] of endpoints) {
        try {
          const r = await fetchWithTimeout(url, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://data.eastmoney.com/" } });
          if (!r.ok) continue;
          const klines = (await r.json())?.data?.klines || [];
          if (!klines.length) continue;
          const parts = String(klines[klines.length - 1]).split(",");
          return { date: String(parts[0] || "").slice(0, 10), mainYi: round2(toNum(parts[1], 0) / 1e8), tag };
        } catch (_) {}
      }
      return null;
    };

    const [qRes, fRes] = await Promise.allSettled([
      price === null || chgPct === null ? quoteFallback() : Promise.resolve(null),
      mainYi === null ? flowFallback() : Promise.resolve(null),
    ]);
    if (qRes.status === "fulfilled" && qRes.value) {
      price = qRes.value.price;
      chgPct = qRes.value.chgPct;
      if (mainYi === null && qRes.value.mainYi !== null) mainYi = qRes.value.mainYi;
      if (qRes.value.date) dateStr = qRes.value.date;
      source = qRes.value.source;
    }
    if (fRes.status === "fulfilled" && fRes.value) {
      if (mainYi === null) mainYi = fRes.value.mainYi;
      if (fRes.value.date) dateStr = fRes.value.date;
    }
  }

  if (price === null && mainYi === null) {
    throw new Error("BK0520 社保重仓接口暂不可用");
  }
  return {
    code: "BK0520",
    name: "社保重仓",
    price,
    chg_pct: chgPct,
    main_yi: mainYi,
    date: dateStr,
    updated_at: nowStr.slice(11, 16),
    source,
  };
}

export async function onRequestGet() {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  };
  const [globalRes, flowRes, ssRes] = await Promise.allSettled([
    fetchGlobal6(),
    fetchMarketFlow(),
    fetchSocialSecurityBK0520(),
  ]);

  const body = {
    ok: globalRes.status === "fulfilled" || flowRes.status === "fulfilled" || ssRes.status === "fulfilled",
    fetched_at: nowBJTString(),
    global: globalRes.status === "fulfilled" ? globalRes.value : null,
    market_flow: flowRes.status === "fulfilled" ? flowRes.value : null,
    social_security: ssRes.status === "fulfilled" ? ssRes.value : null,
    errors: [],
  };
  if (globalRes.status === "rejected") body.errors.push(`global: ${globalRes.reason?.message || globalRes.reason}`);
  if (flowRes.status === "rejected") body.errors.push(`flow: ${flowRes.reason?.message || flowRes.reason}`);
  if (ssRes.status === "rejected") body.errors.push(`social_security: ${ssRes.reason?.message || ssRes.reason}`);

  return new Response(JSON.stringify(body), {
    status: body.ok ? 200 : 502,
    headers,
  });
}
