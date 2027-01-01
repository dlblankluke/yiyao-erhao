/* 「医药二号」4-Tab 策略终端逻辑：免密直入 + 顶部四模块切换 + 独立资金流代理 + 实盘 vs 严纪对比 */
(function () {
  "use strict";

  const APP_CACHE_VERSION = "2027-01-01-v52";
  const LS_CACHE_VERSION_KEY = "yiyao2_cache_version";
  const LS_RADAR_SCORES_KEY = "yiyao2_radar_scores_v1";
  const LS_LIVE_QUOTE_CACHE_KEY = "live_quote_cache";
  const LS_ORDERS_KEY = "yiyao2_pending_orders_v1";
  const LS_TRADE_SHOTS_KEY = "yiyao2_trade_screenshots_v1";
  const LS_TDX_SHOTS_KEY = "yiyao2_tdx_screenshots_v1";
  const LS_TDX_OVERRIDES_KEY = "yiyao2_tdx_overrides_v16";
  const LS_LOCAL_SIM_KEY = "yiyao2_local_sim_ledger_v16";
  const LS_PACKET_OVERRIDE_KEY = "yiyao2_packet_override_v16";
  const LS_FUNDFLOW_CACHE_KEY = "yiyao2_fundflow_cache_v16";

  let navChart = null;
  let navChartResizeObserver = null;
  let cachedState = null;
  let currentTab = "tab-a";
  let liveQuotes = {};
  let liveGlobal = null;
  let liveMarketFlow = null;
  let liveUpdatedAt = "";
  let lastLiveSuccessMs = 0;
  let lastRefreshTriggerMs = 0;
  let lastOffHoursMacroMs = 0;
  let liveTimer = null;
  let openingTToggledByUser = false;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtNum(v, digits = 2) {
    if (v === null || v === undefined || v === "" || Number.isNaN(Number(v))) return "--";
    return Number(v).toLocaleString("zh-CN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  function fmtSignedPct(v) {
    if (v === null || v === undefined || v === "" || Number.isNaN(Number(v))) return "--";
    const n = Math.abs(Number(v)) < 0.005 ? 0 : Number(v);
    return `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
  }

  function fmtSignedRmb(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return "--";
    const n = Math.abs(Number(v)) < 0.005 ? 0 : Number(v);
    return `${n > 0 ? "+" : ""}${fmtNum(n)} 元`;
  }

  function aShareColor(v) {
    const n = Math.abs(Number(v || 0)) < 0.005 ? 0 : Number(v || 0);
    if (n > 0) return "text-[#D92D3E]";
    if (n < 0) return "text-[#176B39]";
    return "text-[#606E80]";
  }

  function aSharePill(v, text) {
    const n = Math.abs(Number(v || 0)) < 0.005 ? 0 : Number(v || 0);
    const cls =
      n > 0
        ? "bg-[#FFF5F6] text-[#D92D3E]"
        : n < 0
        ? "bg-[#EEF9F2] text-[#176B39]"
        : "bg-[#F2F3F6] text-[#606E80]";
    return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums ${cls}">${escapeHtml(text)}</span>`;
  }

  function trafficLightClass(light) {
    if (light === "green") return "bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25";
    if (light === "red") return "bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/35";
    if (light === "neutral" || light === "white") return "bg-[#F2F3F6] text-[#606E80] border border-[#C3CED7]/60";
    return "bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/60";
  }

  function qinniuBadgeHtml(tdx, price) {
    if (!tdx || tdx.qinniu_line === undefined || tdx.qinniu_line === null || tdx.qinniu_line === "") return "";
    const line = Number(tdx.qinniu_line);
    if (!Number.isFinite(line) || line <= 0) return "";
    const kpZero = Number(tdx.kongpan_level || 0) <= 0 || Boolean(tdx.kongpan_intraday_zero);
    const boVal = tdx.feilong_bo !== undefined && tdx.feilong_bo !== null && tdx.feilong_bo !== "" ? Number(tdx.feilong_bo) : null;
    let state = String(tdx.qinniu_state || "").trim();
    if (!state) {
      const px = Number(price || 0);
      if (px > 0 && px < line) state = "临界破线预警";
      else if (kpZero) state = "线上零控盘过滤";
      else if (boVal !== null && boVal > 65) state = "踩线高波";
      else if (px > 0 && px <= line * 1.015) state = "买点2·回踩企稳";
      else state = "线上主升";
    }
    let cls = "bg-[#F2F3F6] text-[#606E80] border border-[#C3CED7]/60";
    if (/已清|剔除/.test(state)) {
      cls = "bg-[#F2F3F6] text-[#606E80] border border-[#C3CED7]/60";
    } else if (/破线|微破|卖点1/.test(state)) {
      cls = "bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/35";
    } else if (/零控盘|临近买点|高波|过滤/.test(state)) {
      cls = "bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/60";
    } else if (/主升|买点1|买点2/.test(state)) {
      cls = "bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25";
    }
    return `<span class="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold tabular-nums whitespace-nowrap ${cls}">擒牛线 ${fmtNum(line, 2)} · ${escapeHtml(state)}</span>`;
  }

  function toneBadgeClass(tone) {
    switch (tone) {
      case "positive":
        return "bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25";
      case "danger":
        return "bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/35";
      case "warning":
        return "bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/60";
      case "muted":
        return "bg-[#F2F3F6] text-[#606E80] border border-[#C3CED7]/60";
      default:
        return "bg-[#F0F4FF] text-[#2849C8] border border-[#C2D0FF]";
    }
  }

  function lsGet(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function lsSet(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
      return true;
    } catch (e) {
      alert("浏览器本地存储空间不足，请删除几张旧截图后重试。");
      return false;
    }
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 4000) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      return await fetch(url, { ...options, signal: ctrl ? ctrl.signal : options.signal });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function formatLocalTimeHHMMSS(d = new Date()) {
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }

  function persistLiveQuoteCache() {
    try {
      localStorage.setItem(
        LS_LIVE_QUOTE_CACHE_KEY,
        JSON.stringify({
          quotes: liveQuotes,
          global: liveGlobal,
          market_flow: liveMarketFlow,
          updated_at: liveUpdatedAt,
          updated_ts: lastLiveSuccessMs,
        })
      );
    } catch (_) {}
  }

  function restoreLiveQuoteCache() {
    try {
      const raw = localStorage.getItem(LS_LIVE_QUOTE_CACHE_KEY);
      if (!raw) return false;
      const c = JSON.parse(raw);
      if (!c || typeof c !== "object") return false;
      if (c.quotes && typeof c.quotes === "object" && Object.keys(c.quotes).length) {
        liveQuotes = c.quotes;
      }
      if (c.global && typeof c.global === "object") liveGlobal = c.global;
      if (isValidFundFlow(c.market_flow)) liveMarketFlow = c.market_flow;
      if (c.updated_at) liveUpdatedAt = String(c.updated_at);
      if (Number.isFinite(Number(c.updated_ts))) lastLiveSuccessMs = Number(c.updated_ts);
      return Boolean(liveUpdatedAt);
    } catch (_) {
      return false;
    }
  }

  function markLiveUpdated() {
    lastLiveSuccessMs = Date.now();
    liveUpdatedAt = formatLocalTimeHHMMSS(new Date(lastLiveSuccessMs));
    persistLiveQuoteCache();
  }

  async function fetchJson(path) {
    const res = await fetchWithTimeout(`${path}?t=${Date.now()}`, { cache: "no-store" }, 4000);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
    return res.json();
  }

  async function loadAllData() {
    if (window.location.protocol === "file:" && window.__YIYAO2_DATA__) {
      return window.__YIYAO2_DATA__;
    }
    try {
      const [config, ledger, navHistory] = await Promise.all([
        fetchJson("data/config.json"),
        fetchJson("data/portfolio_ledger.json"),
        fetchJson("data/nav_history.json"),
      ]);
      let daily = null;
      try {
        daily = await fetchJson("data/daily_data.json");
      } catch (_) {
        daily = null;
      }
      return { config, ledger, navHistory, daily };
    } catch (err) {
      if (window.__YIYAO2_DATA__) return window.__YIYAO2_DATA__;
      throw err;
    }
  }

  async function fetchLiveTencentQuotes(config) {
    if (!config) return {};
    const codes = [];
    Object.values(config.stocks || {}).forEach((s) => {
      if (s.tx_code) codes.push(s.tx_code);
    });
    (config.thermometers || []).forEach((t) => {
      if (t.tx_code) codes.push(t.tx_code);
    });
    (config.sector_vanes || []).forEach((grp) => {
      (grp.items || []).forEach((it) => {
        if (it.tx_code) codes.push(it.tx_code);
      });
    });
    codes.push("sz399989");
    const uniqueCodes = Array.from(new Set(codes));
    if (!uniqueCodes.length) return {};

    const url = `https://qt.gtimg.cn/q=${uniqueCodes.join(",")}&_t=${Date.now()}`;
    const res = await fetchWithTimeout(url, { cache: "no-store" }, 4000);
    if (!res.ok) throw new Error(`行情接口 HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    let text = "";
    try {
      text = new TextDecoder("gbk").decode(buf);
    } catch (_) {
      text = new TextDecoder("utf-8").decode(buf);
    }

    const parsed = {};
    text.split(/\r?\n/).forEach((line) => {
      const idx = line.indexOf('="');
      if (idx === -1) return;
      const payload = line.slice(idx + 2).replace(/";?\s*$/, "");
      const parts = payload.split("~");
      if (parts.length < 39) return;
      const code = (parts[2] || "").trim();
      const prevClose = Number(parts[4] || 0);
      const openPx = Number(parts[5] || 0);
      const rawPx = Number(parts[3] || 0);
      const price = rawPx > 0 ? rawPx : openPx > 0 ? openPx : prevClose;
      let chgPct = Number(parts[32] || 0);
      if (rawPx === 0 && price > 0 && prevClose > 0) {
        chgPct = Math.round(((price - prevClose) / prevClose) * 10000) / 100;
      }
      parsed[code] = {
        code,
        name: (parts[1] || "").trim(),
        price,
        prev_close: prevClose,
        chg_pct: chgPct,
        amount_wan: Number(parts[37] || 0),
        turnover_pct: Number(parts[38] || 0),
        vol_ratio: parts.length > 49 ? Number(parts[49] || 0) : 0,
      };
    });

    if (parsed["399989"] && !parsed["BK0727"]) {
      parsed["BK0727"] = { ...parsed["399989"], code: "BK0727", name: "中证医疗(实时)" };
    }
    if (Object.keys(parsed).length) {
      liveQuotes = parsed;
      markLiveUpdated();
    }
    return parsed;
  }

  function buildGlobalSentimentClient(items) {
    const orderKeys = ["gb_ixic", "gb_inx", "gb_dji", "hf_CHA50CFD", "znb_NKY", "znb_KOSPI"];
    const valid = orderKeys.map((k) => items[k]).filter((it) => it && Number.isFinite(Number(it.chg_pct)));
    if (!valid.length) {
      return {
        label: "待抓取",
        tone: "neutral",
        avg_pct: 0,
        reason: "外围指数暂未返回数据，聚焦核心标的均线支撑与量价节奏",
      };
    }
    const avgPct = Math.round((valid.reduce((s, it) => s + Number(it.chg_pct || 0), 0) / valid.length) * 100) / 100;
    const usVals = ["gb_ixic", "gb_inx", "gb_dji"].map((k) => items[k]).filter(Boolean);
    const apacVals = ["hf_CHA50CFD", "znb_NKY", "znb_KOSPI"].map((k) => items[k]).filter(Boolean);
    const usAvg = usVals.length ? usVals.reduce((s, it) => s + Number(it.chg_pct || 0), 0) / usVals.length : avgPct;
    const apacAvg = apacVals.length ? apacVals.reduce((s, it) => s + Number(it.chg_pct || 0), 0) / apacVals.length : avgPct;
    const a50 = Number(items.hf_CHA50CFD?.chg_pct || 0);
    const signedAvg = `${avgPct >= 0 ? "+" : ""}${avgPct.toFixed(2)}%`;

    if (usAvg >= 0.45 && apacAvg >= 0.35 && avgPct >= 0.5) {
      return { label: "顺风", tone: "positive", avg_pct: avgPct, reason: `美股与亚太共振走强（6指均值 ${signedAvg}），留意高开承接忌盲目追高` };
    }
    if (avgPct >= 0.35 || (a50 >= 0.4 && usAvg >= 0.2)) {
      return { label: "偏暖", tone: "positive", avg_pct: avgPct, reason: `外围情绪整体偏暖（6指均值 ${signedAvg}），关注核心池顺势承接节奏` };
    }
    if (avgPct <= -0.5 || a50 <= -1.0 || (usAvg <= -0.8 && apacAvg <= -0.4)) {
      return { label: "冰点避险", tone: "danger", avg_pct: avgPct, reason: `外围承压偏弱（6指均值 ${signedAvg}），严守10:00前不买铁律` };
    }
    return { label: "中性", tone: "neutral", avg_pct: avgPct, reason: `外围分化温和（6指均值 ${signedAvg}），聚焦核心标的均线支撑与量价节奏` };
  }

  function isValidFundFlow(f) {
    if (!f || typeof f !== "object") return false;
    const keys = ["super_large_yi", "main_yi", "large_yi", "retail_yi"];
    return keys.every((k) => f[k] !== null && f[k] !== undefined && f[k] !== "" && Number.isFinite(Number(f[k])));
  }

  function loadFundFlowCache() {
    const cached = lsGet(LS_FUNDFLOW_CACHE_KEY, null);
    return isValidFundFlow(cached) ? cached : null;
  }

  function saveFundFlowCache(flow) {
    if (!isValidFundFlow(flow)) return;
    try {
      const sess = getChinaMarketSession(cachedState?.config?.holidays || []);
      const payload = { ...flow, cached_at: sess.hhmmss };
      localStorage.setItem(LS_FUNDFLOW_CACHE_KEY, JSON.stringify(payload));
    } catch (_) {}
  }

  async function fetchLiveFundFlow() {
    if (window.location.protocol !== "file:") {
      try {
        const res = await fetchWithTimeout(`/api/fundflow?_t=${Date.now()}`, { cache: "no-store" }, 7500);
        const ct = res.headers.get("content-type") || "";
        if (res.ok && ct.includes("application/json")) {
          const data = await res.json();
          if (data?.ok && isValidFundFlow(data)) {
            liveMarketFlow = {
              date: data.date,
              updated_at: data.updated_at || "15:00",
              is_intraday: Boolean(data.is_intraday),
              super_large_yi: Number(data.super_large_yi),
              main_yi: Number(data.main_yi),
              large_yi: Number(data.large_yi),
              retail_yi: Number(data.retail_yi),
              source: data.source || "api_fundflow",
              cached_at: getChinaMarketSession(cachedState?.config?.holidays || []).hhmmss,
            };
            saveFundFlowCache(liveMarketFlow);
            markLiveUpdated();
            return true;
          }
        }
      } catch (_) {
        // Fall through to daykline fallback only on local file preview
      }
      return false;
    }

    try {
      const makeUrl = (secid) =>
        `https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=1&klt=101&secid=${secid}&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&_t=${Date.now()}`;
      const [shRes, szRes] = await Promise.all([
        fetchWithTimeout(makeUrl("1.000001"), {}, 4000),
        fetchWithTimeout(makeUrl("0.399001"), {}, 4000),
      ]);
      if (!shRes.ok || !szRes.ok) return false;
      const [shJson, szJson] = await Promise.all([shRes.json(), szRes.json()]);
      const shRows = shJson?.data?.klines || [];
      const szRows = szJson?.data?.klines || [];
      if (!shRows.length || !szRows.length) return false;
      const sh = String(shRows[shRows.length - 1]).split(",");
      const sz = String(szRows[szRows.length - 1]).split(",");
      const toYi = (v) => Math.round((v / 1e8) * 100) / 100;
      const candidate = {
        date: sh[0].slice(0, 10),
        updated_at: "15:00",
        is_intraday: false,
        super_large_yi: toYi(Number(sh[5] || 0) + Number(sz[5] || 0)),
        main_yi: toYi(Number(sh[1] || 0) + Number(sz[1] || 0)),
        large_yi: toYi(Number(sh[4] || 0) + Number(sz[4] || 0)),
        retail_yi: toYi(Number(sh[2] || 0) + Number(sh[3] || 0) + Number(sz[2] || 0) + Number(sz[3] || 0)),
        source: "eastmoney_daykline_direct",
        cached_at: getChinaMarketSession(cachedState?.config?.holidays || []).hhmmss,
      };
      if (isValidFundFlow(candidate)) {
        liveMarketFlow = candidate;
        saveFundFlowCache(liveMarketFlow);
        markLiveUpdated();
        return true;
      }
    } catch (_) {}
    return false;
  }

  async function fetchLiveMacroAndFlow() {
    if (window.location.protocol !== "file:") {
      try {
        const res = await fetchWithTimeout(`/api/live-macro?_t=${Date.now()}`, { cache: "no-store" }, 7500);
        const ct = res.headers.get("content-type") || "";
        if (res.ok && ct.includes("application/json")) {
          const data = await res.json();
          if (data?.global?.items && Object.keys(data.global.items).length) {
            liveGlobal = data.global;
          }
          if (isValidFundFlow(data?.market_flow)) {
            liveMarketFlow = {
              ...data.market_flow,
              cached_at: getChinaMarketSession(cachedState?.config?.holidays || []).hhmmss,
            };
            saveFundFlowCache(liveMarketFlow);
          }
          if (data?.ok) {
            markLiveUpdated();
            return true;
          }
        }
      } catch (_) {
        // Fall through to fast US Tencent fallback without blocking on slow Eastmoney direct endpoints
      }
    }

    let updated = false;
    const isFilePreview = window.location.protocol === "file:";
    const flowTask = isFilePreview
      ? (async () => {
          const makeUrl = (secid) =>
            `https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=1&klt=101&secid=${secid}&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&_t=${Date.now()}`;
          const [shRes, szRes] = await Promise.all([
            fetchWithTimeout(makeUrl("1.000001"), {}, 4000),
            fetchWithTimeout(makeUrl("0.399001"), {}, 4000),
          ]);
          if (!shRes.ok || !szRes.ok) return;
          const [shJson, szJson] = await Promise.all([shRes.json(), szRes.json()]);
          const shRows = shJson?.data?.klines || [];
          const szRows = szJson?.data?.klines || [];
          if (!shRows.length || !szRows.length) return;
          const sh = String(shRows[shRows.length - 1]).split(",");
          const sz = String(szRows[szRows.length - 1]).split(",");
          const toYi = (v) => Math.round((v / 1e8) * 100) / 100;
          const candidate = {
            date: sh[0].slice(0, 10),
            updated_at: "15:00",
            is_intraday: false,
            super_large_yi: toYi(Number(sh[5] || 0) + Number(sz[5] || 0)),
            main_yi: toYi(Number(sh[1] || 0) + Number(sz[1] || 0)),
            large_yi: toYi(Number(sh[4] || 0) + Number(sz[4] || 0)),
            retail_yi: toYi(Number(sh[2] || 0) + Number(sh[3] || 0) + Number(sz[2] || 0) + Number(sz[3] || 0)),
            source: "eastmoney_daykline_direct",
            cached_at: getChinaMarketSession(cachedState?.config?.holidays || []).hhmmss,
          };
          if (isValidFundFlow(candidate)) {
            liveMarketFlow = candidate;
            saveFundFlowCache(liveMarketFlow);
            updated = true;
          }
        })()
      : Promise.resolve();

    const usTask = (async () => {
      const res = await fetchWithTimeout(`https://qt.gtimg.cn/q=usIXIC,usINX,usDJI&_t=${Date.now()}`, { cache: "no-store" }, 4000);
      if (!res.ok) return;
      const buf = await res.arrayBuffer();
      let txt = "";
      try {
        txt = new TextDecoder("gbk").decode(buf);
      } catch (_) {
        txt = new TextDecoder("utf-8").decode(buf);
      }
      const usMap = {
        usIXIC: { key: "gb_ixic", short_name: "纳斯达克" },
        usINX: { key: "gb_inx", short_name: "标普500" },
        usDJI: { key: "gb_dji", short_name: "道琼斯" },
      };
      const items = { ...(liveGlobal?.items || {}) };
      txt.split(/\r?\n/).forEach((line) => {
        const idx = line.indexOf('="');
        if (idx === -1) return;
        const rawKey = line.slice(0, idx).replace("v_", "").trim();
        const meta = usMap[rawKey];
        if (!meta) return;
        const parts = line.slice(idx + 2).replace(/";?\s*$/, "").split("~");
        if (parts.length < 34) return;
        items[meta.key] = {
          key: meta.key,
          name: meta.short_name,
          short_name: meta.short_name,
          price: Math.round(Number(parts[3] || 0) * 100) / 100,
          chg_pct: Math.round(Number(parts[32] || 0) * 100) / 100,
          chg: Math.round(Number(parts[31] || 0) * 100) / 100,
          status: items[meta.key]?.status || "实时",
        };
        updated = true;
      });
      if (Object.keys(items).length) {
        liveGlobal = { items, sentiment: buildGlobalSentimentClient(items) };
      }
    })();

    await Promise.allSettled([flowTask, usTask]);
    if (updated) {
      markLiveUpdated();
    }
    return updated;
  }

  async function refreshLiveOnly(force = false, options = {}) {
    if (!cachedState?.config) return;
    const nowMs = Date.now();
    if (!force && nowMs - lastRefreshTriggerMs < 1500) return;
    lastRefreshTriggerMs = nowMs;

    const renderNow = () => {
      if (cachedState) renderAll(cachedState);
    };

    try {
      if (options.macroOnly) {
        await fetchLiveMacroAndFlow()
          .then((ok) => {
            if (ok) renderNow();
          })
          .catch(() => {});
        return;
      }
      const t1 = fetchLiveTencentQuotes(cachedState.config)
        .then((q) => {
          if (q && Object.keys(q).length) renderNow();
        })
        .catch(() => {});
      const t2 = fetchLiveFundFlow()
        .then((ok) => {
          if (ok) renderNow();
        })
        .catch(() => {});
      const t3 = fetchLiveMacroAndFlow()
        .then((ok) => {
          if (ok) renderNow();
        })
        .catch(() => {});

      await Promise.allSettled([t1, t2, t3]);
    } catch (err) {
      console.warn("Live quote refresh skipped:", err);
    }
  }

  function startLivePolling() {
    if (liveTimer) clearInterval(liveTimer);
    liveTimer = setInterval(() => {
      const toggle = document.getElementById("live-auto-toggle");
      if (!toggle || !toggle.checked || document.visibilityState !== "visible") return;
      const session = getChinaMarketSession(cachedState?.config?.holidays || []);
      if (session.isTrading || session.isAuction) {
        refreshLiveOnly(false);
        return;
      }
      const nowMs = Date.now();
      if (nowMs - lastOffHoursMacroMs >= 60000) {
        lastOffHoursMacroMs = nowMs;
        refreshLiveOnly(false, { macroOnly: true });
      }
    }, 10000);
  }

  function getEffectiveLedger(baseLedger) {
    const sim = lsGet(LS_LOCAL_SIM_KEY, null);
    let ledger =
      sim && (sim.base_trades_len ?? 0) === (baseLedger.trades || []).length
        ? JSON.parse(JSON.stringify(sim.ledger))
        : JSON.parse(JSON.stringify(baseLedger));

    const ov = lsGet(LS_PACKET_OVERRIDE_KEY, null);
    if (ov && (ov.base_trades_len ?? 0) === (baseLedger.trades || []).length) {
      if (ov.strategy_date) ledger._packet_date = ov.strategy_date;
      if (ov.packet_type) ledger._packet_type = ov.packet_type;
      if (ov.last_trading_date && (!ledger.last_trading_date || ov.last_trading_date > String(ledger.last_trading_date))) {
        Object.values(ledger.holdings || {}).forEach((h) => {
          h.sellable_shares = Number(h.total_shares || 0);
          h.bought_today_shares = 0;
        });
        ledger.last_trading_date = ov.last_trading_date;
      }
      if (ov.cash !== null && ov.cash !== undefined) {
        ledger.cash = Number(ov.cash);
      }
      if (ov.sellable_overrides) {
        Object.keys(ov.sellable_overrides).forEach((c) => {
          if (ledger.holdings?.[c]) {
            ledger.holdings[c].sellable_shares = Number(ov.sellable_overrides[c]);
          }
        });
      }
      if (ov.holding_strategies && Object.keys(ov.holding_strategies).length) {
        ledger.holding_strategies = { ...(ledger.holding_strategies || {}), ...ov.holding_strategies };
      }
      if (ov.watchlist && ov.watchlist.length) {
        ledger.watchlist = ov.watchlist;
      }
      if (ov.tdx_indicators && Object.keys(ov.tdx_indicators).length) {
        ledger.tdx_indicators = { ...(ledger.tdx_indicators || {}), ...ov.tdx_indicators };
      }
    }
    return ledger;
  }

  function getEffectiveConfig(baseConfig, baseLedger) {
    const ov = lsGet(LS_PACKET_OVERRIDE_KEY, null);
    if (ov && (ov.base_trades_len ?? 0) === (baseLedger?.trades || []).length) {
      const next = { ...baseConfig };
      if (ov.events?.length) next.events = ov.events;
      if (ov.social_security && Object.keys(ov.social_security).length) {
        next.social_security = { ...(baseConfig.social_security || {}), ...ov.social_security };
      }
      return next;
    }
    return baseConfig;
  }

  function parseRangeAndCondClient(segment) {
    const seg = String(segment || "").trim();
    const m = seg.match(/(\d+(?:\.\d+)?)\s*[-–~]\s*(\d+(?:\.\d+)?)(.*)/);
    if (!m) return { low: 0, high: 0, cond: seg };
    const a = Number(m[1]), b = Number(m[2]);
    return {
      low: Math.min(a, b),
      high: Math.max(a, b),
      cond: (m[3] || "").replace(/^[\s：:|]+|[\s：:|]+$/g, "") || "按区间执行",
    };
  }

  function parseAndSavePacketClient(text, baseLedger) {
    const lines = String(text || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!lines.length) throw new Error("请先粘贴策略文本包内容");

    const packetType = text.includes("09:25") ? "morning_0925" : text.includes("15:00") ? "close_1500" : "custom";
    let packetDate = getChinaDateStr();
    for (const ln of lines.slice(0, 5)) {
      const md = ln.match(/(\d{4}-\d{2}-\d{2})/);
      if (md) {
        packetDate = md[1];
        break;
      }
    }

    const existing = lsGet(LS_PACKET_OVERRIDE_KEY, null);
    const sameBase = existing && (existing.base_trades_len ?? 0) === (baseLedger.trades || []).length;
    const ov = sameBase
      ? JSON.parse(JSON.stringify(existing))
      : {
          base_trades_len: (baseLedger.trades || []).length,
          holding_strategies: {},
          tdx_indicators: {},
          sellable_overrides: {},
        };

    ov.strategy_date = packetDate;
    ov.packet_type = packetType;
    ov.last_trading_date = packetDate;

    let section = "";
    const parsedWatchlist = [];
    const parsedEvents = [];
    let cntStrategies = 0, cntTdx = 0;

    for (const ln of lines) {
      if (ln.startsWith("【") || /^日期[:：]/.test(ln)) continue;
      if (ln.startsWith("[") && ln.endsWith("]")) {
        section = ln.slice(1, -1).trim();
        continue;
      }

      if (section === "账户校准") {
        const mc = ln.match(/可用现金[:：]\s*([0-9]+(?:\.[0-9]+)?)/);
        if (mc) ov.cash = Math.round(Number(mc[1]) * 100) / 100;
        const ms = ln.match(/可卖老仓\s*(\d{6})[:：]\s*(\d+)/);
        if (ms) ov.sellable_overrides[ms[1]] = Number(ms[2]);
        continue;
      }

      if (["事件提醒", "重要事件", "事件胶囊"].includes(section)) {
        if (ln.includes("|")) {
          const p = ln.split("|").map((s) => s.trim());
          if (p.length >= 2) {
            let evDate = packetDate;
            if (!p[0].includes("今日") && !p[0].includes("今天")) {
              const mf = p[0].match(/(\d{4}-\d{2}-\d{2})/);
              const ms = p[0].match(/(\d{1,2})-(\d{1,2})/);
              if (mf) evDate = mf[1];
              else if (ms) evDate = `${packetDate.slice(0, 4)}-${ms[1].padStart(2, "0")}-${ms[2].padStart(2, "0")}`;
            }
            const cm = ((p[3] || "") + p[1] + (p[2] || "")).match(/(\d{6})/);
            parsedEvents.push({ date: evDate, title: p[1], detail: p[2] || "", code: cm ? cm[1] : "" });
          }
        } else {
          let evDate = packetDate;
          let rest = ln;
          const mf = rest.match(/^(\d{4}-\d{2}-\d{2})\s*(.*)$/);
          if (mf) {
            evDate = mf[1];
            rest = mf[2].trim();
          } else if (rest.startsWith("今日") || rest.startsWith("今天")) {
            rest = rest.replace(/^(?:今日|今天)\s*[:：]?\s*/, "").trim();
          }
          if (rest) {
            const cm = rest.match(/(\d{6})/);
            parsedEvents.push({ date: evDate, title: rest, detail: "", code: cm ? cm[1] : "" });
          }
        }
        continue;
      }

      if (section === "持仓策略") {
        const p = ln.split("|").map((s) => s.trim());
        const mc = (p[0] || "").match(/(\d{6})/);
        if (p.length < 6 || !mc) continue;
        const code = mc[1];
        const stance = p[1];
        const b = parseRangeAndCondClient(p[2]);
        const s = parseRangeAndCondClient(p[3]);
        const tone = /禁|撤|风险/.test(stance)
          ? "danger"
          : /守|观望|谨慎|等/.test(stance)
          ? "warning"
          : /锁仓|正T|低吸|进攻/.test(stance)
          ? "positive"
          : "neutral";
        ov.holding_strategies[code] = {
          strategy_date: packetDate,
          stance,
          stance_tone: tone,
          buy_t_low: b.low,
          buy_t_high: b.high,
          buy_t_cond: b.cond,
          sell_t_low: s.low,
          sell_t_high: s.high,
          sell_t_cond: s.cond,
          t_opportunity: p[4],
          key_levels: p[5],
        };
        cntStrategies += 1;
        continue;
      }

      if (section === "观察个股") {
        const p = ln.split("|").map((s) => s.trim());
        const mc = (p[0] || "").match(/(\d{6})/);
        if (p.length < 6 || !mc) continue;
        const b = parseRangeAndCondClient(p[3]);
        const msh = (p[4] || "").match(/(\d+)/);
        parsedWatchlist.push({
          code: mc[1],
          name: p[1],
          role_tag: p[2],
          buy_low: b.low,
          buy_high: b.high,
          plan_shares: msh ? Number(msh[1]) : 100,
          strategy_note: p[5],
        });
        continue;
      }

      if (["社保风向", "社保配置"].includes(section)) {
        const mkv = ln.match(/^(周期|稳健底仓|新进增持|池内社保背书|池内背书|备注|注)[:：]\s*(.+)$/);
        if (!mkv) continue;
        const k = mkv[1], val = mkv[2].trim();
        ov.social_security = ov.social_security || {};
        if (k === "周期") ov.social_security.period_badge = val;
        else if (k === "稳健底仓") {
          if (val.includes("|")) {
            const parts = val.split("|");
            ov.social_security.base_label = parts[0].trim();
            ov.social_security.base_detail = parts.slice(1).join("|").trim();
          } else {
            const mp = val.match(/^([^（(]+)[（(]([^）)]+)[）)]$/);
            if (mp) {
              ov.social_security.base_label = mp[1].trim();
              ov.social_security.base_detail = mp[2].trim();
            } else {
              ov.social_security.base_label = val;
            }
          }
        } else if (k === "新进增持") {
          const secs = val.split(/[·、/,，]+/).map((s) => s.trim()).filter(Boolean);
          if (secs.length) ov.social_security.add_sectors = secs;
        } else if (k === "池内社保背书" || k === "池内背书") {
          ov.social_security.pool_endorse = val;
        } else if (k === "备注" || k === "注") {
          ov.social_security.footnote = val.startsWith("注") ? val : `注：${val}`;
        }
        continue;
      }

      if (section === "通达信指标") {
        const mh = ln.match(/(\d{6})/);
        if (!mh) continue;
        const code = mh[1];
        const cur = { ...(baseLedger.tdx_indicators?.[code] || {}), ...(ov.tdx_indicators?.[code] || {}), updated_at: packetDate };
        const mfl = ln.match(/波\s*(-?\d+(?:\.\d+)?)\s*\/\s*段\s*(-?\d+(?:\.\d+)?)/);
        if (mfl) {
          cur.feilong_bo = Number(mfl[1]);
          cur.feilong_duan = Number(mfl[2]);
        }
        cur.feilong_s_signal = /(?:红色\s*S|S信号|\bS\b)/.test(ln);
        const mkp = ln.match(/控盘\s*(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)/);
        if (mkp) {
          cur.kongpan_level = Number(mkp[1]);
          cur.kongpan_degree = Number(mkp[2]);
          cur.kongpan_intraday_zero = cur.kongpan_level <= 0 || ln.includes("归零");
        }
        const mhot = ln.match(/游资\s*([+-]?\d+(?:\.\d+)?)/);
        const mret = ln.match(/散户\s*([+-]?\d+(?:\.\d+)?)/);
        const mcost = ln.match(/成本\s*(\d+(?:\.\d+)?)/);
        if (mhot) cur.zhuoyao_hot = Number(mhot[1]);
        if (mret) cur.zhuoyao_retail = Number(mret[1]);
        if (mcost) cur.main_cost = Number(mcost[1]);
        ov.tdx_indicators[code] = cur;
        cntTdx += 1;
      }
    }

    if (parsedWatchlist.length) ov.watchlist = parsedWatchlist;
    if (parsedEvents.length) ov.events = parsedEvents;

    if (!cntStrategies && !parsedWatchlist.length && !cntTdx && !parsedEvents.length && !ov.social_security && ov.cash === undefined) {
      throw new Error("未识别到有效策略区块，请确认包含 [持仓策略] / [观察个股] / [通达信指标] / [事件提醒] / [社保风向]");
    }
    lsSet(LS_PACKET_OVERRIDE_KEY, ov);
    return { packetDate, cntStrategies, cntWatch: parsedWatchlist.length, cntTdx, cntEvents: parsedEvents.length };
  }

  function getChinaMarketSession(holidays = []) {
    let dateStr = "";
    let weekday = "";
    let hour = 0;
    let minute = 0;
    let second = 0;
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Shanghai",
        weekday: "short",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).formatToParts(new Date());
      const map = {};
      for (const p of parts) map[p.type] = p.value;
      dateStr = `${map.year}-${map.month}-${map.day}`;
      weekday = map.weekday || "";
      hour = Number(map.hour === "24" ? 0 : map.hour);
      minute = Number(map.minute);
      second = Number(map.second);
    } catch (_) {
      const d = new Date(Date.now() + 8 * 3600 * 1000);
      dateStr = d.toISOString().slice(0, 10);
      const day = d.getUTCDay();
      weekday = day === 0 ? "Sun" : day === 6 ? "Sat" : "Mon";
      hour = d.getUTCHours();
      minute = d.getUTCMinutes();
      second = d.getUTCSeconds();
    }
    const hhmmss = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}`;
    const isHoliday = Array.isArray(holidays) && holidays.includes(dateStr);
    const isTradingDay = weekday !== "Sat" && weekday !== "Sun" && !isHoliday;
    const mins = hour * 60 + minute;

    const hasOpenedToday = isTradingDay && mins >= 555;
    if (isTradingDay && mins >= 555 && mins <= 565) {
      return { phase: "集合竞价", isTrading: false, isAuction: true, hasOpenedToday, dateStr, hhmmss };
    }
    if (isTradingDay && ((mins >= 570 && mins <= 690) || (mins >= 780 && mins <= 900))) {
      return { phase: "盘中实时行情", isTrading: true, isAuction: false, hasOpenedToday, dateStr, hhmmss };
    }
    return { phase: "已收盘", isTrading: false, isAuction: false, hasOpenedToday, dateStr, hhmmss };
  }

  function getChinaDateStr() {
    return getChinaMarketSession().dateStr;
  }

  function computeSnapshotClient(ledger, daily, config) {
    const matrix = daily?.monitoring_matrix || [];
    const priceMap = {};
    matrix.forEach((r) => {
      if (r.price > 0) priceMap[r.code] = { price: r.price, chg_pct: r.chg_pct };
    });
    Object.keys(liveQuotes).forEach((code) => {
      if (liveQuotes[code]?.price > 0) {
        priceMap[code] = { price: liveQuotes[code].price, chg_pct: liveQuotes[code].chg_pct };
      }
    });

    // Preview T+1 auto-unlock when Beijing date moves past ledger.last_trading_date,
    // while keeping intraday bought_today_shares locked when viewing today's live snapshot.
    const chinaToday = getChinaDateStr();
    const isNewDayT1Unlocked = Boolean(ledger.last_trading_date && chinaToday > String(ledger.last_trading_date));
    const isTodayStrategy = Boolean(ledger.daily_strategy_date && chinaToday === String(ledger.daily_strategy_date));

    const holdings = Object.values(ledger.holdings || {}).filter((h) => h.total_shares > 0);
    let mv = 0;
    let pharma = 0;
    let shortMv = 0;
    let divi = 0;
    let cons = 0;
    const hList = holdings.map((h) => {
      const q = priceMap[h.code] || {};
      const px = Number(q.price || h.last_price || h.avg_cost || 0);
      const val = h.total_shares * px;
      mv += val;
      if (h.role === "pharma_core") pharma += val;
      if (h.role === "tactical_short") shortMv += val;
      if (h.role === "dividend_defense") divi += val;
      if (h.role === "consumer_offense") cons += val;
      const boughtToday = Number(h.bought_today_shares || 0);
      const effectiveSellable = isNewDayT1Unlocked
        ? isTodayStrategy && boughtToday > 0
          ? Math.max(0, Number(h.total_shares || 0) - boughtToday)
          : Number(h.total_shares || 0)
        : Number(h.sellable_shares || 0);
      const rawUnrealized = (px - h.avg_cost) * h.total_shares;
      const isSettledTodayHolding =
        Math.abs(px - Number(h.last_price || 0)) < 1e-6 &&
        Number(h.bought_today_shares || 0) === Number(h.total_shares || 0) &&
        h.today_pnl !== undefined &&
        h.today_pnl !== null &&
        Number.isFinite(Number(h.today_pnl)) &&
        Math.abs(rawUnrealized - Number(h.today_pnl)) < 0.05;
      const unrealizedPnl = isSettledTodayHolding ? Number(h.today_pnl) : rawUnrealized;
      return {
        ...h,
        sellable_shares: effectiveSellable,
        t1_preview_unlocked: isNewDayT1Unlocked && effectiveSellable > Number(h.sellable_shares || 0),
        price: px,
        chg_pct: Number(q.chg_pct || 0),
        market_value: val,
        unrealized_pnl: unrealizedPnl,
        unrealized_pct: h.avg_cost > 0 ? ((px - h.avg_cost) / h.avg_cost) * 100 : 0,
      };
    });

    const total = Number(ledger.cash || 0) + mv;
    hList.forEach((h) => {
      h.weight_pct = total > 0 ? (h.market_value / total) * 100 : 0;
    });
    const ratio = total > 0 ? (mv / total) * 100 : 0;
    const maxRatio = Number(config.rules?.max_position_ratio ?? 0.7);
    const warnRatio = Number(config.rules?.warn_position_ratio ?? 0.65);
    const maxMv = Math.round((total * maxRatio + 1e-8) * 100) / 100;
    const overLimit = Math.max(0, Math.round((mv - maxMv) * 100) / 100);
    return {
      total_assets: total,
      cash: Number(ledger.cash || 0),
      market_value: mv,
      position_ratio_pct: ratio,
      max_ratio_pct: Math.round(maxRatio * 100),
      warn_ratio_pct: Math.round(warnRatio * 100),
      max_mv_allowed: maxMv,
      over_limit_rmb: overLimit,
      safe_buy_budget: Math.max(0, Math.min(Math.round((maxMv - mv) * 100) / 100, Number(ledger.cash || 0))),
      is_over_warn: ratio >= warnRatio * 100,
      is_over_limit: ratio > maxRatio * 100,
      buckets: { pharma_mv: pharma, short_mv: shortMv, dividend_mv: divi, consumer_mv: cons, cash: Number(ledger.cash || 0) },
      holdings: hList,
    };
  }

  // Client-side TDX 3-indicator re-evaluation matching scripts/tdx_engine.py
  function recalcTdxClient(code, price, meta, tdx, todayDate, isHeld) {
    const bo = tdx.feilong_bo !== null && tdx.feilong_bo !== undefined && tdx.feilong_bo !== "" ? Number(tdx.feilong_bo) : null;
    const duan = tdx.feilong_duan !== null && tdx.feilong_duan !== undefined && tdx.feilong_duan !== "" ? Number(tdx.feilong_duan) : null;
    const sSig = Boolean(tdx.feilong_s_signal);
    const isBullish = bo !== null && duan !== null ? bo >= duan : null;

    let flZone = "待录入", flVeto = false, flScore = 0;
    if (sSig || (bo !== null && bo > 85)) {
      flZone = "极度超买/钝化预警区"; flVeto = true; flScore = -50;
    } else if (bo !== null) {
      if (bo <= 25) { flZone = "冰点超卖区"; flScore = isBullish ? 30 : 25; }
      else if (bo <= 65) { flZone = "黄金进攻区"; flScore = isBullish ? 35 : 20; }
      else { flZone = "强势拉升区"; flScore = 10; }
    }

    const deg = tdx.kongpan_degree !== null && tdx.kongpan_degree !== undefined && tdx.kongpan_degree !== "" ? Number(tdx.kongpan_degree) : null;
    const lvl = tdx.kongpan_level !== null && tdx.kongpan_level !== undefined && tdx.kongpan_level !== "" ? Number(tdx.kongpan_level) : null;
    const trend = String(tdx.kongpan_trend || "flat");
    const declineDays = Number(tdx.kongpan_decline_days || 0);
    const intradayZero = Boolean(tdx.kongpan_intraday_zero);
    const isLoose = declineDays >= 3 || (lvl !== null && lvl < 30) || intradayZero;
    let kpStatus = "待录入", kpSteady = null, kpScore = 0, kpLabel = "待盘后录入《主力控盘监控》";
    if (isLoose) {
      kpStatus = "控盘松动预警"; kpSteady = false; kpScore = -35; kpLabel = "主力撤手/派发风险，禁止抄底接飞刀";
    } else if (deg !== null && lvl !== null) {
      if (deg >= 100 && lvl >= 100) {
        kpStatus = "中线高度控盘"; kpSteady = true; kpScore = 30; kpLabel = "机构深锁仓，回踩均线不易深跌";
      } else if (deg >= 100 && lvl >= 50 && trend !== "shrinking") {
        kpStatus = "控盘企稳回升"; kpSteady = true; kpScore = 25; kpLabel = "主力蓄势，具备波段启动基础";
      } else {
        kpStatus = "控盘常规观察"; kpSteady = lvl >= 50 && trend !== "shrinking"; kpScore = kpSteady ? 10 : 0; kpLabel = kpStatus;
      }
    }

    const hot = tdx.zhuoyao_hot !== null && tdx.zhuoyao_hot !== undefined && tdx.zhuoyao_hot !== "" ? Number(tdx.zhuoyao_hot) : null;
    const retail = tdx.zhuoyao_retail !== null && tdx.zhuoyao_retail !== undefined && tdx.zhuoyao_retail !== "" ? Number(tdx.zhuoyao_retail) : null;
    const mainCost = tdx.main_cost !== null && tdx.main_cost !== undefined && tdx.main_cost !== "" ? Number(tdx.main_cost) : null;
    let capHealthy = null, capRev = false, capScore = 0, capStatus = "资金方向待录入";
    if (hot !== null && retail !== null) {
      if (hot > 0 && retail < 0) { capHealthy = true; capScore = 20; capStatus = "主力净控筹（健康）"; }
      else if (retail > 0 && hot < 0) { capRev = true; capHealthy = false; capScore = -40; capStatus = "散户接盘/主力兑现（警戒）"; }
      else { capStatus = "资金博弈过渡"; }
    }

    let bias = null, cushionLabel = "阶段成本待录入", costVeto = false, costScore = 0;
    if (mainCost && mainCost > 0 && price > 0) {
      bias = Math.round(((price - mainCost) / mainCost) * 10000) / 100;
      if (bias <= 0) { cushionLabel = "极厚安全垫"; costScore = 25; }
      else if (bias <= 5) { cushionLabel = "紧贴主力成本带"; costScore = 20; }
      else if (bias <= 10) { cushionLabel = "轻度偏离成本"; costScore = 5; }
      else { cushionLabel = bias > 15 ? "严重偏离主力老本(>15%)" : "严重偏离主力老本(>10%)"; costVeto = true; costScore = -45; }
    }

    const triggers = [];
    if (flVeto) {
      if (sSig) triggers.push("《飞龙在天S》亮红色 S 信号");
      if (bo !== null && bo > 85) triggers.push(`《飞龙在天S》波值 ${bo.toFixed(2)} > 85 极度超买`);
    }
    if (costVeto) triggers.push(`成本乖离率 ${fmtSignedPct(bias)} > +10%`);
    if (capRev) triggers.push("《主力捉妖》散户接盘/游资转负");
    if (isLoose) triggers.push(kpLabel);
    if (meta.ex_dividend_date && todayDate < meta.ex_dividend_date) triggers.push(`除权前避税禁买期 (${meta.ex_dividend_date})`);
    if (!isHeld && meta.no_chase_above && price > meta.no_chase_above) triggers.push(`现价 ${fmtNum(price)} 高于禁追上限 ${fmtNum(meta.no_chase_above)}`);

    const supHigh = Number(meta.support_high || 0);
    const nearSupport = supHigh > 0 && price > 0 && price <= supHigh + 0.12;
    const nearCost = bias !== null && bias <= 5.0;

    let light = "yellow", lightBadge = "🟡 黄灯 · 持股观察/博弈差价区";
    if (triggers.length) {
      light = "red"; lightBadge = "🔴 红灯 · 纪律禁买区";
    } else if (bo !== null && bo < 65 && !sSig && kpSteady === true && capHealthy === true && (nearCost || nearSupport)) {
      light = "green"; lightBadge = "🟢 绿灯 · 高性价比狙击/正T区";
    }

    return {
      code,
      light,
      light_badge: lightBadge,
      resonance_score: flScore + kpScore + capScore + costScore,
      red_triggers: triggers,
      feilong: { bo, duan, s_signal: sSig, is_bullish: isBullish, zone: flZone, veto_new_buy: flVeto },
      kongpan: { degree: deg, level: lvl, trend, decline_days: declineDays, intraday_zero: intradayZero, status: kpStatus, label: kpLabel, is_loose: isLoose },
      zhuoyao: { hot, retail, main_cost: mainCost, cap_status: capStatus, cost_bias_pct: bias, cushion_label: cushionLabel, cost_veto: costVeto },
    };
  }

  // Switch top-level A/B/C/D tab
  function switchMainTab(tabId, updateHash = true) {
    if (!["tab-a", "tab-b", "tab-c", "tab-d"].includes(tabId)) tabId = "tab-a";
    currentTab = tabId;
    document.querySelectorAll(".main-tab-btn").forEach((btn) => {
      btn.classList.toggle("active-main-tab", btn.getAttribute("data-main-tab") === tabId);
    });
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.toggle("hidden", panel.id !== `panel-${tabId}`);
    });
    if (updateHash && window.location.hash !== `#${tabId}`) {
      history.replaceState(null, "", `#${tabId}`);
    }
    try {
      window.scrollTo({ top: 0, behavior: "instant" });
    } catch (_) {
      window.scrollTo(0, 0);
    }
    setTimeout(() => {
      if (tabId === "tab-d" && navChart) navChart.resize();
    }, 30);
  }

  function renderAll(state) {
    cachedState = state;
    const { config: baseConfig, ledger: baseLedger, navHistory, daily } = state;
    const ledger = getEffectiveLedger(baseLedger);
    const config = getEffectiveConfig(baseConfig, baseLedger);
    const snap = computeSnapshotClient(ledger, daily, config);

    // Header status bar (strictly use UTC+8 market session)
    const session = getChinaMarketSession(config.holidays || []);
    document.getElementById("trading-date").textContent = ledger._packet_date || daily?.trading_date || ledger.last_trading_date || "--";
    const updEl = document.getElementById("updated-at");
    const liveDot = document.getElementById("live-dot");
    if (liveUpdatedAt) {
      updEl.textContent = session.isTrading ? `实时 ${liveUpdatedAt}` : liveUpdatedAt;
      if (session.isTrading || session.isAuction) liveDot?.classList.remove("hidden");
      else liveDot?.classList.add("hidden");
    } else {
      updEl.textContent = "同步最新行情...";
      liveDot?.classList.add("hidden");
    }
    document.getElementById("session-badge").textContent = session.phase;

    const sent = daily?.global?.sentiment || { label: "待抓取", tone: "neutral", reason: "请运行 run_morning.py 获取今日数据" };

    renderTabA(daily, ledger, config, sent);
    renderTabB(snap, ledger, navHistory, daily, config);
    renderTabC(snap, ledger, daily, config);
    renderTabD(navHistory, ledger, config);
  }

  function compactCoreStatusBadge(code, r, a, dir, isHeld, meta, todayDate, stratDate) {
    if (meta?.core_badge && (!meta.core_badge_date || meta.core_badge_date === todayDate || meta.core_badge_date === stratDate)) {
      return { label: meta.core_badge, light: meta.core_badge_light || "red" };
    }
    const headline = String(dir?.headline || "");
    if (headline.includes("锁定观望")) return { label: "🔴 锁仓观望", light: "red" };
    if (headline.includes("除权前")) return { label: "🔴 避税禁买", light: "red" };
    if (!a) return { label: "🟡 区间观察", light: "yellow" };

    const supHigh = Number(meta?.support_high || 0);
    const resLow = Number(meta?.resist_low || 0);
    if (a.light === "green") {
      if (isHeld) {
        if (supHigh > 0 && r.price > 0 && r.price <= supHigh + 0.05) {
          return { label: "🟢 准备正T", light: "green" };
        }
        return { label: "🟢 底仓锁仓", light: "green" };
      }
      return { label: "🟢 可低吸", light: "green" };
    }
    if (a.light === "yellow") {
      if (resLow > 0 && r.price >= resLow - 0.08) return { label: "🟡 盯60日线", light: "yellow" };
      return { label: isHeld ? "🟡 持股观察" : "🟡 等信号", light: "yellow" };
    }
    // Red light
    if (isHeld) return { label: "🔴 只守不补", light: "red" };
    if (meta?.custom_status_badge && Number(meta?.no_chase_above || 0) > 0 && r.price > Number(meta.no_chase_above)) {
      return { label: meta.custom_status_badge, light: "red" };
    }
    if (a.feilong?.veto_new_buy) return { label: "🔴 严禁追高", light: "red" };
    return { label: "🔴 等回踩", light: "red" };
  }

  function renderSectorVanes(daily, config) {
    const container = document.getElementById("sector-vanes-container");
    const verdictBar = document.getElementById("style-verdict-bar");
    if (!container || !verdictBar) return;

    const groups = config.sector_vanes || [];
    const fallbackQuotes = daily?.sector_vanes_quotes || {};
    const avgByGroup = {};

    const groupsHtml = groups
      .map((grp) => {
        const chgs = [];
        const verdictChgs = [];
        const verdictSet = Array.isArray(grp.verdict_codes) && grp.verdict_codes.length ? new Set(grp.verdict_codes) : null;
        const tilesHtml = (grp.items || [])
          .map((it) => {
            const q = liveQuotes[it.code] || fallbackQuotes[it.code] || {};
            const price = Number(q.price || 0);
            const chgPct = Number(q.chg_pct ?? 0);
            if (price > 0) {
              chgs.push(chgPct);
              if (!verdictSet || verdictSet.has(it.code)) verdictChgs.push(chgPct);
            }
            const chgCls = aShareColor(chgPct);
            const isSurge = price > 0 && chgPct >= 3.0;
            const isDrop = price > 0 && chgPct <= -2.0;
            const tileCls = isSurge
              ? "bg-[#FFF5F6] border-[#FF6572]/35"
              : isDrop
              ? "bg-[#EEF9F2] border-[#176B39]/25"
              : "bg-[#F2F3F6] border-[#C3CED7]/55";

            return `
              <div class="h-[46px] px-2.5 rounded-xl border ${tileCls} flex items-center justify-between gap-1.5 min-w-0">
                <div class="min-w-0">
                  <div class="text-[12px] font-bold text-[#1F2329] whitespace-nowrap truncate">${escapeHtml(it.name)}</div>
                  <div class="text-[10px] text-[#86909C] whitespace-nowrap truncate">${escapeHtml(it.role)}</div>
                </div>
                <div class="text-right shrink-0 tabular-nums whitespace-nowrap">
                  <div class="text-[12px] font-bold ${chgCls}">${price > 0 ? fmtNum(price, price < 5 ? 3 : 2) : "--"}</div>
                  <div class="text-[10px] font-semibold ${chgCls}">${price > 0 ? fmtSignedPct(chgPct) : "--"}</div>
                </div>
              </div>`;
          })
          .join("");

        const avg = chgs.length ? chgs.reduce((a, b) => a + b, 0) / chgs.length : null;
        const verdictAvg = verdictChgs.length ? verdictChgs.reduce((a, b) => a + b, 0) / verdictChgs.length : avg;
        avgByGroup[grp.id] = verdictAvg;
        const customTag = grp.tag_label ? String(grp.tag_label).trim() : "";
        const grpTag = customTag
          ? `<span class="sector-vane-tag px-1.5 py-0.5 rounded-full ${customTag.includes("持仓") ? "bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/40" : "bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/50"} text-[9px] font-semibold whitespace-nowrap shrink-0">${escapeHtml(customTag)}</span>`
          : grp.locked
          ? '<span class="sector-vane-tag px-1.5 py-0.5 rounded-full bg-[#F0F4FF] text-[#2849C8] text-[9px] font-semibold whitespace-nowrap shrink-0">固定</span>'
          : grp.is_hot_sector
          ? `<span class="sector-vane-tag px-1.5 py-0.5 rounded-full bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/50 text-[9px] font-semibold whitespace-nowrap shrink-0">热板${grp.updated_date ? `·${escapeHtml(String(grp.updated_date).slice(5))}` : ""}</span>`
          : "";

        return `
          <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2 px-0.5">
              <span class="min-w-0 inline-flex items-center gap-1.5 text-xs font-bold text-[#4E5969]"><span class="truncate">${escapeHtml(grp.title)}</span>${grpTag}</span>
              ${avg !== null ? `<span class="text-[11px] font-semibold tabular-nums whitespace-nowrap shrink-0 ${aShareColor(avg)}">均 ${fmtSignedPct(avg)}</span>` : ""}
            </div>
            <div class="grid grid-cols-2 gap-2">${tilesHtml}</div>
          </div>`;
      })
      .join("");

    container.innerHTML = groupsHtml;
    const svFoot = document.getElementById("sector-vanes-footnote");
    if (svFoot && config.sector_vanes_meta?.footnote) {
      svFoot.textContent = config.sector_vanes_meta.footnote;
    }

    const techAvg = avgByGroup["tech"];
    const divAvg = avgByGroup["dividend"];
    let verdict = "结构分化 · 震荡轮动";
    let vCls = "text-[#4E5969]";
    if (techAvg !== null && divAvg !== null) {
      if (techAvg >= 0.8 && divAvg <= -0.2) {
        verdict = "科技反抽 · 红利承压";
        vCls = "text-[#D92D3E]";
      } else if (divAvg >= 0.2 && techAvg <= -0.8) {
        verdict = "红利护盘 · 题材退潮";
        vCls = "text-[#2849C8]";
      } else if (techAvg >= 0.5 && divAvg >= 0.2) {
        verdict = "科技红利共振走强";
        vCls = "text-[#D92D3E]";
      } else if (techAvg <= -0.8 && divAvg <= -0.3) {
        verdict = "普跌避险 · 现金为王";
        vCls = "text-[#176B39]";
      } else if (techAvg - divAvg >= 1.0) {
        verdict = "偏向科技成长 · 红利偏弱";
        vCls = "text-[#9A5B00]";
      } else if (divAvg - techAvg >= 1.0) {
        verdict = "偏向红利防守 · 题材降温";
        vCls = "text-[#2849C8]";
      }
    }

    verdictBar.innerHTML = `
      <span class="font-bold ${vCls}">当前风格：${escapeHtml(verdict)}</span>
      <span class="flex items-center gap-2 text-[11px] tabular-nums">
        <span>科技 <strong class="${aShareColor(techAvg)}">${techAvg !== null ? fmtSignedPct(techAvg) : "--"}</strong></span>
        <span class="text-[#D5CEC2]">|</span>
        <span>红利 <strong class="${aShareColor(divAvg)}">${divAvg !== null ? fmtSignedPct(divAvg) : "--"}</strong></span>
      </span>`;
  }

  // ==================== 模块 A：09:25 竞价与早盘作战 ====================
  function renderTabA(daily, ledger, config, sent) {
    const mergedGlobalItems = {
      ...(daily?.global?.items || {}),
      ...(liveGlobal?.items || {}),
    };
    const dynSent = Object.keys(mergedGlobalItems).length
      ? buildGlobalSentimentClient(mergedGlobalItems)
      : sent;
    document.getElementById("sentiment-reason").textContent = dynSent?.reason || "";

    const GLOBAL_ORDER = [
      { key: "gb_ixic", short_name: "纳斯达克" },
      { key: "gb_inx", short_name: "标普500" },
      { key: "gb_dji", short_name: "道琼斯" },
      { key: "hf_CHA50CFD", short_name: "富时A50" },
      { key: "znb_NKY", short_name: "日经225" },
      { key: "znb_KOSPI", short_name: "韩国综合" },
    ];
    document.getElementById("global-cards").innerHTML = GLOBAL_ORDER.map((spec) => {
      const it = mergedGlobalItems[spec.key] || {};
      const px = Number(it.price || 0);
      const hasPrice = px > 0;
      const chgPct = Number(it.chg_pct ?? 0);
      const chgCls = hasPrice ? aShareColor(chgPct) : "text-[#86909C]";
      const statusText = it.status || (hasPrice ? "已收盘" : "");
      const isLive = statusText === "交易中";
      const statusCls = isLive
        ? "bg-[#EEF9F2] text-[#176B39]"
        : "bg-[#F2F3F6] text-[#86909C]";
      return `
        <div class="rounded-lg bg-[#F2F3F6] border border-[#C3CED7]/55 px-2 py-1.5 text-center min-w-0">
          <div class="flex items-center justify-between gap-0.5 text-[11px] text-[#86909C] leading-tight">
            <span class="truncate font-medium">${escapeHtml(it.short_name || spec.short_name)}</span>
            ${statusText ? `<span class="text-[9px] px-1 leading-[13px] rounded ${statusCls} shrink-0 whitespace-nowrap">${escapeHtml(statusText)}</span>` : ""}
          </div>
          <div class="text-[13px] font-bold text-[#1F2329] tabular-nums leading-snug mt-0.5 whitespace-nowrap">${hasPrice ? fmtNum(px, 2) : "--"}</div>
          <div class="text-[12px] font-semibold ${chgCls} tabular-nums leading-tight whitespace-nowrap">${hasPrice ? fmtSignedPct(chgPct) : "--"}</div>
        </div>`;
    }).join("");

    // Market capital flow (2x2 compact card) - never reset to "--" after hours
    const sessionNow = getChinaMarketSession(config.holidays || []);
    const cachedFlow = loadFundFlowCache();
    const flow = [liveMarketFlow, cachedFlow, daily?.market_flow].find(isValidFundFlow) || null;
    if (isValidFundFlow(flow) && !cachedFlow) {
      saveFundFlowCache(flow);
    }
    const flowMetaEl = document.getElementById("market-flow-meta");
    const flowGridEl = document.getElementById("market-flow-grid");
    if (flowMetaEl && flowGridEl) {
      if (sessionNow.isTrading) {
        const tsText = flow?.cached_at || (flow?.updated_at && flow.updated_at !== "15:00" ? flow.updated_at : sessionNow.hhmmss);
        flowMetaEl.textContent = `盘中实时 · ${tsText}`;
      } else {
        flowMetaEl.textContent = "已收盘 · 15:00定格";
      }
      const flowRows = [
        { color: "#F04864", label: "机构(超大单)：", val: flow?.super_large_yi },
        { color: "#F59E0B", label: "主力(合计)：", val: flow?.main_yi },
        { color: "#06B6D4", label: "大户(大单)：", val: flow?.large_yi },
        { color: "#3B82F6", label: "散户(中小单)：", val: flow?.retail_yi },
      ];
      flowGridEl.innerHTML = flowRows
        .map((r) => {
          const hasVal = r.val !== null && r.val !== undefined && r.val !== "" && Number.isFinite(Number(r.val));
          const num = Number(r.val || 0);
          const valCls = !hasVal ? "text-[#86909C]" : aShareColor(num);
          const valText = hasVal ? `${fmtNum(num, 2)}亿` : "同步中";
          return `
            <div class="flex items-center gap-1.5 text-[11px] sm:text-xs leading-tight whitespace-nowrap min-w-0">
              <span class="w-2.5 h-2.5 rounded-[3px] shrink-0" style="background-color:${r.color};"></span>
              <span class="text-[#4E5969] truncate">${escapeHtml(r.label)}<strong class="tabular-nums font-bold ${valCls}">${valText}</strong></span>
            </div>`;
        })
        .join("");
    }

    const baseDateStr = ledger._packet_date || daily?.trading_date || getChinaDateStr();
    const ovEvents = lsGet(LS_PACKET_OVERRIDE_KEY, null)?.events;
    const events =
      ovEvents && ovEvents.length
        ? ovEvents.map((ev) => {
            const diffDays = Math.round((Date.parse(`${ev.date}T00:00:00+08:00`) - Date.parse(`${baseDateStr}T00:00:00+08:00`)) / 86400000);
            return {
              ...ev,
              status: diffDays === 0 ? "今日" : diffDays > 0 ? `还有 ${diffDays} 天` : `已过去 ${Math.abs(diffDays)} 天`,
            };
          })
        : daily?.strategy?.events || config.events || [];
    document.getElementById("events-strip").innerHTML = events
      .map(
        (ev) => `
        <span class="inline-flex items-center gap-1.5 rounded-full bg-white/80 border border-slate-200/80 px-2.5 py-0.5 text-[11px] text-[#475569]">
          <span class="px-1.5 rounded-full bg-[#F0F4FF] text-[#2849C8] font-semibold">${escapeHtml(ev.status || ev.date)}</span>
          <strong class="text-[#1F2329]">${escapeHtml(ev.title)}</strong>
          ${ev.detail ? `<span class="text-[#86909C] hidden sm:inline">(${escapeHtml(ev.detail)})</span>` : ""}
        </span>`
      )
      .join("");

    // Upper section: Compact 3-column Core Strategy Pool (5 fixed stocks, ~50px row height)
    const st = daily?.strategy || {};
    const assessments = st.tdx_assessments || {};
    const matrixMap = {};
    (daily?.monitoring_matrix || []).forEach((r) => {
      matrixMap[r.code] = r;
    });
    const listBox = document.getElementById("core-pool-list");
    const baseOrder = ["603456", "603027", "600901", "002249", "600258", "600821"];
    const extraCodes = Object.keys(config.stocks || {}).filter((c) => !baseOrder.includes(c));
    const coreOrder = [...baseOrder, ...extraCodes].filter((c) => !config.stocks?.[c]?.hide_in_core_pool);

    const dirMap = {};
    if (st.pharma) {
      dirMap["603456"] = { headline: st.pharma.status, details: st.pharma.actions || [] };
    }
    (st.dividend?.candidates || []).forEach((c) => {
      dirMap[c.code] = { headline: c.decision, details: [c.detail] };
    });
    (st.consumer?.candidates || []).forEach((c) => {
      dirMap[c.code] = { headline: c.decision, details: [c.detail] };
    });

    const todayDate = daily?.trading_date || new Date().toISOString().slice(0, 10);
    const stratDate = ledger._packet_date || ledger.daily_strategy_date || daily?.daily_strategy_date || "";
    const tdxMap = daily?.tdx_indicators || ledger?.tdx_indicators || {};
    const stocksCfg = config.stocks || {};

    listBox.innerHTML = coreOrder
      .map((code) => {
        const meta = stocksCfg[code] || {};
        const origRow = matrixMap[code] || {
          code,
          name: meta.name || code,
          price: 0,
          chg_pct: 0,
          support_zone: `${meta.support_low || "--"}-${meta.support_high || "--"}`,
          resist_zone: meta.resist_low ? `${meta.resist_low}-${meta.resist_high}` : "-",
        };
        const lq = liveQuotes[code];
        const r =
          lq && lq.price > 0
            ? {
                ...origRow,
                price: lq.price,
                chg_pct: lq.chg_pct,
                amount_wan: lq.amount_wan || origRow.amount_wan,
                vol_ratio: lq.vol_ratio || origRow.vol_ratio,
                turnover_pct: lq.turnover_pct || origRow.turnover_pct,
              }
            : origRow;

        const chgCls = aShareColor(r.chg_pct);
        const isHeld = (ledger?.holdings?.[code]?.total_shares || 0) > 0;
        const a = meta && (lq || r.price > 0)
          ? recalcTdxClient(code, r.price, meta, tdxMap[code] || {}, todayDate, isHeld)
          : assessments[code];
        const dir = dirMap[code];
        const badgeInfo = compactCoreStatusBadge(code, r, a, dir, isHeld, meta, todayDate, stratDate);
        const shortRole = meta.short_role || meta.role_label || "";
        const liveBias = a?.zhuoyao?.cost_bias_pct ?? r.cost_bias_pct;
        const maText = r.ma5 ? `MA5 ${fmtNum(r.ma5)} / MA10 ${fmtNum(r.ma10)} / MA20 ${fmtNum(r.ma20)} / MA60 ${fmtNum(r.ma60)}` : "";

        return `
          <div>
            <div class="core-row core-row-grid cursor-pointer hover:bg-white/60 transition rounded-lg" data-code="${escapeHtml(code)}">
              <div class="min-w-0 pr-1">
                <div class="text-[14px] font-bold text-[#1F2329] whitespace-nowrap truncate">${escapeHtml(meta.name || r.name)}</div>
                <div class="text-[11px] text-[#86909C] whitespace-nowrap truncate">${escapeHtml(code)} · ${escapeHtml(shortRole)}</div>
              </div>
              <div class="core-price-col">
                <div class="text-[14px] font-bold ${chgCls}">${r.price > 0 ? fmtNum(r.price, 2) : "--"}</div>
                <div class="text-[11px] font-semibold ${chgCls}">${r.price > 0 ? fmtSignedPct(r.chg_pct) : "--"}</div>
              </div>
              <div class="core-badge-col">
                <span class="core-status-pill ${trafficLightClass(badgeInfo.light)}">${escapeHtml(badgeInfo.label)}</span>
              </div>
            </div>

            <div id="core-detail-${escapeHtml(code)}" class="hidden bg-white/80 rounded-2xl px-3 py-2.5 mb-2 border border-slate-200/80 text-xs space-y-1.5">
              <div class="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#86909C]">
                <span>支撑 <strong class="text-[#176B39]">${escapeHtml(r.support_zone)}</strong></span>
                ${r.resist_zone && r.resist_zone !== "-" ? `<span>压力 <strong class="text-[#D92D3E]">${escapeHtml(r.resist_zone)}</strong></span>` : ""}
                ${liveBias !== null && liveBias !== undefined ? `<span>成本乖离 <strong class="text-[#1F2329]">${fmtSignedPct(liveBias)}</strong></span>` : ""}
                <span>成交额 <strong class="text-[#1F2329]">${fmtNum(r.amount_wan, 0)}万</strong></span>
                <span>换手 <strong class="text-[#1F2329]">${fmtNum(r.turnover_pct)}%</strong></span>
              </div>
              ${maText ? `<div class="text-[11px] text-[#86909C]">${escapeHtml(maText)}</div>` : ""}
              ${a ? `<div class="text-[#4E5969]">通达信共振：<strong class="text-[#1F2329]">${escapeHtml(a.light_badge)}</strong> (${a.resonance_score}分) · 飞龙 ${a.feilong?.zone} · ${a.kongpan?.status} · ${a.zhuoyao?.cushion_label}</div>` : ""}
              ${a?.red_triggers?.length ? `<div class="text-[#D92D3E] font-medium">红灯触发：${escapeHtml(a.red_triggers.join("；"))}</div>` : ""}
              ${meta?.alert_banner ? `<div class="rounded-lg border px-2.5 py-1.5 text-[11px] font-bold leading-snug ${meta.alert_tone === "positive" ? "bg-[#EEF9F2] border-[#176B39]/40 text-[#176B39]" : "bg-[#FFF5F6] border-[#D92D3E]/60 text-[#D92D3E]"}">${escapeHtml(meta.alert_banner)}</div>` : ""}
              ${dir?.headline ? `<div class="text-[#1F2329] font-semibold">策略定调：${escapeHtml(dir.headline)}</div>` : ""}
              ${meta?.custom_playbook && !(dir?.details || []).some((d) => d.includes(meta.custom_playbook.slice(0, 12))) ? `<div class="text-[#4E5969] leading-relaxed">• ${escapeHtml(meta.custom_playbook)}</div>` : ""}
              ${(dir?.details || []).map((line) => `<div class="text-[#4E5969] leading-relaxed">• ${escapeHtml(line)}</div>`).join("")}
            </div>
          </div>`;
      })
      .join("");

    document.querySelectorAll(".core-row").forEach((rowEl) => {
      rowEl.addEventListener("click", () => {
        const c = rowEl.getAttribute("data-code");
        document.getElementById(`core-detail-${c}`)?.classList.toggle("hidden");
      });
    });

    // Lower section: 5-group, 12-symbol Sector Vanes
    renderLiveAnchorsCard(config, ledger);
    renderHotSectorRadar(config, ledger);
    renderSectorVanes(daily, config);

    const news = st.news_highlights || [];
    document.getElementById("news-list").innerHTML = news.length
      ? news
          .map(
            (n) => `
          <div class="pb-2 border-b border-[#C3CED7]/45 last:border-0">
            <span class="text-[#86909C] mr-1.5">[${escapeHtml(String(n.time).slice(11, 16) || "--:--")}]</span>
            ${n.is_priority ? '<span class="px-1.5 py-0.5 rounded bg-[#F0F4FF] text-[#2849C8] font-semibold text-[10px] mr-1.5">重点</span>' : ""}
            <span class="text-[#4E5969]">${escapeHtml(n.text)}</span>
          </div>`
          )
          .join("")
      : '<div class="text-[#86909C]">暂无资讯</div>';

    const anns = st.announcements || [];
    document.getElementById("ann-list").innerHTML = anns.length
      ? anns
          .map(
            (a) => `
          <div class="pb-2 border-b border-[#C3CED7]/45 last:border-0">
            <span class="px-1.5 py-0.5 rounded bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/60 font-semibold text-[11px]">${escapeHtml(a.name)}</span>
            <span class="text-[#86909C] text-[11px] mx-1">${escapeHtml(a.date)}</span>
            <span class="text-[#4E5969]">${escapeHtml(a.title)}</span>
          </div>`
          )
          .join("")
      : '<div class="text-[#86909C]">暂无个股公告</div>';

    const ruleItems = [...(st.discipline_bar || [])];
    const ledgerRules = Array.isArray(ledger?.discipline_rules) ? ledger.discipline_rules : [];
    ledgerRules.forEach((r) => {
      const txt = r && typeof r === "object" ? `【${r.title}】${r.detail}` : String(r || "");
      if (txt && !ruleItems.some((x) => String(x).includes(r?.title || txt))) {
        ruleItems.push(txt);
      }
    });
    document.getElementById("discipline-bar").innerHTML = ruleItems
      .map((line) => `<li>${escapeHtml(line)}</li>`)
      .join("");
  }

  // ==================== 模块 B：账户持仓（实时资产、当前持仓与重点观察） ====================
  function renderTabB(snap, ledger, navHistory, daily, config) {
    document.getElementById("b-total-assets").textContent = `${fmtNum(snap.total_assets)} 元`;

    // Live Today PnL = current total_assets - previous trading day close total_assets - today's net capital transfers
    // During off-hours before the next trading day opens, evaluate PnL for last_trading_date instead of tomorrow's daily_strategy_date.
    const session = getChinaMarketSession(config?.holidays || []);
    const navRecs = navHistory?.records || [];
    const latestNavDate = navRecs.length ? String(navRecs[navRecs.length - 1].date) : "";
    const lastTradingDate = String(ledger.last_trading_date || latestNavDate || daily?.trading_date || session.dateStr);
    const isNextDayLive = Boolean(session.hasOpenedToday && session.dateStr > lastTradingDate);
    const pnlDate = isNextDayLive ? session.dateStr : lastTradingDate;
    const prevRecs = navRecs.filter((r) => String(r.date) < pnlDate);
    const prevAssets = prevRecs.length
      ? Number(prevRecs[prevRecs.length - 1].total_assets)
      : Number(ledger.initial_total_assets || 30253.48);
    const todayTransfers = (ledger.trades || [])
      .filter((t) => t.date === pnlDate && (t.type === "transfer_in" || t.type === "transfer_out"))
      .reduce((acc, t) => acc + Number(t.net_cash_flow || 0), 0);
    const rawTodayPnlRmb = snap.total_assets - prevAssets - todayTransfers;
    const pnlBase = prevAssets + (todayTransfers > 0 ? todayTransfers : 0);
    const rawTodayPnlPct = pnlBase > 0 ? (rawTodayPnlRmb / pnlBase) * 100 : 0;
    const settledRec = navRecs.find((r) => String(r.date) === pnlDate);
    const useSettled =
      !isNextDayLive &&
      !(session.isTrading || session.isAuction) &&
      settledRec &&
      Math.abs(snap.total_assets - Number(settledRec.total_assets)) < 0.05;
    const todayPnlRmb =
      useSettled && settledRec.daily_pnl_rmb !== undefined
        ? Number(settledRec.daily_pnl_rmb)
        : rawTodayPnlRmb;
    const todayPnlPct =
      useSettled && settledRec.daily_return_pct !== undefined
        ? Number(settledRec.daily_return_pct)
        : rawTodayPnlPct;

    const pnlEl = document.getElementById("b-today-pnl");
    pnlEl.textContent = fmtSignedRmb(todayPnlRmb);
    pnlEl.className = `metric-value whitespace-nowrap ${aShareColor(todayPnlRmb)}`;
    const pctZero = Math.abs(Number(todayPnlPct || 0)) < 0.005;
    document.getElementById("b-today-pnl-pct").innerHTML = pctZero
      ? '<span class="text-[10px] font-semibold text-[#606E80] tabular-nums whitespace-nowrap">0.00%</span>'
      : `<span class="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold tabular-nums whitespace-nowrap ${
          todayPnlPct > 0 ? "bg-[#FFF5F6] text-[#D92D3E]" : "bg-[#EEF9F2] text-[#176B39]"
        }">${escapeHtml(fmtSignedPct(todayPnlPct))}</span>`;

    document.getElementById("b-cash").textContent = `${fmtNum(snap.cash)} 元`;
    const cashSubEl = document.getElementById("b-cash-sub");
    if (cashSubEl) {
      const avail = Number(ledger.available_cash);
      const frozen = Number(ledger.frozen_cash);
      const withdrawable = Number(ledger.withdrawable_cash);
      let cashSubText = "";
      if (Number.isFinite(avail) && Number.isFinite(frozen) && frozen > 0) {
        const hasPendingOrders = Array.isArray(ledger.pending_orders) && ledger.pending_orders.length > 0;
        const frozenLabel = hasPendingOrders ? "冻结" : "预留/待核对";
        cashSubText = `可用 ${fmtNum(avail)} · ${frozenLabel} ${fmtNum(frozen)}`;
      } else if (Number.isFinite(avail) && Number.isFinite(withdrawable) && withdrawable > 0) {
        cashSubText = `可用 ${fmtNum(avail)} · 可取 ${fmtNum(withdrawable)}`;
      } else if (Number.isFinite(avail) && Math.abs(avail - snap.cash) >= 0.01) {
        cashSubText = `可用 ${fmtNum(avail)} 元`;
      }
      cashSubEl.textContent = cashSubText;
      cashSubEl.classList.toggle("hidden", !cashSubText);
    }
    document.getElementById("b-mv").textContent = `${fmtNum(snap.market_value)} 元`;

    // 本月浮盈 & 持仓浮盈 KPI cards
    const mp = ledger.monthly_pnl || {};
    const mtdLabelEl = document.getElementById("b-mtd-label");
    if (mtdLabelEl && mp.month) {
      const mNum = Number(String(mp.month).split("-")[1] || 0);
      if (mNum > 0) mtdLabelEl.textContent = `本月浮盈 (${mNum}月)`;
    }
    const isAfterSettledMonthDay = Boolean(mp.settled_until && pnlDate > String(mp.settled_until));
    const mtdPnlRmb = Number(mp.mtd_pnl || 0) + (isAfterSettledMonthDay ? todayPnlRmb : 0);
    const mtdPnlPct = Number(mp.mtd_return_pct || 0) + (isAfterSettledMonthDay ? todayPnlPct : 0);
    const mtdEl = document.getElementById("b-mtd-pnl");
    if (mtdEl) {
      mtdEl.textContent = fmtSignedRmb(mtdPnlRmb);
      mtdEl.className = `metric-value whitespace-nowrap ${aShareColor(mtdPnlRmb)}`;
    }
    const mtdPctEl = document.getElementById("b-mtd-pnl-pct");
    if (mtdPctEl) {
      const mtdZero = Math.abs(Number(mtdPnlPct || 0)) < 0.005;
      mtdPctEl.innerHTML = mtdZero
        ? '<span class="text-[10px] font-semibold text-[#606E80] tabular-nums whitespace-nowrap">0.00%</span>'
        : `<span class="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold tabular-nums whitespace-nowrap ${
            mtdPnlPct > 0 ? "bg-[#FFF5F6] text-[#D92D3E]" : "bg-[#EEF9F2] text-[#176B39]"
          }">${escapeHtml(fmtSignedPct(mtdPnlPct))}</span>`;
    }
    const holdPnlEl = document.getElementById("b-holdings-pnl");
    if (holdPnlEl) {
      const liveDelta = snap.holdings.reduce(
        (acc, h) => acc + (Number(h.price || 0) - Number(h.last_price || h.price || 0)) * Number(h.total_shares || 0),
        0
      );
      const holdPnl =
        ledger.holdings_unrealized_pnl !== undefined && ledger.holdings_unrealized_pnl !== null
          ? Number(ledger.holdings_unrealized_pnl) + liveDelta
          : snap.holdings.reduce((acc, h) => acc + Number(h.unrealized_pnl || 0), 0);
      holdPnlEl.textContent = fmtSignedRmb(holdPnl);
      holdPnlEl.className = `metric-value whitespace-nowrap ${aShareColor(holdPnl)}`;
    }
    const safeWrap = document.getElementById("b-safe-budget-wrap");
    if (safeWrap) {
      if (snap.over_limit_rmb > 0) {
        safeWrap.innerHTML = `· <span class="text-[#D92D3E] font-bold">超${snap.max_ratio_pct}%红线 ${fmtNum(snap.over_limit_rmb)} 元</span>`;
      } else {
        safeWrap.innerHTML = `· 距${snap.max_ratio_pct}%线余 <span id="b-safe-budget">${fmtNum(snap.safe_buy_budget)}</span> 元`;
      }
    } else {
      const sb = document.getElementById("b-safe-budget");
      if (sb) sb.textContent = `${fmtNum(snap.safe_buy_budget)} 元`;
    }
    document.getElementById("b-pos-pct").textContent = `${fmtNum(snap.position_ratio_pct)}%`;
    document.getElementById("b-max-mv").textContent = fmtNum(snap.max_mv_allowed);

    const bar = document.getElementById("b-pos-bar");
    bar.style.width = `${Math.min(100, Math.max(0, snap.position_ratio_pct))}%`;
    const statusEl = document.getElementById("redline-status");
    if (snap.is_over_limit) {
      bar.className = "h-full rounded-full transition-all duration-500 bg-[#D92D3E]";
      statusEl.textContent = `突破 ${snap.max_ratio_pct}% 红线 · 优先降仓`;
      statusEl.className = "badge-pill bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/35";
    } else if (snap.is_over_warn) {
      bar.className = "h-full rounded-full transition-all duration-500 bg-[#F59E0B]";
      statusEl.textContent = `接近 ${snap.warn_ratio_pct}% 警戒`;
      statusEl.className = "badge-pill bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/60";
    } else {
      bar.className = "h-full rounded-full transition-all duration-500 bg-gradient-to-r from-[#3765F6] to-[#7192FF]";
      statusEl.textContent = `${snap.max_ratio_pct}%红线内合规`;
      statusEl.className = "badge-pill bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25";
    }

    const holdingStrategies = ledger.holding_strategies || daily?.holding_strategies || {};
    const screenBadgeEl = document.getElementById("b-holdings-screen-badge");
    const riskGate = config?.watchlist_rules?.risk_gate;
    if (screenBadgeEl) {
      if (riskGate?.holdings_badge) {
        screenBadgeEl.textContent = riskGate.holdings_badge;
        screenBadgeEl.classList.remove("hidden");
      } else {
        screenBadgeEl.classList.add("hidden");
      }
    }
    const tdxMapB = ledger.tdx_indicators || daily?.tdx_indicators || {};
    const tdxOvB = lsGet(LS_TDX_OVERRIDES_KEY, {});
    document.getElementById("b-holdings-strip").innerHTML = snap.holdings.length
      ? snap.holdings
          .map((h) => {
            const meta = (config.stocks || {})[h.code] || {};
            const tdxH = { ...(tdxMapB[h.code] || {}), ...(tdxOvB[h.code] || {}) };
            const qnBadge = qinniuBadgeHtml(tdxH, h.price);
            const st = holdingStrategies[h.code] || {
              stance: "策略待更新",
              stance_tone: "neutral",
              buy_t_low: meta.support_low || 0,
              buy_t_high: meta.support_high || 0,
              buy_t_cond: "缩量回踩支撑企稳",
              sell_t_low: meta.resist_low || 0,
              sell_t_high: meta.resist_high || 0,
              sell_t_cond: "冲高阻力带盯换手",
              t_opportunity: h.sellable_shares > 0 ? "可正T" : "无做T机会",
              key_levels: `支撑 ${meta.support_low || "--"}-${meta.support_high || "--"}`,
            };
            const sellLocked = h.sellable_shares <= 0;
            const isPostCloseLocked = sellLocked && Number(h.bought_today_shares || 0) > 0 && !session.isTrading && !session.isAuction;
            const buyTouched = h.price > 0 && st.buy_t_low > 0 && h.price >= st.buy_t_low && h.price <= st.buy_t_high;
            const sellTouched = !sellLocked && h.price > 0 && st.sell_t_low > 0 && h.price >= st.sell_t_low && h.price <= st.sell_t_high;
            const tLabel = isPostCloseLocked
              ? "T+1 已锁定 · 次日开盘解锁"
              : sellLocked
              ? "T+1锁仓 · 不可卖/反T"
              : st.t_opportunity || "无做T机会";
            const tTone = sellLocked ? "muted" : tLabel.includes("可") ? "positive" : "warning";

            return `
          <div class="rounded-2xl bg-[#F2F3F6] border ${buyTouched || sellTouched ? "border-[#3765F6] ring-1 ring-[#3765F6]/20" : "border-[#C3CED7]/55"} p-3.5 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-1.5">
                <strong class="text-sm text-[#1F2329]">${escapeHtml(h.name)}</strong>
                <span class="text-[#86909C]">${escapeHtml(h.code)}</span>
                <span class="text-[#4E5969] font-semibold">${h.total_shares} 股</span>
                <span class="px-1.5 py-0.5 rounded ${sellLocked ? "bg-[#F2F3F6] text-[#606E80]" : "bg-[#F0F4FF] text-[#2849C8]"} text-[10px] font-semibold">
                  可卖老仓 ${h.sellable_shares} 股${h.t1_preview_unlocked ? "(今日已解锁)" : ""}
                </span>
                <span class="px-1.5 py-0.5 rounded ${h.weight_pct > 35 ? "bg-[#FFFBEB] text-[#9A5B00]" : "bg-[#F2F3F6] text-[#86909C] border border-[#C3CED7]/55"} text-[10px] font-semibold tabular-nums">
                  占${fmtNum(h.weight_pct)}%${h.weight_pct > 35 ? "·超35%过夜建议" : ""}
                </span>
                ${qnBadge}
              </div>
              <div class="flex items-center gap-2 tabular-nums">
                <span class="text-[#86909C] text-[11px]">成本 ${fmtNum(h.avg_cost, 3)} / 现价 <strong class="text-[#1F2329]">${fmtNum(h.price, 2)}</strong></span>
                ${aSharePill(h.unrealized_pnl, `${fmtSignedRmb(h.unrealized_pnl)} (${fmtSignedPct(h.unrealized_pct)})`)}
              </div>
            </div>

            <!-- 内嵌 5 字段次日/当日交易策略区 -->
            ${st.alert_banner ? `<div class="rounded-xl border px-2.5 py-2 text-[11px] font-bold leading-snug ${st.alert_tone === "positive" ? "bg-[#EEF9F2] border-[#176B39]/40 text-[#176B39]" : "bg-[#FFF5F6] border-[#D92D3E]/60 text-[#D92D3E]"}">${escapeHtml(st.alert_banner)}</div>` : ""}
            ${st.intraday_snapshot ? `<div class="rounded-lg bg-white border border-[#C3CED7]/55 px-2.5 py-1.5 text-[10px] text-[#334155] leading-snug tabular-nums">${escapeHtml(st.intraday_snapshot)}</div>` : ""}
            ${st.cycle_summary ? `<div class="rounded-lg bg-[#F8FAFC] border border-[#C3CED7]/55 px-2.5 py-1.5 text-[10px] text-[#4E5969] leading-snug tabular-nums">${escapeHtml(st.cycle_summary)}</div>` : ""}
            ${Array.isArray(st.tier_plan) && st.tier_plan.length ? `<div class="rounded-lg bg-[#F0F4FF]/70 border border-[#C2D0FF] px-2.5 py-1.5 space-y-0.5 text-[10px] text-[#1E3A8A] leading-snug">${st.tier_plan.map((tp) => `<div>• ${escapeHtml(tp)}</div>`).join("")}</div>` : ""}
            <div class="rounded-xl bg-white border border-[#C3CED7]/55 p-2.5 space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-1.5">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-[10px] text-[#86909C]">① 定调</span>
                  <span class="badge-pill ${toneBadgeClass(st.stance_tone)}">${escapeHtml(st.stance)}</span>
                </div>
                <div class="flex items-center gap-1.5">
                  <span class="text-[10px] text-[#86909C]">④ 做T</span>
                  <span class="badge-pill ${toneBadgeClass(tTone)}">${escapeHtml(tLabel)}</span>
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                <div class="rounded-lg p-2 border ${buyTouched ? "bg-[#EEF9F2] border-[#176B39]" : "bg-[#F2F3F6] border-[#C3CED7]/55"}">
                  <div class="flex items-center justify-between gap-1 font-semibold">
                    <span class="text-[#176B39]">② 买入/正T：${st.buy_t_low > 0 ? `${fmtNum(st.buy_t_low)}–${fmtNum(st.buy_t_high)}` : escapeHtml(st.buy_label || "暂不开仓")}</span>
                    ${buyTouched ? '<span class="px-1.5 py-0.2 rounded bg-[#176B39] text-white text-[10px]">⚡已触达</span>' : ""}
                  </div>
                  <div class="text-[#4E5969] mt-0.5 leading-snug">${escapeHtml(st.buy_t_cond)}</div>
                </div>

                <div class="rounded-lg p-2 border ${sellLocked ? "bg-[#F2F3F6] border-[#C3CED7]/60 opacity-60" : sellTouched ? "bg-[#FFF5F6] border-[#D92D3E]" : "bg-[#F2F3F6] border-[#C3CED7]/55"}">
                  <div class="flex items-center justify-between gap-1 font-semibold">
                    <span class="${sellLocked ? "text-[#606E80]" : "text-[#D92D3E]"}">③ 卖出/反T：${st.sell_t_low > 0 ? `${fmtNum(st.sell_t_low)}–${fmtNum(st.sell_t_high)}` : escapeHtml(st.sell_label || "锁仓持有")}</span>
                    ${sellLocked ? '<span class="px-1.5 py-0.2 rounded bg-[#E5E7EB] text-[#606E80] text-[10px]">T+1锁仓</span>' : sellTouched ? '<span class="px-1.5 py-0.2 rounded bg-[#D92D3E] text-white text-[10px]">⚡已触达</span>' : ""}
                  </div>
                  <div class="text-[#4E5969] mt-0.5 leading-snug">${escapeHtml(isPostCloseLocked ? "T+1 已锁定 · 次交易日开盘解锁可卖" : sellLocked ? "今日新买入筹码 T+1 锁定，严禁当日卖出/反T" : st.sell_t_cond)}</div>
                  ${isPostCloseLocked && st.sell_t_cond ? `<div class="text-[#606E80] mt-0.5 leading-snug">明日计划：${escapeHtml(st.sell_t_cond)}</div>` : ""}
                </div>
              </div>

              <div class="text-[11px] text-[#4E5969] pt-0.5 border-t border-[#C3CED7]/45">
                <span class="text-[#86909C] mr-1">⑤ 关键防守/突破位：</span><strong class="text-[#1F2329]">${escapeHtml(st.key_levels)}</strong>
              </div>
            </div>
          </div>`;
          })
          .join("")
      : '<div class="text-[#86909C]">当前空仓</div>';

    renderPendingOrdersOnly("b-pending-orders-box", ledger);

    const dumbEl = document.getElementById("b-dumbbell-summary");
    if (dumbEl) {
      const b = snap.buckets || {};
      const ta = Number(snap.total_assets || 0);
      const pctStr = (val) => {
        if (!ta || !val || Number(val) <= 0) return "0%";
        return `${((Number(val) / ta) * 100).toFixed(2)}%`;
      };
      const pharmaHeld = (snap.holdings || []).find((h) => h.role === "pharma_core");
      const pharmaShort = pharmaHeld ? pharmaHeld.name.slice(0, 2) : "";
      const parts = [];
      if (Number(b.short_mv || 0) > 0) {
        parts.push(`战术短攻 ${pctStr(b.short_mv)}`);
      }
      parts.push(`医药${pharmaShort ? `(${pharmaShort})` : ""} ${pctStr(b.pharma_mv)}`);
      parts.push(`红利防守 ${pctStr(b.dividend_mv)}`);
      if (Number(b.consumer_mv || 0) > 0) parts.push(`消费 ${pctStr(b.consumer_mv)}`);
      parts.push(`现金 ${pctStr(b.cash)}`);
      dumbEl.textContent = parts.join(" · ");
    }
  }

  function renderLiveAnchorsCard(config, ledger) {
    const box = document.getElementById("live-anchors-card");
    if (!box) return;
    const la = config?.live_anchors;
    if (!la) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    const statusText = la.status_badge || ledger?.daily_strategy_phase || "";
    const scheduleBar =
      la.next_trading_day || la.review_class_reminder
        ? `<div class="flex flex-wrap items-center gap-1.5 text-[10px]">
            ${la.next_trading_day ? `<span class="px-2 py-0.5 rounded-full bg-[#181D25] text-white font-bold tabular-nums">下个交易日：${escapeHtml(la.next_trading_day)}</span>` : ""}
            ${la.review_class_reminder ? `<span class="px-2 py-0.5 rounded-full bg-[#F0F4FF] text-[#2849C8] border border-[#C2D0FF] font-semibold">${escapeHtml(la.review_class_reminder)}</span>` : ""}
          </div>`
        : "";
    const briefs = (la.morning_brief || [])
      .map((line) => `<div class="leading-snug text-[#334155]">• ${escapeHtml(line)}</div>`)
      .join("");
    const coreAnchors = Array.isArray(la.core_anchors) && la.core_anchors.length
      ? `<div class="space-y-1">
          <div class="text-[10px] font-bold text-[#606E80]">核心情绪与主线锚（单笔 ≤3,500 元 · 只做 00/60 主板）</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            ${la.core_anchors
              .map((a) => {
                const tone = a.tone || "neutral";
                const cardTone =
                  tone === "danger"
                    ? "bg-[#FFF5F6] border-[#FF6572]/50"
                    : tone === "positive"
                    ? "bg-[#EEF9F2]/75 border-[#176B39]/30"
                    : tone === "warning"
                    ? "bg-[#FFFBEB]/85 border-[#FFC955]/65"
                    : "bg-white border-[#C3CED7]/55";
                const pillCls = toneBadgeClass(tone);
                return `
                  <div class="rounded-lg border px-2.5 py-1.5 text-[10px] space-y-0.5 ${cardTone}">
                    <div class="flex flex-wrap items-center justify-between gap-1">
                      <span class="font-bold text-[#181D25] text-[11px]">${escapeHtml(a.name)}${a.code ? ` <span class="font-mono font-normal text-[#606E80] text-[10px]">${escapeHtml(a.code)}</span>` : ""}</span>
                      ${a.tag ? `<span class="px-1.5 py-0.5 rounded-full text-[9px] font-bold whitespace-nowrap ${pillCls}">${escapeHtml(a.tag)}</span>` : ""}
                    </div>
                    <div class="text-[#334155] leading-snug">${escapeHtml(a.detail)}</div>
                  </div>`;
              })
              .join("")}
          </div>
        </div>`
      : "";
    const vanes = (la.three_vanes || [])
      .map((v) => `<div class="rounded-lg bg-white border border-[#C3CED7]/55 px-2 py-1 text-[10px] text-[#1F2329] leading-snug">${escapeHtml(v)}</div>`)
      .join("");
    const cyt = config?.cross_year_themes;
    const crossYearHtml = cyt && Array.isArray(cyt.themes) && cyt.themes.length
      ? `<div class="rounded-xl bg-white border border-[#C3CED7]/65 p-2.5 space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <div class="text-[11px] font-bold text-[#181D25]">${escapeHtml(cyt.title || "🧭 跨年四方向对比与作业定调")}</div>
            ${cyt.updated_at ? `<span class="px-1.5 py-0.5 rounded-full bg-[#F0F4FF] text-[#2849C8] border border-[#C2D0FF] text-[9px] font-semibold">${escapeHtml(cyt.updated_at)}</span>` : ""}
          </div>
          ${cyt.homework_conclusion ? `<div class="rounded-lg bg-[#F0F4FF] border border-[#C2D0FF] px-2.5 py-1.5 text-[10.5px] text-[#192D85] leading-snug"><strong class="font-bold">作业定调：</strong>${escapeHtml(cyt.homework_conclusion)}</div>` : ""}
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            ${cyt.themes
              .map((th) => {
                const isPrimary = th.rank === 1;
                const isSecondary = th.rank === 2;
                const borderCls = isPrimary
                  ? "bg-[#EEF9F2]/65 border-[#176B39]/40"
                  : isSecondary
                  ? "bg-[#F0F4FF]/55 border-[#C2D0FF]"
                  : "bg-[#F8FAFC] border-[#C3CED7]/55";
                const rankCls = isPrimary
                  ? "bg-[#176B39] text-white"
                  : isSecondary
                  ? "bg-[#2849C8] text-white"
                  : "bg-[#F2F3F6] text-[#606E80] border border-[#C3CED7]/60";
                return `
                  <div class="rounded-lg border p-2 text-[10px] space-y-1 ${borderCls}">
                    <div class="flex items-center justify-between gap-1.5">
                      <span class="font-bold text-[#181D25] text-[11px]">${escapeHtml(th.name)} <span class="font-normal text-[#606E80] text-[10px]">${escapeHtml(th.lecture_date || "")}</span></span>
                      <span class="px-1.5 py-0.5 rounded-full text-[9px] font-bold whitespace-nowrap ${rankCls}">${escapeHtml(th.priority_verdict || "")}</span>
                    </div>
                    <div class="text-[#334155] leading-snug"><strong class="text-[#606E80]">核心逻辑：</strong>${escapeHtml(th.core_logic || "")}</div>
                    <div class="text-[#334155] leading-snug"><strong class="text-[#606E80]">资金/催化：</strong>${escapeHtml(th.capital_catalysts || "")}</div>
                    <div class="text-[#4E5969] leading-snug"><strong class="text-[#606E80]">节奏/风控：</strong>${escapeHtml(th.risk_or_cadence || "")}</div>
                  </div>`;
              })
              .join("")}
          </div>
          ${cyt.dual_track_discipline ? `<div class="rounded-lg bg-[#FFFBEB] border border-[#FFC955]/60 px-2.5 py-1 text-[10px] text-[#9A5B00] leading-snug"><strong>双轨纪律：</strong>${escapeHtml(cyt.dual_track_discipline)}</div>` : ""}
        </div>`
      : "";
    const tracks = !crossYearHtml
      ? (la.cross_year_tracks || [])
          .map(
            (t) =>
              `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-[#C3CED7]/65 text-[10px] text-[#1F2329]"><strong class="text-[#2849C8]">${escapeHtml(t.name)}</strong><span class="text-[#606E80]">${escapeHtml(t.note)}</span></span>`
          )
          .join("")
      : "";

    box.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-1.5">
        <h2 class="text-sm font-bold text-[#1F2329]">${escapeHtml(la.title || "📌 盘中盯盘锚")}</h2>
        ${statusText ? `<span class="badge-pill bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/30 text-[10px] font-bold">${escapeHtml(statusText)}</span>` : ""}
      </div>
      ${scheduleBar}
      ${briefs ? `<div class="rounded-xl bg-[#F8FAFC] border border-[#C3CED7]/55 px-2.5 py-2 space-y-1 text-[11px]">${briefs}</div>` : ""}
      ${coreAnchors}
      ${la.market_tone ? `<div class="rounded-lg bg-[#FFFBEB] border border-[#FFC955]/60 px-2.5 py-1.5 text-[11px] text-[#9A5B00] leading-snug"><strong class="font-bold">市场定调：</strong>${escapeHtml(la.market_tone)}</div>` : ""}
      ${vanes ? `<div class="space-y-1"><div class="text-[10px] font-bold text-[#606E80]">节后核心观察锚</div><div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">${vanes}</div></div>` : ""}
      ${la.fade_warning ? `<div class="rounded-lg bg-[#FFF5F6] border border-[#FF6572]/40 px-2.5 py-1.5 text-[10px] font-semibold text-[#D92D3E] leading-snug">${escapeHtml(la.fade_warning)}</div>` : ""}
      ${crossYearHtml}
      ${tracks ? `<div class="flex flex-wrap items-center gap-1.5 text-[10px]"><span class="text-[#86909C] font-semibold">跨年四方向：</span>${tracks}</div>` : ""}`;
  }

  function renderPendingOrdersOnly(containerId, ledger) {
    const box = document.getElementById(containerId);
    if (!box) return;
    const orders = Array.isArray(ledger?.pending_orders) ? ledger.pending_orders : [];
    if (!orders.length) {
      box.innerHTML = "";
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    box.innerHTML = `<div class="rounded-xl bg-[#F8FAFC] border border-[#C3CED7]/60 p-2.5 space-y-1.5 text-[11px]">
        <div class="flex items-center justify-between gap-2">
          <span class="font-bold text-[#1F2329]">在途委托（${orders.length} 笔 · 均待成交）</span>
          <span class="px-1.5 py-0.5 rounded-full bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/60 text-[10px] font-semibold whitespace-nowrap shrink-0">挂单监控</span>
        </div>
        <div class="space-y-1">
          ${orders
            .map(
              (o) => `
            <div class="rounded-lg bg-white border border-[#C3CED7]/50 px-2.5 py-1.5 leading-snug">
              <div class="flex flex-wrap items-center justify-between gap-1.5">
                <div>
                  <strong class="text-[#1F2329]">${escapeHtml(o.name)} (${escapeHtml(o.code)})</strong>
                  <span class="ml-1 px-1.5 py-0.2 rounded bg-[#FFF5F6] text-[#D92D3E] text-[10px] font-semibold">卖出 ${o.shares} 股 @ ${fmtNum(o.price, 2)}</span>
                </div>
                <span class="text-[10px] text-[#606E80] font-semibold">${escapeHtml(o.status || "待成交")}</span>
              </div>
              ${o.hint ? `<div class="text-[10px] text-[#4E5969] mt-0.5">${escapeHtml(o.hint)}</div>` : ""}
            </div>`
            )
            .join("")}
        </div>
      </div>`;
  }

  function renderTabDIntradayLogs(containerId, ledger) {
    const box = document.getElementById(containerId);
    if (!box) return;
    const cleared = Array.isArray(ledger?.cleared_today) ? ledger.cleared_today : [];
    const logs = Array.isArray(ledger?.intraday_discipline_logs) ? ledger.intraday_discipline_logs : [];
    if (!cleared.length && !logs.length) {
      box.innerHTML = "";
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");

    const clearedHtml = cleared.length
      ? `<div class="rounded-xl bg-[#F2F3F6] border border-[#C3CED7]/60 p-2.5 space-y-1.5 text-[11px]">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-bold text-[#1F2329]">今日清仓归档（${cleared.length} 只）</span>
            <span class="text-[10px] text-[#606E80] whitespace-nowrap">已移出活跃持仓</span>
          </div>
          ${cleared
            .map(
              (c) => `
            <div class="rounded-lg bg-white border border-[#C3CED7]/50 px-2.5 py-1.5 space-y-0.5 leading-snug">
              <div class="flex flex-wrap items-center justify-between gap-1.5">
                <div class="min-w-0">
                  <strong class="text-[#1F2329]">${escapeHtml(c.name)} (${escapeHtml(c.code)})</strong>
                  <span class="ml-1 px-1.5 py-0.2 rounded bg-[#F2F3F6] text-[#606E80] text-[10px] font-semibold tabular-nums">${fmtNum(c.price, 2)} × ${c.shares} 股</span>
                </div>
                <span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums whitespace-nowrap shrink-0 ${Number(c.net_pnl || 0) >= 0 ? "bg-[#FFF5F6] text-[#D92D3E]" : "bg-[#EEF9F2] text-[#176B39]"}">净落袋 ${fmtSignedRmb(c.net_pnl)}</span>
              </div>
              <div class="text-[10px] text-[#4E5969]">${escapeHtml(c.note)}</div>
            </div>`
            )
            .join("")}
        </div>`
      : "";

    const logsHtml = logs.length
      ? `<div class="rounded-xl bg-[#F8FAFC] border border-[#C3CED7]/55 p-2.5 space-y-1">
          <div class="flex items-center justify-between gap-2 px-0.5">
            <span class="text-[11px] font-bold text-[#1F2329]">撤单与纪律日志（${logs.length} 笔）</span>
            <span class="text-[10px] text-[#176B39] font-semibold whitespace-nowrap">闭环打卡</span>
          </div>
          <div class="divide-y divide-[#C3CED7]/40 rounded-lg bg-white border border-[#C3CED7]/50 overflow-hidden">
            ${logs
              .map(
                (l) => `
              <div class="px-2.5 py-1.5 text-[10px] space-y-0.5 leading-snug">
                <div class="flex items-start justify-between gap-2">
                  <strong class="text-[#14532D] min-w-0">${escapeHtml(l.title)}</strong>
                  <span class="px-1.5 py-0.5 rounded-full bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25 font-semibold tabular-nums whitespace-nowrap shrink-0 text-[9px]">${escapeHtml(l.time || "")}</span>
                </div>
                <div class="text-[#4E5969]">${escapeHtml(l.detail)}</div>
              </div>`
              )
              .join("")}
          </div>
        </div>`
      : "";

    box.innerHTML = clearedHtml + logsHtml;
  }

  // ==================== 当下热点指数 & 连板梯队雷达 + 双维共振计分 ====================
  function getRadarScoreMap(config) {
    const sectors = config?.hot_sector_radar?.sectors || [];
    const saved = lsGet(LS_RADAR_SCORES_KEY, {});
    const map = {};
    sectors.forEach((s) => {
      const ov = saved && Object.prototype.hasOwnProperty.call(saved, s.id) ? saved[s.id] : undefined;
      const raw = ov !== undefined ? ov : s.hot_index;
      if (raw === null || raw === undefined || raw === "") {
        map[s.id] = null;
      } else {
        const n = Number(raw);
        map[s.id] = Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null;
      }
    });
    return map;
  }

  function hasRadarOverrides() {
    const saved = lsGet(LS_RADAR_SCORES_KEY, {});
    return Boolean(saved && typeof saved === "object" && Object.keys(saved).length > 0);
  }

  function classifyRadarTier(score, statusHint, customLabel, isOverridden) {
    if (score === null || score === undefined || !Number.isFinite(Number(score))) {
      return {
        label: statusHint || "待天梯校验",
        shortLabel: "待天梯校验",
        cls: "bg-[#F2F3F6] text-[#606E80] border border-[#C3CED7]/70",
      };
    }
    const n = Number(score);
    const useCustom = Boolean(!isOverridden && customLabel);
    if (n >= 80) {
      return {
        label: useCustom ? customLabel : "🔥 S级体系主线",
        shortLabel: "🔥 S级",
        cls: "bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/45",
      };
    }
    if (n >= 65) {
      return {
        label: useCustom ? customLabel : "🟡 A级发酵支线",
        shortLabel: "🟡 A级",
        cls: "bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/60",
      };
    }
    return {
      label: useCustom ? customLabel : "⚪ 一日游警戒（禁追高）",
      shortLabel: n < 45 ? "⚪ 熔断" : "⚪ 警戒",
      cls: n < 45
        ? "bg-[#FFF5F6]/70 text-[#D92D3E] border border-[#FF6572]/45"
        : "bg-[#F2F3F6] text-[#4E5969] border border-[#94A3B8]/80",
    };
  }

  function computeWatchlistDualScore(w, config, radarMap) {
    const formula = config?.hot_sector_radar?.formula || {};
    const stockW = Number(formula.stock_weight ?? 0.7);
    const secW = Number(formula.sector_weight ?? 0.3);
    const minAdmit = Number(formula.min_admit ?? 70);
    const cbBelow = Number(formula.circuit_breaker_below ?? 55);

    const stockScore = Number(w.stock_score ?? w.score ?? 0);
    const sectors = config?.hot_sector_radar?.sectors || [];
    const secMeta = w.sector_id ? sectors.find((s) => s.id === w.sector_id) : null;
    const sectorTheme = w.sector_theme || secMeta?.name || "未绑定板块";

    if (w.defense_exempt) {
      return {
        stockScore,
        sectorScore: null,
        compositeScore: stockScore,
        sectorPending: false,
        defenseExempt: true,
        defenseBadge: w.defense_badge || "🛡️ 独立防御锚（不计题材连板权重）",
        circuitBreaker: false,
        admitted: stockScore >= minAdmit,
        sectorTheme,
        sectorName: secMeta?.name || "独立防御",
        tierInfo: null,
      };
    }

    const rawSec = w.sector_id && radarMap ? radarMap[w.sector_id] : null;
    if (rawSec !== null && rawSec !== undefined && Number.isFinite(Number(rawSec))) {
      const secScore = Math.min(100, Math.max(0, Number(rawSec)));
      const compositeScore = Math.round((stockScore * stockW + secScore * secW) * 10) / 10;
      return {
        stockScore,
        sectorScore: secScore,
        compositeScore,
        sectorPending: false,
        defenseExempt: false,
        defenseBadge: "",
        circuitBreaker: secScore < cbBelow,
        admitted: compositeScore >= minAdmit,
        sectorTheme,
        sectorName: secMeta?.name || sectorTheme,
        tierInfo: classifyRadarTier(secScore, secMeta?.status_hint),
      };
    }

    return {
      stockScore,
      sectorScore: null,
      compositeScore: stockScore,
      sectorPending: true,
      defenseExempt: false,
      defenseBadge: "",
      circuitBreaker: false,
      admitted: stockScore >= minAdmit,
      sectorTheme,
      sectorName: secMeta?.name || sectorTheme,
      tierInfo: classifyRadarTier(null, "待天梯校验"),
    };
  }

  function updateRadarBadgesAndStatus(config, activeInput) {
    const radar = config?.hot_sector_radar || {};
    const sectors = radar.sectors || [];
    const radarMap = getRadarScoreMap(config);
    const verifiedCount = sectors.filter((s) => radarMap[s.id] !== null).length;

    const statusPill = document.getElementById("radar-status-pill");
    if (statusPill) {
      if (verifiedCount === 0) {
        statusPill.textContent = radar.status_label || "待导入连板天梯校验精确分";
        statusPill.className = "badge-pill bg-[#F2F3F6] text-[#606E80] border border-[#C3CED7]/70 text-[10px] font-semibold whitespace-nowrap";
      } else if (verifiedCount === sectors.length) {
        statusPill.textContent = radar.status_label || `已校验 ${verifiedCount}/${sectors.length}（实时共振生效）`;
        statusPill.className = "badge-pill bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25 text-[10px] font-semibold whitespace-nowrap";
      } else {
        statusPill.textContent = `已校验 ${verifiedCount}/${sectors.length} · 余待天梯`;
        statusPill.className = "badge-pill bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/60 text-[10px] font-semibold whitespace-nowrap";
      }
    }

    const resetBtn = document.getElementById("reset-radar-scores-btn");
    if (resetBtn) {
      resetBtn.classList.toggle("hidden", !hasRadarOverrides());
    }

    const saved = lsGet(LS_RADAR_SCORES_KEY, {}) || {};
    sectors.forEach((s) => {
      const sc = radarMap[s.id];
      const isOv = Object.prototype.hasOwnProperty.call(saved, s.id);
      const tier = classifyRadarTier(sc, s.status_hint, s.custom_tier_label, isOv);
      document.querySelectorAll(`[data-radar-badge-id="${s.id}"]`).forEach((el) => {
        el.textContent = tier.label;
        el.className = `badge-pill text-[10px] font-semibold whitespace-nowrap ${tier.cls}`;
      });
      document.querySelectorAll(`[data-radar-badge-short-id="${s.id}"]`).forEach((el) => {
        el.textContent = sc === null ? "待校验" : tier.shortLabel;
        el.className = `px-1.5 py-0.5 rounded-full text-[9px] font-semibold whitespace-nowrap ${tier.cls}`;
      });
      document.querySelectorAll(`input[data-radar-sector-id="${s.id}"]`).forEach((inp) => {
        if (inp !== activeInput) {
          inp.value = sc === null ? "" : String(sc);
        }
      });
    });
  }

  function handleRadarScoreInput(inp) {
    if (!cachedState) return;
    const config = getEffectiveConfig(cachedState.config, cachedState.ledger);
    const ledger = getEffectiveLedger(cachedState.ledger);
    const snap = computeSnapshotClient(ledger, cachedState.daily, config);
    const sectorId = inp.getAttribute("data-radar-sector-id");
    if (!sectorId) return;

    const raw = String(inp.value ?? "").trim();
    const saved = { ...(lsGet(LS_RADAR_SCORES_KEY, {}) || {}) };
    if (raw === "") {
      delete saved[sectorId];
    } else {
      const n = Number(raw);
      if (!Number.isFinite(n)) return;
      saved[sectorId] = Math.min(100, Math.max(0, Math.round(n * 10) / 10));
    }
    try {
      localStorage.setItem(LS_RADAR_SCORES_KEY, JSON.stringify(saved));
    } catch (_) {}

    updateRadarBadgesAndStatus(config, inp);
    renderTabCWatchlist(snap, ledger, cachedState.daily, config);
  }

  function bindRadarInputs(rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll("input[data-radar-sector-id]").forEach((inp) => {
      inp.addEventListener("input", () => handleRadarScoreInput(inp));
      inp.addEventListener("change", () => handleRadarScoreInput(inp));
    });
  }

  function renderHotSectorRadar(config, ledger) {
    const grid = document.getElementById("hot-sector-radar-grid");
    const weightsBox = document.getElementById("radar-model-weights");
    if (!grid) return;
    const radar = config?.hot_sector_radar;
    if (!radar) return;

    if (weightsBox) {
      weightsBox.innerHTML = (radar.model_weights || [])
        .map(
          (mw) => `
          <div class="rounded-lg bg-white border border-[#C3CED7]/55 px-2 py-1.5">
            <div class="flex items-center justify-between gap-1 font-bold text-[#1F2329]">
              <span class="truncate">${escapeHtml(mw.name)}</span>
              <span class="text-[#3765F6] tabular-nums shrink-0">${mw.points}分</span>
            </div>
            <div class="text-[10px] text-[#606E80] mt-0.5 leading-snug">${escapeHtml(mw.desc)}</div>
          </div>`
        )
        .join("");
    }

    const moodBox = document.getElementById("radar-market-mood");
    if (moodBox) {
      const mm = radar.market_mood;
      if (mm) {
        moodBox.innerHTML = `
          <div class="rounded-xl bg-[#F8FAFC] border border-[#C3CED7]/60 px-2.5 py-2 space-y-1.5 text-[11px]">
            <div class="flex flex-wrap items-center justify-between gap-1.5">
              <span class="font-bold text-[#1F2329]">市场情绪 &amp; 连板退潮</span>
              <span class="px-2 py-0.5 rounded-full bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/45 text-[10px] font-bold">${escapeHtml(mm.verdict)}</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <div class="rounded-lg bg-[#FFF5F6] border border-[#FF6572]/35 px-2 py-1 text-[#9F1239] leading-snug">
                <strong class="text-[#D92D3E]">涨停天梯：</strong>${escapeHtml(mm.limit_up_text)}
              </div>
              <div class="rounded-lg bg-[#EEF9F2] border border-[#176B39]/25 px-2 py-1 text-[#14532D] leading-snug">
                <strong class="text-[#176B39]">跌停负反馈：</strong>${escapeHtml(mm.limit_down_text)}
              </div>
            </div>
            ${mm.positive_anchor ? `<div class="rounded-lg bg-[#F0F4FF] border border-[#C2D0FF] px-2 py-1 text-[10px] text-[#2849C8] leading-snug"><strong>辅助正向情绪：</strong>${escapeHtml(mm.positive_anchor)}</div>` : ""}
          </div>`;
        moodBox.classList.remove("hidden");
      } else {
        moodBox.innerHTML = "";
        moodBox.classList.add("hidden");
      }
    }

    const radarMap = getRadarScoreMap(config);
    const savedOv = lsGet(LS_RADAR_SCORES_KEY, {}) || {};
    const stocks = config?.stocks || {};
    grid.innerHTML = (radar.sectors || [])
      .map((s) => {
        const sc = radarMap[s.id];
        const tier = classifyRadarTier(sc, s.status_hint, s.custom_tier_label, Object.prototype.hasOwnProperty.call(savedOv, s.id));
        const linkedHtml = (s.linked_codes || []).length
          ? (s.linked_codes || [])
              .map((c) => {
                const nm = stocks[c]?.name || c;
                return `<span class="px-1.5 py-0.5 rounded-full bg-[#F0F4FF] text-[#2849C8] border border-[#C2D0FF] text-[10px] font-semibold whitespace-nowrap">${escapeHtml(nm)}</span>`;
              })
              .join("")
          : '<span class="text-[10px] text-[#86909C]">无观察池关联</span>';

        return `
          <div class="rounded-xl bg-[#F2F3F6] border border-[#C3CED7]/60 p-2.5 space-y-1.5 text-xs">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0 space-y-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <strong class="text-[13px] font-bold text-[#1F2329]">${escapeHtml(s.name)}</strong>
                  <span data-radar-badge-id="${escapeHtml(s.id)}" class="badge-pill text-[10px] font-semibold whitespace-nowrap ${tier.cls}">${escapeHtml(tier.label)}</span>
                </div>
              </div>
              <label class="inline-flex items-center gap-1 shrink-0 bg-white border border-[#C3CED7]/70 rounded-lg px-1.5 py-1 text-[10px] text-[#606E80]" title="手动输入 0–100 热点指数，实时联动观察池综合战力分">
                <span class="whitespace-nowrap">热点分</span>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  inputmode="decimal"
                  data-radar-sector-id="${escapeHtml(s.id)}"
                  value="${sc === null ? "" : escapeHtml(String(sc))}"
                  placeholder="待校"
                  class="w-11 text-right font-bold text-[12px] text-[#181D25] tabular-nums bg-transparent outline-none"
                />
              </label>
            </div>
            <div class="rounded-lg bg-white border border-[#C3CED7]/50 px-2 py-1 text-[11px] leading-snug">
              <span class="text-[#86909C]">梯队结构：</span><strong class="text-[#1F2329] font-semibold">${escapeHtml(s.echelon)}</strong>
            </div>
            <div class="text-[11px] text-[#4E5969] leading-snug">${escapeHtml(s.note)}</div>
            <div class="flex flex-wrap items-center gap-1 pt-0.5">
              <span class="text-[10px] text-[#86909C]">关联池：</span>${linkedHtml}
            </div>
          </div>`;
      })
      .join("");

    updateRadarBadgesAndStatus(config, null);
    bindRadarInputs(grid);
  }

  function renderRadarQuickBar(containerId, config) {
    const box = document.getElementById(containerId);
    if (!box) return;
    const radar = config?.hot_sector_radar;
    if (!radar) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    const radarMap = getRadarScoreMap(config);

    box.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
        <span class="font-bold text-[#1F2329]">板块热点指数快调（个股×70% + 板块×30%）</span>
        <span class="text-[#606E80]">输入分值实时重算排序 · &lt;55分熔断</span>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5">
        ${(radar.sectors || [])
          .map((s) => {
            const sc = radarMap[s.id];
            const tier = classifyRadarTier(sc, s.status_hint, s.custom_tier_label, Object.prototype.hasOwnProperty.call(lsGet(LS_RADAR_SCORES_KEY, {}) || {}, s.id));
            return `
              <div class="radar-quick-tile flex items-center justify-between gap-1.5 rounded-lg bg-white border border-[#C3CED7]/60 px-2 py-1 text-[10px] min-w-0 overflow-hidden">
                <div class="min-w-0 flex-1">
                  <div class="font-semibold text-[#1F2329] truncate">${escapeHtml(s.name)}</div>
                  <span data-radar-badge-short-id="${escapeHtml(s.id)}" class="inline-block max-w-full truncate mt-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-semibold whitespace-nowrap ${tier.cls}">${sc === null ? "待校验" : escapeHtml(tier.shortLabel)}</span>
                </div>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  inputmode="decimal"
                  data-radar-sector-id="${escapeHtml(s.id)}"
                  value="${sc === null ? "" : escapeHtml(String(sc))}"
                  placeholder="--"
                  class="radar-quick-input w-10 shrink-0 rounded border border-[#C3CED7]/70 bg-[#F8FAFC] px-1 py-0.5 text-right text-[11px] font-bold text-[#181D25] tabular-nums outline-none focus:border-[#3765F6]"
                />
              </div>`;
          })
          .join("")}
      </div>`;

    bindRadarInputs(box);
  }

  function renderBoxTrackingPool(containerId, config, keyPrefix = "c-box") {
    const box = document.getElementById(containerId);
    if (!box) return;
    const pool = config?.box_tracking_pool;
    const items = Array.isArray(pool?.items) ? pool.items : [];
    if (!items.length) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    const btnId = `${keyPrefix}-toggle-btn`;
    const bodyId = `${keyPrefix}-body`;
    const chevId = `${keyPrefix}-chev`;
    const existingBody = document.getElementById(bodyId);
    const wasOpen = Boolean(existingBody && !existingBody.classList.contains("hidden"));
    const summaryHint = pool.summary_hint || items.map((it) => it.name).join(" / ");
    const cardsHtml = items
      .map(
        (it) => `
        <div class="rounded-xl bg-[#F0F4FF]/65 border border-[#C2D0FF] p-3 text-[11px] space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <div class="flex flex-wrap items-center gap-1.5">
              <strong class="text-[13px] text-[#0F172A]">${escapeHtml(it.name)}</strong>
              <span class="text-[10px] font-mono text-[#606E80]">${escapeHtml(it.code)}.${escapeHtml(it.market || "")}</span>
            </div>
            <span class="badge-pill bg-[#EEF2FF] text-[#1D4ED8] border border-[#93C5FD] text-[10px] font-bold">${escapeHtml(it.badge)}</span>
          </div>
          <div class="rounded-lg bg-white border border-[#DBEAFE] px-2.5 py-1.5 text-[10px] text-[#334155] leading-snug">
            ${escapeHtml(it.evidence)}
          </div>
          <div class="space-y-1">
            <div class="text-[10px] font-bold text-[#1E3A8A]">重新入局 3 条硬门槛（每日追踪通达信指标，缺一不伸手）：</div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              ${(it.reentry_rules || [])
                .map(
                  (r, i) => `
                <div class="rounded-lg bg-white border border-[#C3CED7]/55 px-2 py-1.5 text-[10px] leading-snug">
                  <div class="font-bold text-[#1D4ED8]">${i + 1}. ${escapeHtml(r.label)}</div>
                  <div class="text-[#4E5969] mt-0.5">${escapeHtml(r.text)}</div>
                </div>`
                )
                .join("")}
            </div>
          </div>
        </div>`
      )
      .join("");
    box.innerHTML = `
      <button id="${btnId}" type="button" class="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-white/50 transition">
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="text-xs font-bold text-[#1D4ED8] truncate">${escapeHtml(pool.title || "⏳ 退潮卧薪尝胆 · 箱体跟踪池")}</div>
          <div class="text-[10px] text-[#606E80] truncate">${escapeHtml(summaryHint)}</div>
        </div>
        <span id="${chevId}" class="text-[11px] font-semibold text-[#3765F6] shrink-0 whitespace-nowrap">${wasOpen ? "收起 ▴" : "展开 ▾"}</span>
      </button>
      <div id="${bodyId}" class="${wasOpen ? "" : "hidden"} border-t border-[#C3CED7]/55 px-3 py-2.5 space-y-2 bg-white/75">
        ${cardsHtml}
      </div>`;
    document.getElementById(btnId)?.addEventListener("click", () => {
      const body = document.getElementById(bodyId);
      const chev = document.getElementById(chevId);
      if (!body) return;
      const isHidden = body.classList.toggle("hidden");
      if (chev) chev.textContent = isHidden ? "展开 ▾" : "收起 ▴";
    });
  }

  function renderOvernightAmbushCard(containerId, config, keyPrefix, defaultOpen = false) {
    const box = document.getElementById(containerId);
    if (!box) return;
    const amb = config?.overnight_ambush_rules;
    if (!amb) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    const btnId = `${keyPrefix}-toggle-btn`;
    const bodyId = `${keyPrefix}-body`;
    const chevId = `${keyPrefix}-chev`;
    const existingBody = document.getElementById(bodyId);
    const wasOpen = existingBody ? !existingBody.classList.contains("hidden") : Boolean(defaultOpen);
    const candidates = Array.isArray(amb.candidates) ? amb.candidates : [];

    const summaryPill = candidates.length
      ? `<span class="px-1.5 py-0.5 rounded-full bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25 text-[9px] font-semibold whitespace-nowrap shrink-0">候选 ${candidates.length} 只</span>`
      : `<span class="px-1.5 py-0.5 rounded-full bg-[#F0F4FF] text-[#2849C8] border border-[#C2D0FF] text-[9px] font-semibold whitespace-nowrap shrink-0">预备槽 · 0 只</span>`;

    const candidateCardsHtml = candidates
      .map((c) => {
        if (typeof c === "string") {
          return `<div class="ambush-cand-card text-[11px] text-[#181D25] leading-snug break-words">${escapeHtml(c)}</div>`;
        }
        if (!c || typeof c !== "object") return "";
        const statusStr = String(c.grade || c.status || "").trim();
        let statusCls = "bg-[#F2F3F6] text-[#606E80] border border-[#C3CED7]/60";
        if (statusStr.includes("🟢")) {
          statusCls = "bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25";
        } else if (statusStr.includes("🟡")) {
          statusCls = "bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/60";
        } else if (statusStr.includes("🔴") || statusStr.includes("🚫")) {
          statusCls = "bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/35";
        }

        const rawScore = c.feilong_score !== undefined && c.feilong_score !== null && c.feilong_score !== "" ? c.feilong_score : c.score;
        const hasScore = rawScore !== undefined && rawScore !== null && rawScore !== "" && Number.isFinite(Number(rawScore));
        let scoreBadgeHtml = "";
        if (hasScore) {
          const scoreNum = Number(rawScore);
          const scoreDigits = Number.isInteger(scoreNum) ? String(scoreNum) : scoreNum.toFixed(1).replace(/\.0$/, "");
          const isBl = String(c.grade || "").toUpperCase() === "BLACKLIST";
          const scoreCls = isBl || scoreNum < 65
            ? "bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/45"
            : scoreNum >= 80
            ? "bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/35"
            : "bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/70";
          scoreBadgeHtml = `<span class="px-1.5 py-0.5 rounded-full text-[9.5px] font-bold tabular-nums whitespace-nowrap shrink-0 ${scoreCls}">${escapeHtml(`${scoreDigits}分`)}</span>`;
        }

        const bd = c.score_breakdown && typeof c.score_breakdown === "object" ? c.score_breakdown : null;
        const scoreNoteText = String(c.score_note || "").trim();
        const breakdownHtml = bd
          ? `<div class="space-y-1">
              <div class="ambush-score-bar" style="display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;">
                <div class="ambush-score-cell"><div class="ambush-score-label">控盘</div><div class="ambush-score-val">${escapeHtml(bd.ctrl ?? 0)}/30</div></div>
                <div class="ambush-score-cell"><div class="ambush-score-label">换手</div><div class="ambush-score-val">${escapeHtml(bd.flow ?? 0)}/25</div></div>
                <div class="ambush-score-cell"><div class="ambush-score-label">主线</div><div class="ambush-score-val">${escapeHtml(bd.sector ?? 0)}/20</div></div>
                <div class="ambush-score-cell"><div class="ambush-score-label">封板</div><div class="ambush-score-val">${escapeHtml(bd.board ?? 0)}/15</div></div>
                <div class="ambush-score-cell"><div class="ambush-score-label">基本</div><div class="ambush-score-val">${escapeHtml(bd.fund ?? 0)}/10</div></div>
              </div>
              ${scoreNoteText ? `<div class="text-[10px] text-[#9A5B00] leading-snug break-words">${escapeHtml(scoreNoteText)}</div>` : ""}
            </div>`
          : scoreNoteText
          ? `<div class="text-[10px] text-[#9A5B00] leading-snug break-words">${escapeHtml(scoreNoteText)}</div>`
          : "";

        const limitText = String(c.limit_range || c.regular_zone || c.price || "--").trim();
        const weakLimitText = String(c.weak_limit_range || c.extreme_zone || "").trim();
        const weakHintText = String(c.weak_trigger_hint || "").trim();
        const gateText = String(c.gate_check || c.risk_status || "").trim();
        let gateCls = "bg-[#F2F3F6] text-[#606E80]";
        if (/待查|待核|警示|预警|质押|担保|锁顶|弱封|禁盲挂|禁追高|禁碰|超红线/.test(gateText)) {
          gateCls = "bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/50";
        } else if (/通过|无预警|安全/.test(gateText)) {
          gateCls = "bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25";
        }
        const noteText = String(c.note || "").trim();
        const weakBoxHtml = weakLimitText
          ? `<div class="ambush-weak-box space-y-1">
              <div class="flex items-start justify-between gap-1.5 flex-wrap">
                <span class="ambush-weak-pill inline-flex items-center px-1.5 py-0.5 rounded-full bg-[#DC2626] text-white text-[9.5px] font-bold whitespace-nowrap shrink-0">🔴 弱市 / 冰点极值档</span>
                ${weakHintText ? `<span class="text-[9px] text-[#606E80] leading-snug break-words">${escapeHtml(weakHintText)}</span>` : ""}
              </div>
              <div class="ambush-weak-price text-[13px] font-bold text-[#DC2626] leading-snug tabular-nums break-words">${escapeHtml(weakLimitText)}</div>
            </div>`
          : "";

        return `
          <div class="ambush-cand-card space-y-1.5">
            <div class="flex items-start justify-between gap-1.5 flex-wrap">
              <div class="inline-flex items-center gap-1.5 min-w-0 flex-wrap">
                <span class="text-[12px] font-bold text-[#181D25]">${escapeHtml(c.name || "--")}</span>
                ${c.code ? `<span class="text-[10px] font-mono text-[#606E80] tabular-nums">${escapeHtml(c.code)}</span>` : ""}
                ${scoreBadgeHtml}
              </div>
              <div class="flex items-center gap-1 flex-wrap justify-end min-w-0">
                ${statusStr ? `<span class="px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold break-words ${statusCls}">${escapeHtml(statusStr)}</span>` : ""}
              </div>
            </div>
            ${breakdownHtml}
            <div class="ambush-limit-box rounded-lg bg-[#EEF9F2] border border-[#176B39]/25 px-2 py-1.5 space-y-0.5">
              <div class="text-[9.5px] font-semibold text-[#176B39]/85">🟢 常规限价低吸区</div>
              <div class="text-[12px] font-bold text-[#14532D] leading-snug tabular-nums break-words">${escapeHtml(limitText)}</div>
            </div>
            ${weakBoxHtml}
            ${
              gateText || noteText
                ? `<div class="space-y-1 text-[10px] leading-snug">
                    ${gateText ? `<div class="rounded-md px-1.5 py-1 break-words ${gateCls}"><span class="font-semibold">排雷状态：</span>${escapeHtml(gateText)}</div>` : ""}
                    ${noteText ? `<div class="text-[#4E5969] break-words"><span class="font-semibold text-[#181D25]">执行备注：</span>${escapeHtml(noteText)}</div>` : ""}
                  </div>`
                : ""
            }
          </div>`;
      })
      .join("");

    const prepSubtitle = amb.prep_slot_text
      ? `<div class="text-[10px] text-[#4E5969] leading-snug">${escapeHtml(amb.prep_slot_text)}</div>`
      : "";

    box.innerHTML = `
      <button id="${btnId}" type="button" class="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-white/50 transition">
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-xs font-bold text-[#181D25] truncate">${escapeHtml(amb.title || "飞龙高分 · 隔夜低吸埋伏法")}</span>
            ${summaryPill}
          </div>
          <div class="text-[10px] text-[#606E80] truncate">${escapeHtml(amb.prep_slot_title || "次日隔夜埋伏预备槽")}</div>
        </div>
        <span id="${chevId}" class="text-[11px] font-semibold text-[#3765F6] shrink-0 whitespace-nowrap">${wasOpen ? "收起 ▴" : "展开 ▾"}</span>
      </button>
      <div id="${bodyId}" class="${wasOpen ? "" : "hidden"} border-t border-[#C3CED7]/55 px-3 py-2.5 space-y-2.5 text-[11px] bg-white/75">
        <div class="rounded-lg border border-dashed border-[#3765F6]/50 bg-[#F0F4FF]/55 p-2.5 space-y-2">
          <div class="space-y-0.5">
            <div class="text-[11px] font-bold text-[#2849C8]">${escapeHtml(amb.prep_slot_title || "次日隔夜埋伏预备槽")}</div>
            ${prepSubtitle}
          </div>
          ${candidates.length ? `<div class="ambush-candidates-grid grid grid-cols-1 sm:grid-cols-2 gap-2">${candidateCardsHtml}</div>` : ""}
          ${amb.eliminated_scores_memo ? `<div class="text-[10px] text-[#606E80] bg-white/80 rounded-lg border border-[#C3CED7]/55 px-2 py-1 leading-snug break-words">${escapeHtml(amb.eliminated_scores_memo)}</div>` : ""}
        </div>
        <div class="pt-1.5 border-t border-[#C3CED7]/45 space-y-1.5 text-[10px] text-[#606E80]">
          <div class="leading-snug"><strong class="text-[#1F2329]">底层逻辑：</strong>${escapeHtml(amb.logic || "")}</div>
          <div class="space-y-1">
            <div class="font-bold text-[#1F2329]">${(amb.safeguards || []).length} 道铁尺（缺一不可）：</div>
            <ol class="list-decimal list-inside space-y-0.5 leading-snug">
              ${(amb.safeguards || [])
                .map((s) => `<li><strong class="text-[#1D4ED8]">${escapeHtml(s.label || "")}：</strong>${escapeHtml(s.text || "")}</li>`)
                .join("")}
            </ol>
          </div>
          ${amb.case_anchor ? `<div class="rounded-lg bg-[#EEF9F2] border border-[#176B39]/30 px-2.5 py-1.5 text-[10px] text-[#14532D] leading-snug"><strong>实盘验证锚：</strong>${escapeHtml(amb.case_anchor)}</div>` : ""}
        </div>
      </div>`;

    document.getElementById(btnId)?.addEventListener("click", () => {
      const body = document.getElementById(bodyId);
      const chev = document.getElementById(chevId);
      if (!body) return;
      const isHidden = body.classList.toggle("hidden");
      if (chev) chev.textContent = isHidden ? "展开 ▾" : "收起 ▴";
    });
  }

  function renderBlacklistArchive(containerId, config, downgraded = [], keyPrefix = "c-bl") {
    if (typeof downgraded === "string") {
      keyPrefix = downgraded;
      downgraded = [];
    }
    const box = document.getElementById(containerId);
    if (!box) return;
    const list = config?.watchlist_rules?.excluded_examples || [];
    const blacklisted = list.filter((e) => e.blacklisted);
    const downgradedList = Array.isArray(downgraded) ? downgraded : [];
    const others = list.filter((e) => !e.blacklisted).slice(0, 8);
    if (!blacklisted.length && !downgradedList.length && !others.length) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    const btnId = `${keyPrefix}-toggle-btn`;
    const bodyId = `${keyPrefix}-body`;
    const chevId = `${keyPrefix}-chev`;
    const wasOpen = Boolean(document.getElementById(bodyId) && !document.getElementById(bodyId).classList.contains("hidden"));
    const reviewNote = config?.watchlist_rules?.risk_gate?.review_note || "";
    const radarMap = getRadarScoreMap(config);
    const blHtml = blacklisted
      .map(
        (e) => `
        <div class="rounded-xl bg-[#FFF5F6] border-2 border-[#D92D3E]/70 px-3 py-2 text-[11px] space-y-1">
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <div class="flex flex-wrap items-center gap-1.5">
              <strong class="text-[#9F1239] text-[12px]">${escapeHtml(e.name)}</strong>
              <span class="text-[#9F1239]/75 font-mono text-[10px]">${escapeHtml(e.code)}</span>
              <span class="px-2 py-0.5 rounded-full bg-[#D92D3E] text-white text-[10px] font-bold">${escapeHtml(e.badge || "🚫 一票否决拉黑")}</span>
            </div>
            <span class="text-[10px] font-semibold text-[#9F1239]">原飞龙 ${e.score}分 · 预案作废</span>
          </div>
          <div class="text-[#7F1D1D] leading-snug">${escapeHtml(e.reason)}</div>
        </div>`
      )
      .join("");
    const downgradedHtml = downgradedList.length
      ? `<div class="space-y-1.5 pt-1">
          <div class="text-[10px] font-bold text-[#9A5B00]">降级观察（&lt;70分或板块熔断 · ${downgradedList.length}只）</div>
          ${downgradedList
            .map((entry) => {
              const w = entry && entry.w ? entry.w : entry;
              if (!w) return "";
              const dual = entry && entry.dual ? entry.dual : computeWatchlistDualScore(w, config, radarMap);
              const badgeText = dual.circuitBreaker ? "降级·熔断" : "降级<70";
              const reasonText = dual.circuitBreaker
                ? w.circuit_breaker_label || "⚠️ 板块<55分触发熔断 · 禁追高仅看深踩"
                : "综合分 <70 分未达正式重点池准入门槛";
              const buyLow = Number(w.buy_low || 0);
              const buyHigh = Number(w.buy_high || 0);
              const noteText = String(w.strategy_note || w.trigger_short || "").trim();
              const scoreText = `综合 ${dual.compositeScore.toFixed(1)}分 ｜ 飞龙 ${dual.stockScore} · 热点 ${dual.sectorPending ? "待校" : dual.sectorScore}`;
              return `
                <div class="rounded-xl bg-[#FFFBEB]/85 border border-[#FFC955]/70 px-3 py-2 text-[11px] space-y-1">
                  <div class="flex flex-wrap items-center justify-between gap-1.5">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <strong class="text-[#92400E] text-[12px]">${escapeHtml(w.name)}</strong>
                      <span class="text-[#92400E]/75 font-mono text-[10px]">${escapeHtml(w.code)}</span>
                      <span class="px-1.5 py-0.5 rounded-full bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/45 text-[9.5px] font-bold">${escapeHtml(badgeText)}</span>
                    </div>
                    <span class="text-[10px] font-semibold text-[#9A5B00] tabular-nums">${escapeHtml(scoreText)}</span>
                  </div>
                  <div class="text-[10px] font-semibold text-[#D92D3E] leading-snug break-words">${escapeHtml(reasonText)}</div>
                  <div class="text-[10px] text-[#78350F] tabular-nums break-words">
                    强支撑 <strong>${buyLow.toFixed(2)}–${buyHigh.toFixed(2)}</strong>${dual.sectorName ? ` · ${escapeHtml(dual.sectorName)}` : ""}
                  </div>
                  ${noteText ? `<div class="text-[10px] text-[#4E5969] leading-snug break-words">${escapeHtml(noteText)}</div>` : ""}
                </div>`;
            })
            .join("")}
        </div>`
      : "";
    const othersHtml = others.length
      ? `<div class="flex flex-wrap gap-1.5 pt-1">
          ${others
            .map(
              (e) =>
                `<span class="px-2 py-0.5 rounded-full bg-[#F2F3F6] border border-[#C3CED7]/60 text-[10px] text-[#606E80]" title="${escapeHtml(e.reason)}">${escapeHtml(e.name)} ${e.code} (${e.score}分)</span>`
            )
            .join("")}
        </div>`
      : "";
    const badgeParts = [`拉黑 ${blacklisted.length}`];
    if (downgradedList.length) badgeParts.push(`降级 ${downgradedList.length}`);
    badgeParts.push(`淘汰 ${others.length}`);
    box.innerHTML = `
      <button id="${btnId}" type="button" class="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-white/50 transition">
        <div class="inline-flex items-center gap-1.5 min-w-0">
          <span class="text-xs font-bold text-[#D92D3E] whitespace-nowrap shrink-0">淘汰 / 降级 / 拉黑</span>
          <span class="px-1.5 py-0.5 rounded-full bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/45 text-[9px] font-semibold whitespace-nowrap shrink-0">${escapeHtml(badgeParts.join(" · "))}</span>
        </div>
        <span id="${chevId}" class="text-[11px] font-semibold text-[#3765F6] shrink-0 whitespace-nowrap">${wasOpen ? "收起 ▴" : "展开 ▾"}</span>
      </button>
      <div id="${bodyId}" class="${wasOpen ? "" : "hidden"} border-t border-[#C3CED7]/55 px-3 py-2 space-y-1.5 bg-white/75">
        ${reviewNote ? `<div class="text-[10px] text-[#606E80]">${escapeHtml(reviewNote)}</div>` : ""}
        ${blHtml}
        ${downgradedHtml}
        ${othersHtml}
      </div>`;
    document.getElementById(btnId)?.addEventListener("click", () => {
      const body = document.getElementById(bodyId);
      const chev = document.getElementById(chevId);
      if (!body) return;
      const isHidden = body.classList.toggle("hidden");
      if (chev) chev.textContent = isHidden ? "展开 ▾" : "收起 ▴";
    });
  }

  function renderHuimaqiangCard(containerId, config, keyPrefix) {
    const box = document.getElementById(containerId);
    if (!box) return;
    const hmq = config?.huimaqiang_rules;
    if (!hmq) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    const btnId = `${keyPrefix}-toggle-btn`;
    const bodyId = `${keyPrefix}-body`;
    const chevId = `${keyPrefix}-chev`;
    const wasOpen = Boolean(document.getElementById(bodyId) && !document.getElementById(bodyId).classList.contains("hidden"));
    box.innerHTML = `
      <button id="${btnId}" type="button" class="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-white/50 transition">
        <span class="text-xs font-bold text-[#181D25] truncate">${escapeHtml(hmq.title)}</span>
        <span id="${chevId}" class="text-[11px] font-semibold text-[#3765F6] shrink-0 whitespace-nowrap">${wasOpen ? "收起 ▴" : "展开 ▾"}</span>
      </button>
      <div id="${bodyId}" class="${wasOpen ? "" : "hidden"} border-t border-[#C3CED7]/55 px-3 py-2 space-y-1.5 text-[11px] bg-white/70">
        <ol class="list-decimal list-inside space-y-1 text-[#334155] leading-snug">
          ${(hmq.items || []).map((line) => `<li>${escapeHtml(line)}</li>`).join("")}
        </ol>
        ${
          Array.isArray(hmq.extra_redlines) && hmq.extra_redlines.length
            ? `<div class="rounded-lg bg-[#FFF5F6] border border-[#FF6572]/40 px-2.5 py-1.5 space-y-0.5 text-[10px] text-[#9F1239] leading-snug">
                ${hmq.extra_redlines.map((r) => `<div><strong class="text-[#D92D3E]">${escapeHtml(r.label)}：</strong>${escapeHtml(r.text)}</div>`).join("")}
              </div>`
            : ""
        }
        ${hmq.footnote ? `<div class="rounded-lg bg-[#FFFBEB] border border-[#FFC955]/60 px-2.5 py-1.5 text-[10px] text-[#9A5B00] leading-snug">${escapeHtml(hmq.footnote)}</div>` : ""}
      </div>`;
    document.getElementById(btnId)?.addEventListener("click", () => {
      const body = document.getElementById(bodyId);
      const chev = document.getElementById(chevId);
      if (!body) return;
      const isHidden = body.classList.toggle("hidden");
      if (chev) chev.textContent = isHidden ? "展开 ▾" : "收起 ▴";
    });
  }

  // ==================== 模块 C：每日策略（一页全览 · 盘中作战清屏版） ====================
  function compactCondText(raw, fallback) {
    const s = String(raw || "").replace(/[，。；;].*$/, "").trim();
    if (!s) return fallback;
    return s.length > 7 ? s.slice(0, 7) : s;
  }

  function compactDefBreak(st) {
    if (st.key_short) return st.key_short;
    const raw = String(st.key_levels || "");
    const parts = raw.split(/[·|/]+/).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return "--";
    if (parts.length === 1) return parts[0].slice(0, 14);
    const shortPart = (txt) => txt.replace(/持仓成本\s*/g, "本").replace(/主力成本\s*/g, "主").replace(/日线\s*/g, "日").replace(/中线控盘\s*/g, "控").replace(/\s+/g, "");
    return `${shortPart(parts[0])}/${shortPart(parts[1])}`.slice(0, 16);
  }

  function compactStanceChip(st, sellable) {
    const opp = String(st.t_opportunity || "");
    const stance = String(st.stance || "");
    if (/^[🟢🟡🔴]/.test(stance)) return { label: stance, cls: toneBadgeClass(st.stance_tone || "neutral") };
    if (opp.includes("正T") && sellable > 0) return { label: "🟢可正T", cls: "bg-[#EEF9F2] text-[#176B39] border-[#176B39]/25" };
    if (opp.includes("反T") && sellable > 0) return { label: "🟡可反T", cls: "bg-[#FFFBEB] text-[#9A5B00] border-[#FFC955]/60" };
    if (stance.includes("禁追")) return { label: "🔴禁追高", cls: "bg-[#FFF5F6] text-[#D92D3E] border-[#FF6572]/35" };
    if (stance.includes("锁仓")) return { label: "🟢锁仓", cls: "bg-[#EEF9F2] text-[#176B39] border-[#176B39]/25" };
    if (stance.includes("只守")) return { label: "🟡只守不补", cls: "bg-[#FFFBEB] text-[#9A5B00] border-[#FFC955]/60" };
    const firstWord = stance.split(/[\/\s]+/)[0] || "观察";
    return { label: firstWord.slice(0, 5), cls: toneBadgeClass(st.stance_tone || "neutral") };
  }

  function compactWatchShortTag(w, meta) {
    if (w.short_tag) return w.short_tag;
    const rt = String(w.role_tag || "");
    if (rt.includes("第一顺位")) return "消费首选";
    if (rt.includes("回马枪")) return "回马枪";
    if (rt.includes("备选")) return "消费备选";
    return meta?.short_role || rt.slice(0, 4) || "观察";
  }

  function sortWatchlistItems(rawItems, matrixMap, stocks, quotesMap = liveQuotes, config = null, radarMap = null) {
    return (rawItems || [])
      .map((w, origIdx) => {
        const meta = (stocks || {})[w.code] || {};
        const lq = quotesMap?.[w.code];
        const mr = matrixMap?.[w.code] || {};
        const price = Number(lq?.price || mr.price || 0);
        const buyLow = Number(w.buy_low || 0);
        const buyHigh = Number(w.buy_high || 0);
        const devPct = buyHigh > 0 && price > 0 ? Math.round(((price - buyHigh) / buyHigh) * 10000) / 100 : null;
        const belowZone = buyLow > 0 && price > 0 && price < buyLow;
        const inZone = devPct !== null && devPct <= 0 && !belowZone;
        const shortTag = compactWatchShortTag(w, meta);
        const isPreferred = `${shortTag} ${w.role_tag || ""}`.includes("首选");
        const dual = config ? computeWatchlistDualScore(w, config, radarMap || getRadarScoreMap(config)) : null;
        return { w, origIdx, inZone, isPreferred, devPct, dual };
      })
      .sort((a, b) => {
        if (a.dual && b.dual && a.dual.admitted !== b.dual.admitted) {
          return a.dual.admitted ? -1 : 1;
        }
        // 1) 第一权重：已落入伏击买点区间（⚡进伏击区）置顶
        if (a.inZone !== b.inZone) return a.inZone ? -1 : 1;
        // 2) 双维综合战力分降序
        if (a.dual && b.dual && a.dual.compositeScore !== b.dual.compositeScore) {
          return b.dual.compositeScore - a.dual.compositeScore;
        }
        // 3) 包含「首选」标签优先
        if (a.isPreferred !== b.isPreferred) return a.isPreferred ? -1 : 1;
        // 4) 距伏击买点上沿偏离%从小到大升序（离买点越近越靠前；无实时价保持原序）
        if (a.devPct !== null && b.devPct !== null && a.devPct !== b.devPct) {
          return a.devPct - b.devPct;
        }
        return a.origIdx - b.origIdx;
      })
      .map((entry) => entry.w);
  }

  function renderTabCWatchlist(snap, ledger, daily, config) {
    const stocks = config.stocks || {};
    const baseTdx = ledger.tdx_indicators || daily?.tdx_indicators || {};
    const tdxOverrides = lsGet(LS_TDX_OVERRIDES_KEY, {});
    const budgetHint = document.getElementById("c-watch-budget-hint");
    if (budgetHint) {
      budgetHint.textContent =
        snap.over_limit_rmb > 0
          ? `先降总仓位至${snap.max_ratio_pct}%内再开（超红线 ${fmtNum(snap.over_limit_rmb, 2)} 元）`
          : `${snap.max_ratio_pct}%红线内 · 剩余可用 ${fmtNum(snap.safe_buy_budget)} 元`;
    }

    const watchBox = document.getElementById("c-watchlist-list");
    if (!watchBox) return;

    const rawWatch = ledger.watchlist || daily?.watchlist || [];
    const heldCodes = new Set(
      Object.values(ledger.holdings || {})
        .filter((h) => Number(h.total_shares || 0) > 0)
        .map((h) => h.code)
    );
    const rawUnheld = rawWatch.filter((w) => !heldCodes.has(w.code));
    const matrixMap = {};
    (daily?.monitoring_matrix || []).forEach((r) => {
      matrixMap[r.code] = r;
    });
    const radarMap = getRadarScoreMap(config);
    const watchItems = sortWatchlistItems(rawUnheld, matrixMap, stocks, liveQuotes, config, radarMap);

    const renderTabCCard = (w) => {
      const meta = stocks[w.code] || {};
      const lq = liveQuotes[w.code];
      const mr = matrixMap[w.code] || {};
      const price = Number(lq?.price || mr.price || 0);
      const chgPct = Number(lq?.chg_pct ?? mr.chg_pct ?? 0);
      const chgCls = aShareColor(chgPct);
      const buyLow = Number(w.buy_low || 0);
      const buyHigh = Number(w.buy_high || 0);
      const devPct = buyHigh > 0 && price > 0 ? Math.round(((price - buyHigh) / buyHigh) * 10000) / 100 : null;
      const belowZone = buyLow > 0 && price > 0 && price < buyLow;
      const inZone = devPct !== null && devPct <= 0 && !belowZone;
      const planShares = Number(w.plan_shares || 0);
      const estPx = price > 0 && price <= buyHigh ? price : buyHigh;
      const estAmt = w.est_amt ? Number(w.est_amt) : Math.round(planShares * estPx);
      const isGreenBudget = Boolean(w.budget_green) || estAmt <= snap.safe_buy_budget + 0.01;
      const shortTag = compactWatchShortTag(w, meta);
      const triggerShort = w.trigger_short || w.strategy_note || "缩量企稳低吸";
      const dual = computeWatchlistDualScore(w, config, radarMap);
      const isFormal = dual.admitted && !dual.circuitBreaker;
      const cbText = w.circuit_breaker_label || "⚠️ 板块未成体系 · 禁追高仅看低吸";

      const devPill =
        devPct === null
          ? '<span class="px-1.5 py-0.5 rounded-full bg-[#F2F3F6] text-[#86909C] text-[10px]">--</span>'
          : belowZone
          ? '<span class="px-1.5 py-0.5 rounded-full bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/70 text-[10px] font-bold">⚠️跌穿待企稳</span>'
          : inZone
          ? '<span class="px-1.5 py-0.5 rounded-full bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25 text-[10px] font-bold">⚡进伏击区</span>'
          : `<span class="px-1.5 py-0.5 rounded-full bg-[#F2F3F6] text-[#606E80] text-[10px] font-semibold tabular-nums">高${devPct.toFixed(1)}%</span>`;

      const innerBoxCls = inZone ? "c-inner-box-triggered" : "c-inner-box";
      const cardCls = !isFormal
        ? "c-card-normal opacity-90 border-[#FF6572]/50"
        : inZone
        ? "c-card-triggered"
        : "c-card-normal";
      const qnBadgeCW = qinniuBadgeHtml({ ...(baseTdx[w.code] || {}), ...(tdxOverrides[w.code] || {}) }, price);
      return `
        <div class="${cardCls} px-2.5 py-2 space-y-1.5">
          <div class="flex items-center justify-between gap-1.5 leading-tight">
            <div class="flex flex-wrap items-center gap-1 min-w-0">
              <strong class="text-[13px] text-[#0F172A] whitespace-nowrap">${escapeHtml(w.name)}</strong>
              <span class="px-1.5 py-0.5 rounded-full bg-[#F0F4FF] text-[#2849C8] border border-[#C2D0FF] text-[10px] font-semibold whitespace-nowrap">${escapeHtml(shortTag)}</span>
              ${w.no_chase_badge ? `<span class="px-1.5 py-0.5 rounded-full bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/45 text-[9px] font-bold whitespace-nowrap">${escapeHtml(w.no_chase_badge)}</span>` : ""}
              ${
                isFormal
                  ? '<span class="px-1.5 py-0.5 rounded-full bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25 text-[9px] font-bold whitespace-nowrap">准入</span>'
                  : `<span class="px-1.5 py-0.5 rounded-full bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/35 text-[9px] font-bold whitespace-nowrap">降级${dual.admitted ? "·熔断" : "&lt;70"}</span>`
              }
            </div>
            <div class="flex items-center gap-1.5 shrink-0 tabular-nums whitespace-nowrap">
              <span class="text-[12px] font-bold ${chgCls}">${price > 0 ? fmtNum(price, 2) : "--"}</span>
              <span class="text-[11px] font-semibold ${chgCls}">${price > 0 ? fmtSignedPct(chgPct) : "--"}</span>
              ${devPill}
            </div>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-white border border-[#E5E7EB] px-2 py-1 text-[10px] tabular-nums">
            <span class="text-[#606E80] truncate">${escapeHtml(dual.sectorName)}</span>
            <div class="flex flex-wrap items-center gap-1.5">
              <span>飞龙 <strong>${dual.stockScore}</strong></span>
              <span class="text-[#C3CED7]">|</span>
              <span class="${dual.defenseExempt ? "text-[#2849C8] font-semibold" : dual.sectorPending ? "text-[#86909C]" : dual.circuitBreaker ? "text-[#D92D3E] font-bold" : "text-[#1F2329]"}">
                热点 ${dual.defenseExempt ? "防御豁免" : dual.sectorPending ? "待校验" : `${dual.sectorScore}`}
              </span>
              <span class="text-[#C3CED7]">|</span>
              <span class="font-bold ${isFormal ? "text-[#176B39]" : "text-[#D92D3E]"}">综合 ${dual.compositeScore.toFixed(1)}${dual.sectorPending ? "(待校)" : ""}</span>
            </div>
          </div>
          ${dual.defenseExempt ? `<div class="inline-flex items-center px-1.5 py-0.5 rounded-full bg-[#F0F4FF] text-[#2849C8] border border-[#C2D0FF] text-[10px] font-semibold">${escapeHtml(dual.defenseBadge)}</div>` : ""}
          ${dual.circuitBreaker ? `<div class="rounded-lg bg-[#FFF5F6] border border-[#FF6572]/45 px-2 py-1 text-[10px] font-bold text-[#D92D3E]">${escapeHtml(cbText)}</div>` : ""}
          ${qnBadgeCW ? `<div>${qnBadgeCW}</div>` : ""}
          <div class="grid grid-cols-3 gap-1.5 text-[11px] leading-tight">
            <div class="${innerBoxCls} px-2 py-1.5 min-w-0">
              <div class="text-[10px] text-[#86909C] whitespace-nowrap">伏击买点</div>
              <div class="font-bold text-[#1F2329] tabular-nums mt-0.5">${buyLow.toFixed(2)}-${buyHigh.toFixed(2)}</div>
              ${w.buy_note ? `<div class="text-[10px] text-[#4E5969] leading-snug mt-0.5">${escapeHtml(w.buy_note)}</div>` : ""}
            </div>
            <div class="${innerBoxCls} px-2 py-1.5 min-w-0">
              <div class="text-[10px] text-[#86909C] whitespace-nowrap">建议仓位</div>
              <div class="font-bold tabular-nums mt-0.5 ${isGreenBudget ? "text-[#176B39]" : "text-[#D92D3E]"}">${w.plan_label ? escapeHtml(w.plan_label) : `${planShares}股 / 约${estAmt}元`}</div>
              ${w.budget_note ? `<div class="text-[10px] text-[#4E5969] leading-snug mt-0.5">${escapeHtml(w.budget_note)}</div>` : ""}
            </div>
            <div class="${innerBoxCls} px-2 py-1.5 min-w-0">
              <div class="text-[10px] text-[#86909C] whitespace-nowrap">触发信号</div>
              <div class="text-[10px] font-medium text-[#4E5969] leading-snug mt-0.5">${escapeHtml(triggerShort)}</div>
            </div>
          </div>
          ${w.intraday_note ? `<div class="rounded-lg bg-[#FFFBEB] border border-[#FFC955]/60 px-2 py-1 text-[10px] text-[#9A5B00] leading-snug">${escapeHtml(w.intraday_note)}</div>` : ""}
          ${w.code === "600901" && config?.defense_clues?.consumer_rebalance ? `<div class="rounded-lg bg-[#F0F4FF] border border-[#C2D0FF] px-2 py-1 text-[10px] text-[#2849C8] leading-snug">${escapeHtml(config.defense_clues.consumer_rebalance)}</div>` : ""}
        </div>`;
    };

    const scoredWatch = watchItems.map((w) => ({ w, dual: computeWatchlistDualScore(w, config, radarMap) }));
    const formalW = scoredWatch.filter((e) => e.dual.admitted && !e.dual.circuitBreaker).map((e) => e.w);
    const demotedEntries = scoredWatch.filter((e) => !e.dual.admitted || e.dual.circuitBreaker);

    if (!watchItems.length) {
      watchBox.innerHTML = '<div class="terminal-card p-3 text-xs text-[#86909C]">当前观察名单均已建仓或暂空</div>';
    } else if (formalW.length) {
      const blocks = [
        `<div class="text-[10px] font-bold text-[#176B39] px-0.5"><span class="px-2 py-0.5 rounded-full bg-[#EEF9F2] border border-[#176B39]/25">正式重点池（≥70分 · ${formalW.length}只）</span></div>`,
        ...formalW.map(renderTabCCard),
      ];
      watchBox.innerHTML = blocks.join("");
    } else {
      watchBox.innerHTML = `<div class="terminal-card p-3 text-xs text-[#86909C]">当前暂无正式准入标的（${demotedEntries.length} 只降级观察股已收归下方归档抽屉）</div>`;
    }

    renderBlacklistArchive("c-blacklist-archive", config, demotedEntries, "c-bl");
  }

  function renderTabC(snap, ledger, daily, config) {
    const stocks = config.stocks || {};
    const holdingStrategies = ledger.holding_strategies || daily?.holding_strategies || {};
    const firstStrategy = Object.values(holdingStrategies)[0];
    const stratDate = ledger._packet_date || ledger.daily_strategy_date || daily?.daily_strategy_date || firstStrategy?.strategy_date || daily?.trading_date || getChinaDateStr();

    // 1. 顶部极简策略总纲条
    const dateEl = document.getElementById("c-strategy-date");
    const posMetaEl = document.getElementById("c-position-meta");
    const summaryEl = document.getElementById("c-discipline-summary");
    if (dateEl) dateEl.textContent = `${stratDate.slice(5)} 策略`;
    if (posMetaEl) {
      posMetaEl.textContent =
        snap.over_limit_rmb > 0
          ? `总仓${fmtNum(snap.position_ratio_pct, 2)}% · 超${fmtNum(snap.over_limit_rmb, 0)}元`
          : `总仓${fmtNum(snap.position_ratio_pct, 2)}% · 余${fmtNum(snap.safe_buy_budget, 0)}元`;
      posMetaEl.className = `text-[11px] tabular-nums truncate whitespace-nowrap ${
        snap.is_over_limit
          ? "text-[#D92D3E] font-bold"
          : snap.is_over_warn
          ? "text-[#9A5B00] font-semibold"
          : "text-[#606E80] font-medium"
      }`;
    }
    if (summaryEl) {
      summaryEl.textContent =
        ledger.daily_discipline_summary ||
        daily?.daily_discipline_summary ||
        `严守 ${snap.max_ratio_pct}% 总仓位红线 · 单票过夜≤35%`;
    }

    // 1.5 融合版竞价做 T 速查卡片（09:25 竞价自动展开，可随时手动折叠）
    const ot = config.opening_t_rules || null;
    const otTitleEl = document.getElementById("opening-t-title");
    const otSubEl = document.getElementById("opening-t-subtitle");
    const otListEl = document.getElementById("opening-t-list");
    const otBodyEl = document.getElementById("opening-t-body");
    const otChevEl = document.getElementById("opening-t-chevron");
    if (ot && otListEl) {
      if (otTitleEl && ot.title) otTitleEl.textContent = ot.title;
      if (otSubEl && ot.subtitle) otSubEl.textContent = ot.subtitle;
      otListEl.innerHTML = (ot.rules || [])
        .map((r) => {
          const tagCls = trafficLightClass(r.tone || "neutral");
          return `
            <div class="rounded-lg bg-white border border-[#C3CED7]/55 px-2.5 py-1.5 space-y-0.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[11px] font-bold text-[#181D25]">${escapeHtml(r.pattern)}</span>
                <span class="px-1.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${tagCls}">${escapeHtml(r.tag)}</span>
              </div>
              <div class="text-[11px] text-[#4E5969] leading-snug">${escapeHtml(r.action)}</div>
            </div>`;
        })
        .join("");
      if (!openingTToggledByUser && otBodyEl && getChinaMarketSession(config?.holidays || []).isAuction) {
        otBodyEl.classList.remove("hidden");
        if (otChevEl) otChevEl.textContent = "收起 ▴";
      }
    }

    // 2. 上半区：持仓 · 买卖与做T点（两行紧凑展示，去重保留精简快照 + 买卖/防守3列小格）
    const sessionC = getChinaMarketSession(config?.holidays || []);
    const baseTdx = ledger.tdx_indicators || daily?.tdx_indicators || {};
    const tdxOverrides = lsGet(LS_TDX_OVERRIDES_KEY, {});
    const holdingsBox = document.getElementById("c-holdings-list");
    if (holdingsBox) {
      holdingsBox.innerHTML = snap.holdings.length
        ? snap.holdings
            .map((h) => {
              const meta = stocks[h.code] || {};
              const qnBadgeC = qinniuBadgeHtml({ ...(baseTdx[h.code] || {}), ...(tdxOverrides[h.code] || {}) }, h.price);
              const st = holdingStrategies[h.code] || {
                stance: "持股观察",
                stance_tone: "neutral",
                buy_t_low: meta.support_low || 0,
                buy_t_high: meta.support_high || 0,
                buy_t_cond: "缩量企稳",
                sell_t_low: meta.resist_low || 0,
                sell_t_high: meta.resist_high || 0,
                sell_t_cond: "遇阻高抛",
                t_opportunity: "无做T机会",
                key_levels: "--",
              };
              const bLow = Number(st.buy_t_low || 0);
              const bHigh = Number(st.buy_t_high || 0);
              const sLow = Number(st.sell_t_low || 0);
              const sHigh = Number(st.sell_t_high || 0);
              const buyHit = bLow > 0 && bHigh > 0 && h.price >= bLow && h.price <= bHigh;
              const sellLocked = h.sellable_shares <= 0;
              const isPostCloseLocked = sellLocked && Number(h.bought_today_shares || 0) > 0 && !sessionC.isTrading && !sessionC.isAuction;
              const sellHit = !sellLocked && sLow > 0 && sHigh > 0 && h.price >= sLow && h.price <= sHigh;
              const chgCls = aShareColor(h.chg_pct);
              const chip = compactStanceChip(st, h.sellable_shares);

              const buyMain = bLow > 0 && bHigh > 0 ? `${bLow.toFixed(2)}-${bHigh.toFixed(2)}` : (st.buy_label || "禁补");
              const buySub = st.buy_short || st.buy_t_cond || "";
              const isBuyBlocked = /禁加仓|禁补|严禁补仓|不加仓|不再低吸|暂不追高|暂不加仓|不买/.test(buyMain);
              const buyPriceCls = isBuyBlocked ? "text-[#D97706]" : "text-[#047857]";
              const sellMain = sLow > 0 && sHigh > 0 ? `${sLow.toFixed(2)}-${sHigh.toFixed(2)}` : (st.sell_label || "锁仓持有");
              const sellSub = st.sell_short || st.sell_t_cond || "";
              const keyMain = st.key_primary || compactDefBreak(st);
              const keySub = st.key_secondary || "";

              return `
                <div class="c-card-normal px-2.5 py-2 space-y-1.5">
                  <div class="space-y-0.5">
                    <div class="flex items-center justify-between gap-2">
                      <strong class="text-[14px] font-bold text-[#0F172A] whitespace-nowrap">${escapeHtml(h.name)}</strong>
                      <div class="flex items-center gap-1.5 shrink-0 tabular-nums whitespace-nowrap">
                        <span class="text-[13px] font-bold ${chgCls}">${fmtNum(h.price, 2)}</span>
                        <span class="text-[11px] font-semibold ${chgCls}">${fmtSignedPct(h.chg_pct)}</span>
                        <span class="px-2 py-0.5 rounded-full border text-[10px] font-semibold leading-none ${chip.cls}">${escapeHtml(chip.label)}</span>
                      </div>
                    </div>
                    <div class="text-xs text-[#64748B] leading-[1.4] tabular-nums">
                      ${h.total_shares}/${h.sellable_shares}股 · 成本${fmtNum(h.avg_cost, 3)} · 占${fmtNum(h.weight_pct, 2)}%
                    </div>
                    ${qnBadgeC ? `<div class="pt-0.5">${qnBadgeC}</div>` : ""}
                    ${st.alert_banner ? `<div class="mt-1 rounded-lg border px-2 py-1.5 text-[10px] font-bold leading-snug ${st.alert_tone === "positive" ? "bg-[#EEF9F2] border-[#176B39]/40 text-[#176B39]" : "bg-[#FFF5F6] border-[#D92D3E]/60 text-[#D92D3E]"}">${escapeHtml(st.alert_banner)}</div>` : ""}
                    ${st.intraday_snapshot ? `<div class="mt-1 rounded-lg bg-white border border-[#E5E7EB] px-2 py-1 text-[10px] text-[#334155] leading-snug tabular-nums">${escapeHtml(st.intraday_snapshot)}</div>` : ""}
                  </div>
                  <div class="grid grid-cols-3 gap-1.5 text-[11px] leading-tight">
                    <div class="px-2 py-1.5 min-w-0 ${buyHit ? "c-inner-box-buy-hit" : "c-box-buy"}">
                      <div class="text-[10px] ${buyHit ? "text-[#047857] font-bold" : "text-[#059669]"} whitespace-nowrap">${buyHit ? "⚡买 / 正T" : "买 / 正T"}</div>
                      <div class="font-bold ${buyPriceCls} tabular-nums mt-0.5">${escapeHtml(buyMain)}</div>
                      ${buySub ? `<div class="text-[10px] text-[#475569] leading-snug mt-0.5">${escapeHtml(buySub)}</div>` : ""}
                    </div>
                    <div class="px-2 py-1.5 min-w-0 ${sellLocked ? "c-inner-box-locked" : sellHit ? "c-inner-box-sell-hit" : "c-box-sell"}">
                      <div class="text-[10px] ${sellLocked ? "text-[#94A3B8]" : sellHit ? "text-[#D92D3E] font-bold" : "text-[#EF4444]"} whitespace-nowrap">${sellHit ? "⚡卖 / 反T" : "卖 / 反T"}</div>
                      ${
                        sellLocked
                          ? `<div class="font-bold text-[#9CA3AF] tabular-nums mt-0.5">T+1锁仓${sLow > 0 && sHigh > 0 ? ` · ${escapeHtml(sellMain)}` : ""}</div><div class="text-[10px] text-[#606E80] leading-snug mt-0.5">${sellSub ? escapeHtml(sellSub) : isPostCloseLocked ? "T+1 已锁定 · 次交易日开盘解锁可卖" : "当日新买不可卖"}</div>`
                          : `<div class="font-bold text-[#D92D3E] tabular-nums mt-0.5">${escapeHtml(sellMain)}</div>${sellSub ? `<div class="text-[10px] text-[#475569] leading-snug mt-0.5">${escapeHtml(sellSub)}</div>` : ""}`
                      }
                    </div>
                    <div class="c-box-defense px-2 py-1.5 min-w-0">
                      <div class="text-[10px] text-[#3765F6] whitespace-nowrap">防守 / 突破</div>
                      <div class="font-bold text-[#2849C8] tabular-nums mt-0.5">${escapeHtml(keyMain)}</div>
                      ${keySub ? `<div class="text-[10px] text-[#475569] leading-snug mt-0.5">${escapeHtml(keySub)}</div>` : ""}
                    </div>
                  </div>
                </div>`;
            })
            .join("")
        : '<div class="terminal-card p-3 text-xs text-[#86909C]">当前空仓，等待伏击买点信号。</div>';
    }

    // 3. 下半区：重点观察 · 伏击买点（双维共振计分 + 板块快调）
    renderHuimaqiangCard("c-huimaqiang-card", config, "c-hmq");
    renderOvernightAmbushCard("c-ambush-card", config, "c-ambush", true);
    renderRadarQuickBar("c-radar-quickbar", config);
    renderTabCWatchlist(snap, ledger, daily, config);
    renderBoxTrackingPool("c-box-tracking-pool", config);

    // 4. 底部折叠区：通达信四指标明细（含擒牛线，默认收起）
    const stockKeys = Object.keys(stocks).filter((c) => !stocks[c]?.hide_in_core_pool && !stocks[c]?.hide_in_tdx_collapse);
    const collapseTitle = document.getElementById("tdx-collapse-title");
    const collapseBody = document.getElementById("tdx-collapse-body");
    if (collapseTitle) {
      const isOpen = collapseBody && !collapseBody.classList.contains("hidden");
      collapseTitle.textContent = `${isOpen ? "收起" : "展开"}通达信四指标明细 (含擒牛线 · ${stockKeys.length}只)`;
    }

    const baseAssess = daily?.strategy?.tdx_assessments || {};
    const priceMap = {};
    (daily?.monitoring_matrix || []).forEach((r) => {
      priceMap[r.code] = r.price;
    });
    Object.keys(liveQuotes).forEach((code) => {
      if (liveQuotes[code]?.price > 0) priceMap[code] = liveQuotes[code].price;
    });
    const todayDate = ledger._packet_date || daily?.trading_date || getChinaDateStr();

    document.getElementById("tdx-cards").innerHTML = stockKeys
      .map((code) => {
        const meta = stocks[code];
        const t = { ...(baseTdx[code] || {}), ...(tdxOverrides[code] || {}) };
        const isHeld = (ledger.holdings?.[code]?.total_shares || 0) > 0;
        const px = Number(priceMap[code] || ledger.holdings?.[code]?.last_price || 0);
        const a = tdxOverrides[code] || liveQuotes[code]
          ? recalcTdxClient(code, px, meta, t, todayDate, isHeld)
          : baseAssess[code] || recalcTdxClient(code, px, meta, t, todayDate, isHeld);

        const fl = a.feilong || {};
        const kp = a.kongpan || {};
        const zy = a.zhuoyao || {};
        const trendArrow = kp.trend === "rising" ? "↑上升" : kp.trend === "shrinking" ? "↓萎缩" : "→走平";
        const bias = zy.cost_bias_pct;
        const triggers = a.red_triggers || [];

        return `
          <div class="${triggers.length ? "focus-card" : "terminal-card"} p-3.5 text-xs space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-1.5">
              <div>
                <strong class="text-sm text-[#1F2329]">${escapeHtml(meta.name)}</strong>
                <span class="text-[#86909C] ml-1">${escapeHtml(code)}</span>
                <span class="text-[10px] text-[#86909C] ml-1">${tdxOverrides[code] ? "本地已微调" : escapeHtml(t.updated_at || "--")}</span>
                ${String(t.feilong_note || "").includes("主升启动") ? '<span class="ml-1 px-1.5 py-0.5 rounded bg-[#F0F4FF] text-[#2849C8] text-[10px] font-semibold">主升启动</span>' : ""}
              </div>
              <span class="badge-pill ${trafficLightClass(a.light)}">${escapeHtml(a.light_badge)} (${a.resonance_score}分)</span>
            </div>

            <div class="grid grid-cols-3 gap-2 text-center">
              <div class="rounded-xl bg-[#F2F3F6] p-2 border border-[#C3CED7]/55 space-y-0.5">
                <div class="text-[10px] text-[#86909C]">飞龙在天S (波/段)</div>
                <div class="font-bold tabular-nums ${fl.veto_new_buy ? "text-[#D92D3E]" : "text-[#2849C8]"}">
                  ${t.feilong_bo ?? "--"} / ${t.feilong_duan ?? "--"}
                  ${t.feilong_s_signal ? '<span class="ml-1 px-1 rounded bg-[#FFF5F6] text-[#D92D3E] text-[10px]">S</span>' : ""}
                </div>
                <div class="text-[10px] text-[#86909C] truncate">${escapeHtml(fl.zone || "--")}</div>
              </div>
              <div class="rounded-xl bg-[#F2F3F6] p-2 border border-[#C3CED7]/55 space-y-0.5">
                <div class="text-[10px] text-[#86909C]">主力控盘 (程/度)</div>
                <div class="font-bold tabular-nums ${kp.is_loose ? "text-[#D92D3E]" : "text-[#3765F6]"}">
                  ${t.kongpan_level ?? "--"} / ${t.kongpan_degree ?? "--"}
                </div>
                <div class="text-[10px] text-[#86909C] truncate">${escapeHtml(kp.status || "--")} · ${trendArrow}</div>
              </div>
              <div class="rounded-xl bg-[#F2F3F6] p-2 border border-[#C3CED7]/55 space-y-0.5">
                <div class="text-[10px] text-[#86909C]">捉妖(游资/成本)</div>
                <div class="font-bold tabular-nums text-[#1F2329]">
                  ${t.zhuoyao_hot ?? "--"} / ${t.main_cost ?? "--"}
                </div>
                <div class="text-[10px] ${zy.cost_veto ? "text-[#D92D3E] font-semibold" : "text-[#86909C]"} truncate">
                  ${bias !== null && bias !== undefined ? `乖离 ${fmtSignedPct(bias)} · ${escapeHtml(zy.cushion_label)}` : escapeHtml(zy.cushion_label || "--")}
                </div>
              </div>
            </div>

            ${qinniuBadgeHtml(t, px) ? `<div class="flex items-center justify-between gap-2 rounded-lg bg-[#F2F3F6] border border-[#C3CED7]/55 px-2.5 py-1.5 text-[10px]"><span class="text-[#606E80] font-medium">擒牛线主趋势</span>${qinniuBadgeHtml(t, px)}</div>` : ""}
            ${triggers.length ? `<div class="rounded-lg bg-[#FFF5F6] border border-[#FF6572]/35 px-2.5 py-1.5 text-[11px] text-[#D92D3E]">红灯：${escapeHtml(triggers.join("；"))}</div>` : `<div class="text-[11px] text-[#4E5969] truncate">${escapeHtml(zy.cap_status || "")} · ${escapeHtml(kp.label || "")}</div>`}
            ${t.ma_snapshot ? `<div class="text-[10px] text-[#86909C] truncate">${escapeHtml(t.ma_snapshot)}</div>` : ""}

            <div class="flex items-center justify-between pt-1 border-t border-[#C3CED7]/45">
              <button data-edit-tdx="${escapeHtml(code)}" class="text-[11px] font-semibold text-[#3765F6] hover:text-[#2849C8]">快速录入/微调数值 ▾</button>
              ${tdxOverrides[code] ? `<button data-reset-tdx="${escapeHtml(code)}" class="text-[11px] text-[#86909C] hover:text-[#D92D3E]">重置为云端值</button>` : ""}
            </div>

            <form id="tdx-edit-form-${escapeHtml(code)}" class="hidden pt-2 border-t border-[#C3CED7]/55 grid grid-cols-3 gap-1.5 text-[11px]" data-tdx-form="${escapeHtml(code)}">
              <input name="feilong_bo" type="number" step="0.01" placeholder="飞龙波" value="${t.feilong_bo ?? ""}" class="input-dark" />
              <input name="feilong_duan" type="number" step="0.01" placeholder="飞龙段" value="${t.feilong_duan ?? ""}" class="input-dark" />
              <label class="flex items-center gap-1 px-1 text-[#4E5969]"><input name="feilong_s_signal" type="checkbox" ${t.feilong_s_signal ? "checked" : ""} /> 红色S</label>
              <input name="kongpan_level" type="number" step="0.01" placeholder="控盘程度" value="${t.kongpan_level ?? ""}" class="input-dark" />
              <input name="kongpan_degree" type="number" step="0.01" placeholder="控盘度" value="${t.kongpan_degree ?? ""}" class="input-dark" />
              <select name="kongpan_trend" class="input-dark">
                <option value="rising" ${t.kongpan_trend === "rising" ? "selected" : ""}>上升</option>
                <option value="flat" ${(t.kongpan_trend || "flat") === "flat" ? "selected" : ""}>走平</option>
                <option value="shrinking" ${t.kongpan_trend === "shrinking" ? "selected" : ""}>萎缩</option>
              </select>
              <input name="zhuoyao_hot" type="number" step="0.01" placeholder="游资" value="${t.zhuoyao_hot ?? ""}" class="input-dark" />
              <input name="zhuoyao_retail" type="number" step="0.01" placeholder="散户" value="${t.zhuoyao_retail ?? ""}" class="input-dark" />
              <input name="main_cost" type="number" step="0.01" placeholder="阶段成本" value="${t.main_cost ?? ""}" class="input-dark" />
              <button type="submit" class="col-span-3 py-1.5 rounded-full bg-[#111827] hover:bg-[#1E293B] text-white font-semibold">重算三色信号并本地保存</button>
            </form>
          </div>`;
      })
      .join("");

    document.querySelectorAll("[data-edit-tdx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const c = btn.getAttribute("data-edit-tdx");
        document.getElementById(`tdx-edit-form-${c}`)?.classList.toggle("hidden");
      });
    });

    document.querySelectorAll("[data-reset-tdx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const c = btn.getAttribute("data-reset-tdx");
        const ov = lsGet(LS_TDX_OVERRIDES_KEY, {});
        delete ov[c];
        lsSet(LS_TDX_OVERRIDES_KEY, ov);
        if (cachedState) renderAll(cachedState);
      });
    });

    document.querySelectorAll("[data-tdx-form]").forEach((form) => {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const c = form.getAttribute("data-tdx-form");
        const fd = new FormData(form);
        const ov = lsGet(LS_TDX_OVERRIDES_KEY, {});
        const numOrNull = (k) => (fd.get(k) !== "" && fd.get(k) !== null ? Number(fd.get(k)) : null);
        ov[c] = {
          updated_at: new Date().toISOString().slice(0, 10),
          feilong_bo: numOrNull("feilong_bo"),
          feilong_duan: numOrNull("feilong_duan"),
          feilong_s_signal: Boolean(fd.get("feilong_s_signal")),
          kongpan_level: numOrNull("kongpan_level"),
          kongpan_degree: numOrNull("kongpan_degree"),
          kongpan_trend: String(fd.get("kongpan_trend") || "flat"),
          zhuoyao_hot: numOrNull("zhuoyao_hot"),
          zhuoyao_retail: numOrNull("zhuoyao_retail"),
          main_cost: numOrNull("main_cost"),
        };
        lsSet(LS_TDX_OVERRIDES_KEY, ov);
        if (cachedState) renderAll(cachedState);
      });
    });
  }

  // ==================== 模块 D：净值追踪与实盘 vs 严纪对比 ====================
  function renderAccumulationPlaybookCard(containerId, config, keyPrefix) {
    const box = document.getElementById(containerId);
    if (!box) return;
    const rule = config?.accumulation_playbook_rules;
    if (!rule) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    const btnId = `${keyPrefix}-toggle-btn`;
    const bodyId = `${keyPrefix}-body`;
    const chevId = `${keyPrefix}-chev`;
    const existingBody = document.getElementById(bodyId);
    const isOpen = existingBody ? !existingBody.classList.contains("hidden") : true;
    const methodsHtml = (rule.methods || [])
      .map((m) => {
        const pillCls = toneBadgeClass(m.tone || "neutral");
        return `
          <div class="rounded-xl bg-white border border-[#C3CED7]/60 px-3 py-2 space-y-1 text-[11px]">
            <div class="flex flex-wrap items-center justify-between gap-1.5">
              <strong class="text-[#181D25] text-[12px]">${escapeHtml(m.name)}</strong>
              <span class="px-2 py-0.5 rounded-full text-[9.5px] font-bold whitespace-nowrap ${pillCls}">${escapeHtml(m.cycle || "")}</span>
            </div>
            <div class="text-[#334155] leading-snug">${escapeHtml(m.pattern || "")}</div>
            ${m.entry_trigger ? `<div class="text-[10.5px] text-[#176B39] font-medium leading-snug"><strong>介入点：</strong>${escapeHtml(m.entry_trigger)}</div>` : ""}
            ${m.example ? `<div class="text-[10px] text-[#606E80] leading-snug"><strong>范本/要点：</strong>${escapeHtml(m.example)}</div>` : ""}
          </div>`;
      })
      .join("");
    const ironHtml = (rule.invalidation_rules || [])
      .map((r) => `<li><strong>${escapeHtml(r.label)}：</strong>${escapeHtml(r.text)}</li>`)
      .join("");

    box.innerHTML = `
      <button id="${btnId}" type="button" class="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-white/50 transition">
        <div class="inline-flex items-center gap-1.5 min-w-0">
          <span class="text-xs sm:text-sm font-bold text-[#181D25] truncate">${escapeHtml(rule.title || "📚 主力建仓三手法与回马枪规则卡")}</span>
          ${rule.badge ? `<span class="px-1.5 py-0.5 rounded-full bg-[#F0F4FF] text-[#2849C8] border border-[#C2D0FF] text-[9px] font-semibold shrink-0 whitespace-nowrap">${escapeHtml(rule.badge)}</span>` : ""}
        </div>
        <span id="${chevId}" class="text-[11px] font-semibold text-[#3765F6] shrink-0 whitespace-nowrap">${isOpen ? "收起 ▴" : "展开 ▾"}</span>
      </button>
      <div id="${bodyId}" class="${isOpen ? "" : "hidden"} border-t border-[#C3CED7]/55 p-3 space-y-2">
        ${rule.subtitle ? `<div class="text-[10.5px] text-[#606E80] leading-snug">${escapeHtml(rule.subtitle)}</div>` : ""}
        <div class="grid grid-cols-1 md:grid-cols-3 gap-2">${methodsHtml}</div>
        ${ironHtml ? `<div class="rounded-xl bg-[#FFF5F6] border border-[#FF6572]/45 px-3 py-2 space-y-1 text-[10.5px] text-[#9F1239]"><div class="font-bold text-[#D92D3E]">🚫 失效铁律 &amp; 1 月排雷红线</div><ul class="list-disc list-inside space-y-0.5 leading-snug">${ironHtml}</ul></div>` : ""}
      </div>`;

    document.getElementById(btnId)?.addEventListener("click", () => {
      const body = document.getElementById(bodyId);
      const chev = document.getElementById(chevId);
      if (!body) return;
      const isHidden = body.classList.toggle("hidden");
      if (chev) chev.textContent = isHidden ? "展开 ▾" : "收起 ▴";
    });
  }

  function renderTabD(navHistory, ledger, config) {
    const m = navHistory.summary_metrics || {};

    const cumRetEl = document.getElementById("kpi-cum-ret");
    cumRetEl.textContent = fmtSignedPct(m.cum_return_pct ?? 0);
    cumRetEl.className = `text-[20px] sm:text-[22px] font-bold leading-tight mt-0.5 tabular-nums ${aShareColor(m.cum_return_pct ?? 0)}`;
    document.getElementById("kpi-cum-pnl").textContent = `净盈亏 ${fmtSignedRmb(m.cum_pnl_rmb ?? 0)}`;

    const strictRet = m.strict_cum_return_pct ?? m.cum_return_pct ?? 0;
    const strictPnl = m.strict_cum_pnl_rmb ?? m.cum_pnl_rmb ?? 0;
    const strictEl = document.getElementById("kpi-strict-ret");
    strictEl.textContent = fmtSignedPct(strictRet);
    strictEl.className = `text-[20px] sm:text-[22px] font-bold leading-tight mt-0.5 tabular-nums ${aShareColor(strictRet)}`;
    document.getElementById("kpi-strict-pnl").textContent = `净盈亏 ${fmtSignedRmb(strictPnl)}`;

    const gapRmb = m.discipline_gap_rmb ?? 0;
    const gapPct = m.discipline_gap_pct ?? 0;
    const gapEl = document.getElementById("kpi-gap");
    gapEl.textContent = fmtSignedRmb(gapRmb);
    gapEl.className = `text-[20px] sm:text-[22px] font-bold leading-tight mt-0.5 tabular-nums ${aShareColor(gapRmb)}`;
    document.getElementById("kpi-discipline").textContent = `${fmtSignedPct(gapPct)} · 执行率 ${fmtNum(m.discipline_score_pct ?? 100, 1)}%`;

    const alphaEl = document.getElementById("kpi-alpha");
    alphaEl.textContent = fmtSignedPct(m.alpha_pct ?? 0);
    alphaEl.className = `text-[20px] sm:text-[22px] font-bold leading-tight mt-0.5 tabular-nums ${aShareColor(m.alpha_pct ?? 0)}`;
    const winPart =
      m.win_rate_pct !== null && m.win_rate_pct !== undefined
        ? ` · 胜率 ${fmtNum(m.win_rate_pct, 0)}%`
        : "";
    document.getElementById("kpi-breakdown").textContent = `回撤 ${fmtNum(m.max_drawdown_pct ?? 0)}% · 正T ${fmtSignedRmb(m.t_profit_total ?? 0)}${winPart}`;

    renderNavChart(navHistory.records || []);

    const navRecordsRev = [...(navHistory.records || [])].reverse();
    const navTbody = document.getElementById("nav-records-tbody");
    navTbody.innerHTML = navRecordsRev
      .map((r) => {
        const sAssets = r.strict_total_assets ?? r.total_assets;
        const sRet = r.strict_cum_return_pct ?? r.cum_return_pct;
        const gRmb = r.discipline_gap_rmb ?? 0;
        return `
        <tr class="hover:bg-[#F2F3F6]">
          <td class="py-2 px-2 font-semibold text-[#1F2329]">${escapeHtml(r.date)}${r.is_anchor ? '<span class="ml-1 text-[10px] text-[#9A5B00]">(T=0)</span>' : ""}</td>
          <td class="py-2 px-2 text-right tabular-nums text-[#1F2329]">${fmtNum(r.total_assets)}</td>
          <td class="py-2 px-2 text-right">${aSharePill(r.cum_return_pct, fmtSignedPct(r.cum_return_pct))}</td>
          <td class="py-2 px-2 text-right tabular-nums text-[#2849C8] font-medium">${fmtNum(sAssets)}</td>
          <td class="py-2 px-2 text-right tabular-nums font-medium ${aShareColor(sRet)}">${fmtSignedPct(sRet)}</td>
          <td class="py-2 px-2 text-right tabular-nums ${aShareColor(gRmb)}">${fmtSignedRmb(gRmb)}</td>
          <td class="py-2 px-2 text-right tabular-nums ${aShareColor(r.sh_cum_return_pct)}">${fmtSignedPct(r.sh_cum_return_pct)}</td>
          <td class="py-2 px-2 text-right tabular-nums ${aShareColor(r.alpha_pct)}">${fmtSignedPct(r.alpha_pct)}</td>
          <td class="py-2 px-2 text-[#4E5969]">${escapeHtml(r.summary)}</td>
        </tr>`;
      })
      .join("");

    const navCardsEl = document.getElementById("nav-records-cards");
    if (navCardsEl) {
      navCardsEl.innerHTML = navRecordsRev.length
        ? navRecordsRev
            .map((r) => {
              const sAssets = r.strict_total_assets ?? r.total_assets;
              const gRmb = Math.abs(Number(r.discipline_gap_rmb ?? 0)) < 0.005 ? 0 : Number(r.discipline_gap_rmb ?? 0);
              const gText = gRmb === 0 ? "0" : `${gRmb > 0 ? "+" : ""}${fmtNum(gRmb, 0)}`;
              return `
                <div class="d-mobile-card space-y-1.5 cursor-pointer">
                  <div class="flex items-center justify-between gap-2">
                    <div class="inline-flex items-center gap-1.5 min-w-0">
                      <span class="font-bold text-xs text-[#181D25] tabular-nums">${escapeHtml(r.date)}</span>
                      ${r.is_anchor ? '<span class="px-1.5 py-0.5 rounded-full bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/60 text-[9px] font-semibold">T=0</span>' : ""}
                    </div>
                    ${aSharePill(r.cum_return_pct, fmtSignedPct(r.cum_return_pct))}
                  </div>
                  <div class="grid grid-cols-4 gap-1 text-[10px] tabular-nums pt-0.5">
                    <div>
                      <div class="text-[#606E80]">实盘</div>
                      <div class="font-bold text-[#181D25] text-[11px]">${fmtNum(r.total_assets, 0)}</div>
                    </div>
                    <div>
                      <div class="text-[#606E80]">严纪</div>
                      <div class="font-bold text-[#2849C8] text-[11px]">${fmtNum(sAssets, 0)}</div>
                    </div>
                    <div>
                      <div class="text-[#606E80]">偏差</div>
                      <div class="font-bold text-[11px] ${aShareColor(gRmb)}">${gText}</div>
                    </div>
                    <div>
                      <div class="text-[#606E80]">Alpha</div>
                      <div class="font-bold text-[11px] ${aShareColor(r.alpha_pct)}">${fmtSignedPct(r.alpha_pct)}</div>
                    </div>
                  </div>
                  ${r.summary ? `<div class="d-card-summary text-[11px] text-[#606E80] leading-snug line-clamp-1 pt-1 border-t border-[#C3CED7]/35">${escapeHtml(r.summary)}</div>` : ""}
                </div>`;
            })
            .join("")
        : '<div class="text-[11px] text-[#606E80] text-center py-3">暂无净值记录</div>';

      navCardsEl.querySelectorAll(".d-mobile-card").forEach((card) => {
        card.addEventListener("click", () => {
          const sum = card.querySelector(".d-card-summary");
          if (sum) sum.classList.toggle("line-clamp-1");
        });
      });
    }

    renderTabDIntradayLogs("d-intraday-logs-box", ledger);

    const trades = ledger.trades || [];
    const tradesRev = [...trades].reverse();
    document.getElementById("trades-tbody").innerHTML = tradesRev.length
      ? tradesRev
          .map((t) => {
            const qtyInfo = t.shares ? `${fmtNum(t.price, 2)} × ${t.shares}` : "--";
            const badge = t.strict_discipline
              ? '<span class="badge-pill bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25">✅ 严格执行</span>'
              : '<span class="badge-pill bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/60">⚠️ 偏离纪律</span>';
            return `
              <tr class="hover:bg-[#F2F3F6]">
                <td class="py-2 px-2 text-[#1F2329] font-medium">${escapeHtml(t.date)}</td>
                <td class="py-2 px-2 text-[#4E5969]">${escapeHtml(t.type_label)}</td>
                <td class="py-2 px-2 text-[#1F2329]">${escapeHtml(t.name)} <span class="text-[#86909C]">${escapeHtml(t.code)}</span></td>
                <td class="py-2 px-2 text-right tabular-nums text-[#4E5969]">${qtyInfo}</td>
                <td class="py-2 px-2 text-right tabular-nums text-[#86909C]">${fmtNum(t.fee)}</td>
                <td class="py-2 px-2 text-right tabular-nums font-semibold ${aShareColor(t.net_cash_flow)}">
                  <div>${t.net_cash_flow >= 0 ? "+" : ""}${fmtNum(t.net_cash_flow)}</div>
                  ${Number(t.realized_pnl || 0) !== 0 ? `<div class="text-[10px] font-bold">净盈 ${fmtSignedRmb(t.realized_pnl)}</div>` : ""}
                </td>
                <td class="py-2 px-2 text-[#4E5969]">${escapeHtml(t.note || "-")}</td>
                <td class="py-2 px-2 text-right">${badge}</td>
              </tr>`;
          })
          .join("")
      : '<tr><td colspan="8" class="py-4 text-center text-[#86909C]">自 2026-12-14 起尚未录入新交易（可通过文本包或 log_trade.py 记账）</td></tr>';

    const tradesCardsEl = document.getElementById("trades-cards");
    if (tradesCardsEl) {
      tradesCardsEl.innerHTML = tradesRev.length
        ? tradesRev
            .map((t) => {
              const qtyInfo = t.shares ? `${fmtNum(t.price, 2)}×${t.shares}` : "--";
              const badge = t.strict_discipline
                ? '<span class="badge-pill bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25 text-[10px]">严格执行</span>'
                : '<span class="badge-pill bg-[#FFFBEB] text-[#9A5B00] border border-[#FFC955]/60 text-[10px]">偏离纪律</span>';
              const netVal = Math.abs(Number(t.net_cash_flow || 0)) < 0.005 ? 0 : Number(t.net_cash_flow || 0);
              const netStr = `${netVal > 0 ? "+" : ""}${fmtNum(netVal)}`;
              const hasNote = t.note && t.note !== "-";
              return `
                <div class="d-mobile-card space-y-1 cursor-pointer">
                  <div class="flex items-center justify-between gap-1.5">
                    <div class="inline-flex items-center gap-1.5 min-w-0 truncate">
                      <span class="font-bold text-xs text-[#181D25] whitespace-nowrap">${escapeHtml(t.name)}</span>
                      <span class="text-[10px] text-[#606E80] tabular-nums">${escapeHtml(t.code)}</span>
                      <span class="px-1.5 py-0.5 rounded-full bg-[#F2F3F6] text-[#606E80] text-[9px] font-medium whitespace-nowrap">${escapeHtml(t.type_label)}</span>
                    </div>
                    <span class="shrink-0">${badge}</span>
                  </div>
                  <div class="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                    <span class="text-[#606E80] truncate">${escapeHtml(t.date)} · ${qtyInfo}</span>
                    <span class="font-bold shrink-0 ${aShareColor(netVal)}">
                      ${netStr}${Number(t.realized_pnl || 0) !== 0 ? ` <span class="text-[10px]">(净盈${fmtSignedRmb(t.realized_pnl)})</span>` : ""}
                    </span>
                  </div>
                  ${hasNote ? `<div class="d-card-summary text-[11px] text-[#606E80] leading-snug line-clamp-1 pt-1 border-t border-[#C3CED7]/35">${escapeHtml(t.note)}</div>` : ""}
                </div>`;
            })
            .join("")
        : '<div class="text-[11px] text-[#606E80] text-center py-3">自 2026-12-14 起尚未录入新交易</div>';

      tradesCardsEl.querySelectorAll(".d-mobile-card").forEach((card) => {
        card.addEventListener("click", () => {
          const sum = card.querySelector(".d-card-summary");
          if (sum) sum.classList.toggle("line-clamp-1");
        });
      });
    }

    const latestRev = ledger.latest_review || {};
    const revTitleEl = document.getElementById("latest-review-title");
    const revListEl = document.getElementById("latest-review-list");
    if (revTitleEl && revListEl) {
      revTitleEl.textContent = latestRev.title || "最新交易日实战复盘";
      revListEl.innerHTML = (latestRev.highlights || []).map((h) => `<li>${escapeHtml(h)}</li>`).join("");
    }
    const ref = ledger.reference_sample || {};
    document.getElementById("sample-title").textContent = `历史存档：${ref.title || "12-11 实战样本复盘"}`;
    document.getElementById("sample-list").innerHTML = (ref.highlights || []).map((h) => `<li>${escapeHtml(h)}</li>`).join("");

    renderAccumulationPlaybookCard("d-accumulation-rules-card", config, "d-accum");
  }

  function renderNavChart(records) {
    if (!window.echarts) return;
    const dom = document.getElementById("nav-chart");
    if (!navChart) {
      navChart = echarts.init(dom);
      if (typeof ResizeObserver !== "undefined") {
        if (navChartResizeObserver) navChartResizeObserver.disconnect();
        navChartResizeObserver = new ResizeObserver(() => {
          if (navChart && dom.clientWidth > 0) navChart.resize();
        });
        navChartResizeObserver.observe(dom);
      }
    }
    const showSh = document.getElementById("toggle-sh-index").checked;
    const showMed = document.getElementById("toggle-med-index").checked;

    const dates = records.map((r) => r.date);
    const actualSeries = records.map((r) => Number(r.cum_return_pct ?? 0));
    const strictSeries = records.map((r) => Number(r.strict_cum_return_pct ?? r.cum_return_pct ?? 0));
    const shSeries = records.map((r) => Number(r.sh_cum_return_pct ?? 0));
    const medSeries = records.map((r) => Number(r.med_cum_return_pct ?? 0));

    const series = [
      {
        name: "我的实盘收益率",
        type: "line",
        data: actualSeries,
        smooth: 0.25,
        symbolSize: 8,
        lineStyle: { width: 3, color: "#3765F6" },
        itemStyle: { color: "#3765F6" },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: "rgba(55, 101, 246, 0.18)" },
            { offset: 1, color: "rgba(55, 101, 246, 0.0)" },
          ]),
        },
      },
      {
        name: "严格执行纪律收益率",
        type: "line",
        data: strictSeries,
        smooth: 0.25,
        symbolSize: 7,
        lineStyle: { width: 2.2, type: "dashed", color: "#7192FF" },
        itemStyle: { color: "#7192FF" },
      },
    ];

    if (showSh) {
      series.push({
        name: "上证指数同期",
        type: "line",
        data: shSeries,
        smooth: 0.2,
        symbolSize: 5,
        lineStyle: { width: 1.8, type: "dotted", color: "#606E80" },
        itemStyle: { color: "#606E80" },
      });
    }
    if (showMed) {
      series.push({
        name: "医疗服务指数",
        type: "line",
        data: medSeries,
        smooth: 0.2,
        symbolSize: 5,
        lineStyle: { width: 1.8, type: "dotted", color: "#176B39" },
        itemStyle: { color: "#176B39" },
      });
    }

    navChart.setOption(
      {
        tooltip: {
          trigger: "axis",
          backgroundColor: "rgba(255, 255, 255, 0.96)",
          borderColor: "#C3CED7",
          textStyle: { color: "#181D25", fontSize: 12 },
          formatter: function (params) {
            if (!params || !params.length) return "";
            const rec = records[params[0].dataIndex];
            if (!rec) return "";
            const sRet = rec.strict_cum_return_pct ?? rec.cum_return_pct;
            const sAss = rec.strict_total_assets ?? rec.total_assets;
            const gRmb = rec.discipline_gap_rmb ?? 0;
            return [
              `<div style="font-weight:700;margin-bottom:4px;color:#181D25;">${escapeHtml(rec.date)}</div>`,
              `我的实盘：<b>${fmtNum(rec.total_assets)} 元</b> (${fmtSignedPct(rec.cum_return_pct)})<br/>`,
              `严格纪律：<b>${fmtNum(sAss)} 元</b> (${fmtSignedPct(sRet)})<br/>`,
              `纪律偏差：<b>${fmtSignedRmb(gRmb)}</b> | Alpha：<b>${fmtSignedPct(rec.alpha_pct)}</b><br/>`,
              `<span style="color:#606E80;">摘要：${escapeHtml(rec.summary || "")}</span>`,
            ].join("");
          },
        },
        legend: { top: 2, textStyle: { color: "#606E80", fontSize: 11 } },
        grid: { left: 42, right: 16, top: 34, bottom: 26 },
        xAxis: { type: "category", data: dates, axisLine: { lineStyle: { color: "#C3CED7" } }, axisLabel: { color: "#606E80", fontSize: 10 } },
        yAxis: { type: "value", axisLabel: { color: "#606E80", fontSize: 10, formatter: "{value}%" }, splitLine: { lineStyle: { color: "rgba(195, 206, 215, 0.35)" } } },
        series,
      },
      true
    );
  }

  // ==================== 截图压缩与本地相册工作台 ====================
  function compressImageFile(file, maxWidth = 960, quality = 0.72) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          const scale = Math.min(1, maxWidth / img.width);
          const w = Math.round(img.width * scale);
          const h = Math.round(img.height * scale);
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function handleImageFiles(files, storageKey, tagResolver, galleryId) {
    const list = lsGet(storageKey, []);
    for (const file of Array.from(files)) {
      if (!file.type.startsWith("image/")) continue;
      const dataUrl = await compressImageFile(file);
      list.unshift({
        id: Date.now() + Math.random().toString(36).slice(2, 6),
        time: new Date().toLocaleString("zh-CN", { hour12: false }),
        tag: tagResolver ? tagResolver() : "交易/挂单",
        name: file.name || "截图.jpg",
        dataUrl,
      });
    }
    if (lsSet(storageKey, list.slice(0, 16))) {
      renderGallery(galleryId, storageKey);
    }
  }

  function renderGallery(galleryId, storageKey) {
    const el = document.getElementById(galleryId);
    if (!el) return;
    const list = lsGet(storageKey, []);
    if (!list.length) {
      el.innerHTML = '<div class="col-span-full text-[11px] text-[#86909C] py-2">暂无本地截图</div>';
      return;
    }
    el.innerHTML = list
      .map(
        (item, idx) => `
        <div class="group relative rounded-xl overflow-hidden border border-[#C3CED7]/55 bg-[#F2F3F6]">
          <img src="${item.dataUrl}" alt="${escapeHtml(item.tag)}" class="w-full h-24 object-cover cursor-pointer" data-preview-idx="${idx}" data-preview-key="${escapeHtml(storageKey)}" />
          <div class="px-2 py-1 flex items-center justify-between text-[10px] text-[#4E5969]">
            <span class="truncate text-[#9A5B00] font-medium">${escapeHtml(item.tag)}</span>
            <button data-del-shot="${idx}" data-del-key="${escapeHtml(storageKey)}" class="text-[#86909C] hover:text-[#D92D3E] ml-1">删</button>
          </div>
        </div>`
      )
      .join("");

    el.querySelectorAll("[data-preview-idx]").forEach((img) => {
      img.addEventListener("click", () => {
        const items = lsGet(img.getAttribute("data-preview-key"), []);
        const it = items[Number(img.getAttribute("data-preview-idx"))];
        if (!it) return;
        document.getElementById("lightbox-img").src = it.dataUrl;
        document.getElementById("lightbox-caption").textContent = `${it.tag} · ${it.time}`;
        document.getElementById("lightbox-modal").classList.remove("hidden");
      });
    });

    el.querySelectorAll("[data-del-shot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-del-key");
        const items = lsGet(key, []);
        items.splice(Number(btn.getAttribute("data-del-shot")), 1);
        lsSet(key, items);
        renderGallery(galleryId, key);
      });
    });
  }

  function wireUploadZone(dropzoneId, inputId, storageKey, galleryId, tagResolver) {
    const dz = document.getElementById(dropzoneId);
    const inp = document.getElementById(inputId);
    if (!dz || !inp) return;
    inp.addEventListener("change", () => {
      if (inp.files?.length) handleImageFiles(inp.files, storageKey, tagResolver, galleryId);
      inp.value = "";
    });
    dz.addEventListener("dragover", (e) => {
      e.preventDefault();
      dz.classList.add("drag-over");
    });
    dz.addEventListener("dragleave", () => dz.classList.remove("drag-over"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("drag-over");
      if (e.dataTransfer?.files?.length) handleImageFiles(e.dataTransfer.files, storageKey, tagResolver, galleryId);
    });
  }

  function bindUIEvents() {
    // Top 4-tab navigation
    document.querySelectorAll("[data-main-tab]").forEach((btn) => {
      btn.addEventListener("click", () => switchMainTab(btn.getAttribute("data-main-tab")));
    });

    document.getElementById("refresh-btn").addEventListener("click", async () => {
      const btn = document.getElementById("refresh-btn");
      btn.disabled = true;
      btn.textContent = "刷新中...";
      try {
        try {
          const state = await loadAllData();
          cachedState = state;
          renderAll(state);
        } catch (err) {
          console.warn("Static data reload skipped:", err);
        }
        await refreshLiveOnly(true);
      } finally {
        btn.textContent = "刷新";
        btn.disabled = false;
      }
    });

    const wakeAndRefreshIfStale = () => {
      if (document.visibilityState === "hidden") return;
      if (!cachedState?.config) return;
      const toggle = document.getElementById("live-auto-toggle");
      if (toggle && !toggle.checked) return;
      if (Date.now() - lastLiveSuccessMs > 10000) {
        refreshLiveOnly();
      }
    };
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") wakeAndRefreshIfStale();
    });
    window.addEventListener("focus", wakeAndRefreshIfStale);

    document.getElementById("live-auto-toggle").addEventListener("change", (e) => {
      if (e.target.checked) refreshLiveOnly(true);
    });

    document.getElementById("lightbox-close").addEventListener("click", () => {
      document.getElementById("lightbox-modal").classList.add("hidden");
    });

    document.getElementById("toggle-news-btn").addEventListener("click", () => {
      const isHidden = document.getElementById("news-collapse").classList.toggle("hidden");
      const chev = document.getElementById("news-chevron");
      if (chev) chev.textContent = isHidden ? "展开全文 ▾" : "收起 ▴";
    });

    // Module C: opening T quick-ref card & collapsible TDX details
    document.getElementById("toggle-discipline-btn")?.addEventListener("click", () => {
      const body = document.getElementById("discipline-collapse-body");
      const chev = document.getElementById("discipline-chevron");
      if (!body) return;
      const isHidden = body.classList.toggle("hidden");
      if (chev) chev.textContent = isHidden ? "展开 ▾" : "收起 ▴";
    });

    document.getElementById("toggle-opening-t-btn")?.addEventListener("click", () => {
      openingTToggledByUser = true;
      const body = document.getElementById("opening-t-body");
      const chev = document.getElementById("opening-t-chevron");
      const isHidden = body.classList.toggle("hidden");
      if (chev) chev.textContent = isHidden ? "展开 ▾" : "收起 ▴";
    });

    document.getElementById("toggle-radar-model-btn")?.addEventListener("click", () => {
      const panel = document.getElementById("radar-model-panel");
      const btn = document.getElementById("toggle-radar-model-btn");
      if (!panel || !btn) return;
      const isHidden = panel.classList.toggle("hidden");
      btn.textContent = isHidden ? "100分模型 ▾" : "收起模型 ▴";
    });

    document.getElementById("reset-radar-scores-btn")?.addEventListener("click", () => {
      try { localStorage.removeItem(LS_RADAR_SCORES_KEY); } catch (_) {}
      if (cachedState) {
        const config = getEffectiveConfig(cachedState.config, cachedState.ledger);
        const ledger = getEffectiveLedger(cachedState.ledger);
        const snap = computeSnapshotClient(ledger, cachedState.daily, config);
        updateRadarBadgesAndStatus(config, null);
        renderTabCWatchlist(snap, ledger, cachedState.daily, config);
      }
    });

    document.getElementById("toggle-tdx-collapse-btn")?.addEventListener("click", () => {
      const body = document.getElementById("tdx-collapse-body");
      const chev = document.getElementById("tdx-collapse-chevron");
      const title = document.getElementById("tdx-collapse-title");
      const isHidden = body.classList.toggle("hidden");
      if (chev) chev.textContent = isHidden ? "▾" : "▴";
      if (title && cachedState) {
        const stks = cachedState.config?.stocks || {};
        const cnt = Object.keys(stks).filter((c) => !stks[c]?.hide_in_core_pool && !stks[c]?.hide_in_tdx_collapse).length;
        title.textContent = `${isHidden ? "展开" : "收起"}通达信四指标明细 (含擒牛线 · ${cnt}只)`;
      }
    });

    const packetModal = document.getElementById("packet-import-modal");
    const packetMsg = document.getElementById("packet-import-msg");
    document.getElementById("open-packet-modal-btn")?.addEventListener("click", () => {
      packetMsg?.classList.add("hidden");
      packetModal?.classList.remove("hidden");
    });
    document.getElementById("packet-import-close")?.addEventListener("click", () => {
      packetModal?.classList.add("hidden");
    });
    document.getElementById("packet-import-reset")?.addEventListener("click", () => {
      localStorage.removeItem(LS_PACKET_OVERRIDE_KEY);
      if (packetMsg) {
        packetMsg.textContent = "已清除本地导入，恢复云端基线数据";
        packetMsg.className = "text-[11px] rounded-lg px-2.5 py-1.5 bg-[#F2F3F6] text-[#4E5969] border border-[#C3CED7]/55";
      }
      if (cachedState) renderAll(cachedState);
    });
    document.getElementById("packet-import-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!cachedState) return;
      const txt = document.getElementById("packet-import-textarea")?.value || "";
      try {
        const res = parseAndSavePacketClient(txt, cachedState.ledger);
        if (packetMsg) {
          packetMsg.textContent = `已生效 (${res.packetDate})：持仓策略 ${res.cntStrategies} 条 · 观察股 ${res.cntWatch} 只 · 指标 ${res.cntTdx} 条 · 事件 ${res.cntEvents} 条`;
          packetMsg.className = "text-[11px] rounded-lg px-2.5 py-1.5 bg-[#EEF9F2] text-[#176B39] border border-[#176B39]/25";
        }
        renderAll(cachedState);
        setTimeout(() => packetModal?.classList.add("hidden"), 650);
      } catch (err) {
        if (packetMsg) {
          packetMsg.textContent = err.message;
          packetMsg.className = "text-[11px] rounded-lg px-2.5 py-1.5 bg-[#FFF5F6] text-[#D92D3E] border border-[#FF6572]/35";
        }
      }
    });

    ["toggle-sh-index", "toggle-med-index"].forEach((id) => {
      document.getElementById(id).addEventListener("change", () => {
        if (cachedState) renderNavChart(cachedState.navHistory.records || []);
      });
    });

    document.querySelectorAll(".ledger-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".ledger-tab").forEach((b) => b.classList.remove("active-tab"));
        btn.classList.add("active-tab");
        const tab = btn.getAttribute("data-tab");
        ["nav", "trades", "sample"].forEach((id) => {
          document.getElementById(`tab-${id}`).classList.toggle("hidden", id !== tab);
        });
      });
    });

    window.addEventListener("resize", () => {
      if (navChart) navChart.resize();
    });
  }

  function enforceCacheVersion() {
    try {
      const currentVer = localStorage.getItem(LS_CACHE_VERSION_KEY);
      if (currentVer !== APP_CACHE_VERSION) {
        const allKeys = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith("yiyao2_")) allKeys.push(k);
        }
        allKeys.forEach((k) => {
          try { localStorage.removeItem(k); } catch (_) {}
        });
        localStorage.setItem(LS_CACHE_VERSION_KEY, APP_CACHE_VERSION);
      }
    } catch (_) {}

    // Fallback explicit cleanup for legacy v1-v6 override keys
    [
      "yiyao2_packet_override_v1",
      "yiyao2_tdx_overrides_v1",
      "yiyao2_local_sim_ledger_v1",
      "yiyao2_pending_orders_v1",
      "yiyao2_packet_override_v2",
      "yiyao2_tdx_overrides_v2",
      "yiyao2_local_sim_ledger_v2",
      "yiyao2_packet_override_v3",
      "yiyao2_tdx_overrides_v3",
      "yiyao2_local_sim_ledger_v3",
      "yiyao2_packet_override_v4",
      "yiyao2_tdx_overrides_v4",
      "yiyao2_local_sim_ledger_v4",
      "yiyao2_fundflow_cache_v4",
      "yiyao2_packet_override_v5",
      "yiyao2_tdx_overrides_v5",
      "yiyao2_local_sim_ledger_v5",
      "yiyao2_fundflow_cache_v5",
      "yiyao2_packet_override_v6",
      "yiyao2_tdx_overrides_v6",
      "yiyao2_local_sim_ledger_v6",
      "yiyao2_fundflow_cache_v6",
      "yiyao2_packet_override_v7",
      "yiyao2_tdx_overrides_v7",
      "yiyao2_local_sim_ledger_v7",
      "yiyao2_fundflow_cache_v7",
      "yiyao2_packet_override_v8",
      "yiyao2_tdx_overrides_v8",
      "yiyao2_local_sim_ledger_v8",
      "yiyao2_fundflow_cache_v8",
      "yiyao2_packet_override_v9",
      "yiyao2_tdx_overrides_v9",
      "yiyao2_local_sim_ledger_v9",
      "yiyao2_fundflow_cache_v9",
      "yiyao2_packet_override_v10",
      "yiyao2_tdx_overrides_v10",
      "yiyao2_local_sim_ledger_v10",
      "yiyao2_fundflow_cache_v10",
      "yiyao2_packet_override_v11",
      "yiyao2_tdx_overrides_v11",
      "yiyao2_local_sim_ledger_v11",
      "yiyao2_fundflow_cache_v11",
      "yiyao2_packet_override_v12",
      "yiyao2_tdx_overrides_v12",
      "yiyao2_local_sim_ledger_v12",
      "yiyao2_fundflow_cache_v12",
      "yiyao2_packet_override_v13",
      "yiyao2_tdx_overrides_v13",
      "yiyao2_local_sim_ledger_v13",
      "yiyao2_fundflow_cache_v13",
      "yiyao2_packet_override_v14",
      "yiyao2_tdx_overrides_v14",
      "yiyao2_local_sim_ledger_v14",
      "yiyao2_fundflow_cache_v14",
      "yiyao2_packet_override_v15",
      "yiyao2_tdx_overrides_v15",
      "yiyao2_local_sim_ledger_v15",
      "yiyao2_fundflow_cache_v15",
    ].forEach((k) => {
      try { localStorage.removeItem(k); } catch (_) {}
    });
  }

  async function init() {
    enforceCacheVersion();
    restoreLiveQuoteCache();
    bindUIEvents();
    const state = await loadAllData();
    document.getElementById("app-shell")?.classList.remove("hidden");
    renderAll(state);
    const hashTab = (window.location.hash || "").replace("#", "");
    switchMainTab(["tab-a", "tab-b", "tab-c", "tab-d"].includes(hashTab) ? hashTab : "tab-a", false);
    refreshLiveOnly();
    startLivePolling();
  }

  init().catch((err) => {
    console.error(err);
    alert("看板加载失败：" + err.message);
  });
})();
