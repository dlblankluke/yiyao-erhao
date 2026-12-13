/* 「医药二号」前端看板逻辑：PIN 锁校验 + 6 大模块渲染 + ECharts 图表 */
(function () {
  "use strict";

  const SESSION_KEY = "yiyao2_unlocked_hash";
  let navChart = null;
  let dumbbellChart = null;
  let cachedState = null;

  // Pure JS SHA-256 fallback so PIN lock still works over plain HTTP LAN IP
  function sha256Fallback(ascii) {
    function rightRotate(value, amount) {
      return (value >>> amount) | (value << (32 - amount));
    }
    const maxWord = Math.pow(2, 32);
    const words = [];
    const asciiBitLength = ascii.length * 8;
    let hash = (sha256Fallback.h = sha256Fallback.h || []);
    let k = (sha256Fallback.k = sha256Fallback.k || []);
    let primeCounter = k.length;
    const isComposite = {};
    for (let candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (Math.pow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    const h = hash.slice(0, 8);
    ascii += "\x80";
    while ((ascii.length % 64) - 56) ascii += "\x00";
    for (let i = 0; i < ascii.length; i++) {
      const j = ascii.charCodeAt(i);
      words[i >> 2] |= j << (((3 - i) % 4) * 8);
    }
    words[words.length] = (asciiBitLength / maxWord) | 0;
    words[words.length] = asciiBitLength;
    for (let j = 0; j < words.length; ) {
      const w = words.slice(j, (j += 16));
      const oldHash = h.slice(0);
      for (let i = 0; i < 64; i++) {
        const w15 = w[i - 15], w2 = w[i - 2];
        const a = h[0], e = h[4];
        const temp1 =
          h[7] +
          (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
          ((e & h[5]) ^ (~e & h[6])) +
          k[i] +
          (w[i] =
            i < 16
              ? w[i]
              : (w[i - 16] +
                  (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                  w[i - 7] +
                  (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
                0);
        const temp2 =
          (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
          ((a & h[1]) ^ (a & h[2]) ^ (h[1] & h[2]));
        h.unshift((temp1 + temp2) | 0);
        h[4] = (h[4] + temp1) | 0;
        h.pop();
      }
      for (let i = 0; i < 8; i++) h[i] = (h[i] + oldHash[i]) | 0;
    }
    let result = "";
    for (let i = 0; i < 8; i++) {
      for (let j = 3; j >= 0; j--) {
        const b = (h[i] >> (j * 8)) & 255;
        result += (b < 16 ? "0" : "") + b.toString(16);
      }
    }
    return result;
  }

  async function sha256Hex(text) {
    if (window.crypto && window.crypto.subtle) {
      const data = new TextEncoder().encode(text);
      const buf = await window.crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    // Encode UTF-8 bytes as Latin1 string for fallback
    const utf8 = unescape(encodeURIComponent(text));
    return sha256Fallback(utf8);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtNum(v, digits = 2) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return "--";
    return Number(v).toLocaleString("zh-CN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  function fmtSignedPct(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return "--";
    const n = Number(v);
    return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
  }

  function aShareColor(v) {
    const n = Number(v || 0);
    if (n > 0) return "text-red-400";
    if (n < 0) return "text-emerald-400";
    return "text-slate-300";
  }

  function trafficLightClass(light) {
    if (light === "green") return "bg-emerald-500/20 text-emerald-300 border border-emerald-500/45";
    if (light === "red") return "bg-red-500/20 text-red-300 border border-red-500/50";
    return "bg-amber-500/20 text-amber-300 border border-amber-500/45";
  }

  function toneBadgeClass(tone) {
    switch (tone) {
      case "positive":
        return "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30";
      case "danger":
        return "bg-red-500/15 text-red-300 border border-red-500/35";
      case "warning":
        return "bg-amber-500/15 text-amber-300 border border-amber-500/35";
      case "muted":
        return "bg-slate-800 text-slate-400 border border-slate-700";
      default:
        return "bg-sky-500/15 text-sky-300 border border-sky-500/30";
    }
  }

  async function fetchJson(path) {
    const res = await fetch(`${path}?t=${Date.now()}`, { cache: "no-store" });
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
      if (window.__YIYAO2_DATA__) {
        return window.__YIYAO2_DATA__;
      }
      throw err;
    }
  }

  function renderAll(state) {
    cachedState = state;
    const { config, ledger, navHistory, daily } = state;

    // Header
    document.getElementById("trading-date").textContent = daily?.trading_date || ledger.last_trading_date || "--";
    document.getElementById("updated-at").textContent = daily?.updated_at || "尚未运行早盘/收盘脚本";
    const sb = document.getElementById("session-badge");
    sb.textContent = daily?.session_phase || "基准就绪";

    // Module A
    renderModuleA(daily, config);

    // Module B
    renderModuleB(daily, ledger, config);

    // Module E
    renderModuleE(daily);

    // Module C
    renderModuleC(daily);

    // Module D
    renderModuleD(
      daily?.tdx_indicators || ledger.tdx_indicators || {},
      daily?.strategy?.tdx_assessments || {},
      config
    );

    // Module F
    renderModuleF(navHistory, ledger);
  }

  function renderModuleA(daily, config) {
    const sent = daily?.global?.sentiment || { label: "待抓取", tone: "neutral", reason: "请运行 run_morning.py 获取今日外围与竞价数据" };
    const pill = document.getElementById("sentiment-pill");
    pill.textContent = sent.label;
    const sentClass =
      sent.tone === "positive"
        ? "bg-red-500/20 text-red-300 border border-red-500/40"
        : sent.tone === "danger"
        ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
        : "bg-amber-500/20 text-amber-300 border border-amber-500/40";
    pill.className = `px-2.5 py-0.5 rounded-full text-xs font-bold ${sentClass}`;
    document.getElementById("sentiment-reason").textContent = sent.reason || "";

    const items = daily?.global?.items || {};
    const order = ["gb_ixic", "gb_inx", "gb_dji", "hf_CHA50CFD", "fx_susdcnh"];
    const gBox = document.getElementById("global-cards");
    gBox.innerHTML = order
      .map((k) => {
        const it = items[k] || { name: k, price: "--", chg_pct: 0, time: "" };
        const isFx = k === "fx_susdcnh";
        const chgCls = isFx
          ? it.chg_pct < 0
            ? "text-red-400"
            : it.chg_pct > 0
            ? "text-emerald-400"
            : "text-slate-300"
          : aShareColor(it.chg_pct);
        return `
          <div class="rounded-xl bg-slate-900/75 border border-slate-800 px-3 py-2.5">
            <div class="text-[11px] text-slate-400 truncate">${escapeHtml(it.name)}</div>
            <div class="flex items-baseline justify-between mt-1">
              <span class="text-sm font-bold text-white tabular-nums">${isFx ? fmtNum(it.price, 4) : fmtNum(it.price, 2)}</span>
              <span class="text-xs font-semibold tabular-nums ${chgCls}">${fmtSignedPct(it.chg_pct)}</span>
            </div>
          </div>`;
      })
      .join("");

    // Events
    const events = daily?.strategy?.events || config.events || [];
    document.getElementById("events-list").innerHTML = events
      .map(
        (ev) => `
        <div class="flex items-start justify-between gap-2 bg-slate-950/60 rounded-lg px-2.5 py-1.5 border border-slate-800/80">
          <div>
            <div class="font-semibold text-slate-200">${escapeHtml(ev.title)} <span class="text-slate-500">(${escapeHtml(ev.date)})</span></div>
            <div class="text-[11px] text-slate-400">${escapeHtml(ev.detail)}</div>
          </div>
          <span class="badge-pill bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">${escapeHtml(ev.status || "即将到来")}</span>
        </div>`
      )
      .join("");

    // News
    const news = daily?.strategy?.news_highlights || [];
    const newsEl = document.getElementById("news-list");
    newsEl.innerHTML = news.length
      ? news
          .map(
            (n) => `
          <div class="pb-1.5 border-b border-slate-800/70 last:border-0">
            <span class="text-slate-500 mr-1">[${escapeHtml(String(n.time).slice(11, 16) || "--:--")}]</span>
            ${n.is_priority ? '<span class="px-1 py-0.2 rounded bg-sky-500/20 text-sky-300 text-[10px] mr-1">重点</span>' : ""}
            <span class="text-slate-300">${escapeHtml(n.text)}</span>
          </div>`
          )
          .join("")
      : '<div class="text-slate-500">暂无抓取值，请运行 run_morning.py</div>';

    // Announcements
    const anns = daily?.strategy?.announcements || [];
    const annEl = document.getElementById("ann-list");
    annEl.innerHTML = anns.length
      ? anns
          .map(
            (a) => `
          <div class="pb-1.5 border-b border-slate-800/70 last:border-0">
            <span class="text-emerald-400 font-semibold">${escapeHtml(a.name)}</span>
            <span class="text-slate-500 text-[11px] mx-1">${escapeHtml(a.date)}</span>
            <span class="text-slate-300">${escapeHtml(a.title)}</span>
          </div>`
          )
          .join("")
      : '<div class="text-slate-500">暂无最新个股公告</div>';
  }

  function renderModuleB(daily, ledger, config) {
    let snap = daily?.portfolio;
    if (!snap) {
      // Fallback compute from ledger directly
      const holdings = Object.values(ledger.holdings || {});
      let mv = 0;
      let pharma = 0;
      let divi = 0;
      let cons = 0;
      const hList = holdings.map((h) => {
        const val = h.total_shares * (h.last_price || h.avg_cost);
        mv += val;
        if (h.role === "pharma_core") pharma += val;
        if (h.role === "dividend_defense") divi += val;
        if (h.role === "consumer_offense") cons += val;
        return {
          ...h,
          price: h.last_price || h.avg_cost,
          market_value: val,
          unrealized_pnl: (h.last_price - h.avg_cost) * h.total_shares,
          unrealized_pct: ((h.last_price - h.avg_cost) / h.avg_cost) * 100,
        };
      });
      const total = ledger.cash + mv;
      const ratio = total > 0 ? (mv / total) * 100 : 0;
      const maxMv = total * 0.5;
      snap = {
        total_assets: total,
        cash: ledger.cash,
        market_value: mv,
        position_ratio_pct: ratio,
        max_mv_allowed: maxMv,
        safe_buy_budget: Math.max(0, Math.min(maxMv - mv, ledger.cash)),
        is_over_warn: ratio >= 48,
        is_over_limit: ratio > 50,
        buckets: {
          pharma_mv: pharma,
          dividend_mv: divi,
          consumer_mv: cons,
          cash: ledger.cash,
        },
        holdings: hList,
      };
    }

    document.getElementById("b-total-assets").textContent = `${fmtNum(snap.total_assets)} 元`;
    document.getElementById("b-cash").textContent = `${fmtNum(snap.cash)} 元`;
    document.getElementById("b-mv").textContent = `${fmtNum(snap.market_value)} 元`;
    document.getElementById("b-safe-budget").textContent = `${fmtNum(snap.safe_buy_budget)} 元`;
    document.getElementById("b-pos-pct").textContent = `${fmtNum(snap.position_ratio_pct)}%`;
    document.getElementById("b-max-mv").textContent = fmtNum(snap.max_mv_allowed);

    const bar = document.getElementById("b-pos-bar");
    const widthPct = Math.min(100, Math.max(0, snap.position_ratio_pct));
    bar.style.width = `${widthPct}%`;
    const statusEl = document.getElementById("redline-status");
    if (snap.is_over_limit) {
      bar.className = "h-full rounded-full transition-all duration-500 bg-red-500";
      statusEl.textContent = "突破 50% 红线 · 禁买";
      statusEl.className = "badge-pill bg-red-500/20 text-red-300 border border-red-500/40";
    } else if (snap.is_over_warn) {
      bar.className = "h-full rounded-full transition-all duration-500 bg-amber-400";
      statusEl.textContent = "接近 48% 警戒";
      statusEl.className = "badge-pill bg-amber-500/20 text-amber-300 border border-amber-500/40";
    } else {
      bar.className = "h-full rounded-full transition-all duration-500 bg-sky-400";
      statusEl.textContent = "安全水位 · 进退自如";
      statusEl.className = "badge-pill bg-emerald-500/15 text-emerald-300 border border-emerald-500/35";
    }

    const hStrip = document.getElementById("b-holdings-strip");
    hStrip.innerHTML = (snap.holdings || []).length
      ? snap.holdings
          .map(
            (h) => `
          <div class="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 rounded-lg px-3 py-2 border border-slate-800/80">
            <div>
              <strong class="text-white">${escapeHtml(h.name)}</strong>
              <span class="text-slate-500 ml-1">${escapeHtml(h.code)}</span>
              <span class="ml-2 text-slate-300">${h.total_shares} 股</span>
              <span class="ml-1 text-[11px] text-sky-300">(可卖老仓 ${h.sellable_shares} 股)</span>
            </div>
            <div class="flex items-center gap-3 tabular-nums">
              <span class="text-slate-400">成本 ${fmtNum(h.avg_cost, 3)} / 现价 ${fmtNum(h.price, 2)}</span>
              <span class="font-semibold ${aShareColor(h.unrealized_pnl)}">${h.unrealized_pnl >= 0 ? "+" : ""}${fmtNum(h.unrealized_pnl)} 元 (${fmtSignedPct(h.unrealized_pct)})</span>
            </div>
          </div>`
          )
          .join("")
      : '<div class="text-slate-500">当前空仓</div>';

    // ECharts Dumbbell Radar / Doughnut
    if (window.echarts) {
      const dom = document.getElementById("dumbbell-chart");
      if (!dumbbellChart) dumbbellChart = echarts.init(dom);
      const b = snap.buckets;
      dumbbellChart.setOption({
        tooltip: { trigger: "item", formatter: "{b}: {c} 元 ({d}%)" },
        legend: {
          bottom: 0,
          textStyle: { color: "#94a3b8", fontSize: 11 },
        },
        series: [
          {
            name: "哑铃结构",
            type: "pie",
            radius: ["45%", "72%"],
            center: ["50%", "44%"],
            itemStyle: { borderRadius: 6, borderColor: "#090d16", borderWidth: 2 },
            label: { show: true, formatter: "{b}\n{d}%", color: "#cbd5e1", fontSize: 11 },
            data: [
              { value: Number(b.pharma_mv || 0).toFixed(2), name: "医药底仓", itemStyle: { color: "#38bdf8" } },
              { value: Number(b.dividend_mv || 0).toFixed(2), name: "红利防守", itemStyle: { color: "#a78bfa" } },
              { value: Number(b.consumer_mv || 0).toFixed(2), name: "消费进攻", itemStyle: { color: "#fb923c" } },
              { value: Number(b.cash || 0).toFixed(2), name: "现金池", itemStyle: { color: "#334155" } },
            ],
          },
        ],
      });
    }
  }

  function renderModuleE(daily) {
    const st = daily?.strategy;
    if (!st) {
      document.getElementById("strategy-pharma").innerHTML = '<div class="text-xs text-slate-400">尚未生成今日 09:25 策略，请运行 <code>python3 scripts/run_morning.py --force --no-push</code></div>';
      document.getElementById("strategy-dividend").innerHTML = "";
      document.getElementById("strategy-consumer").innerHTML = "";
      return;
    }

    const p = st.pharma;
    const pTdx = p.tdx_assessment || {};
    const pBias = pTdx.zhuoyao?.cost_bias_pct;
    document.getElementById("strategy-pharma").innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <div>
          <span class="text-xs text-sky-400 font-semibold">医药进攻底仓</span>
          <h3 class="text-base font-bold text-white">${escapeHtml(p.name)} (${escapeHtml(p.code)})</h3>
        </div>
        <span class="badge-pill ${toneBadgeClass(p.tone)}">${escapeHtml(p.status)}</span>
      </div>
      ${pTdx.light_badge ? `
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 border ${trafficLightClass(pTdx.light)} text-xs">
        <strong>${escapeHtml(pTdx.light_badge)}</strong>
        <span class="text-[11px]">共振分 ${pTdx.resonance_score ?? "--"}${pBias !== null && pBias !== undefined ? ` · 成本乖离 ${fmtSignedPct(pBias)}` : ""}</span>
      </div>` : ""}
      <div class="text-xs text-slate-400 flex flex-wrap gap-3 tabular-nums">
        <span>持仓: <strong class="text-slate-200">${p.shares}股</strong> (可卖 ${p.sellable_shares})</span>
        <span>现价: <strong class="${aShareColor(p.chg_pct)}">${fmtNum(p.price)} (${fmtSignedPct(p.chg_pct)})</strong></span>
        <span>换手: <strong class="text-slate-200">${fmtNum(p.turnover_pct)}%</strong></span>
      </div>
      <div class="space-y-2 text-xs text-slate-200 leading-relaxed pt-1">
        ${(p.actions || []).map((a) => `<p class="bg-slate-950/60 rounded-lg p-2.5 border border-slate-800/80">${escapeHtml(a)}</p>`).join("")}
      </div>`;

    const d = st.dividend;
    document.getElementById("strategy-dividend").innerHTML = `
      <div class="flex items-center justify-between">
        <div>
          <span class="text-xs text-violet-400 font-semibold">红利防守端 (严格二选一)</span>
          <h3 class="text-base font-bold text-white">建设银行 vs 江苏金租</h3>
        </div>
      </div>
      <div class="text-xs text-violet-200 bg-violet-500/10 border border-violet-500/25 rounded-lg px-2.5 py-1.5">${escapeHtml(d.headline)}</div>
      <div class="space-y-2 text-xs">
        ${(d.candidates || [])
          .map((c) => {
            const tdx = c.tdx_assessment || {};
            const bias = tdx.zhuoyao?.cost_bias_pct;
            return `
          <div class="bg-slate-950/60 rounded-lg p-2.5 border border-slate-800/80 space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <strong class="text-white">${escapeHtml(c.name)} (${escapeHtml(c.code)}) · ${fmtNum(c.price)}</strong>
              <span class="badge-pill ${toneBadgeClass(c.tone)}">${escapeHtml(c.decision)}</span>
            </div>
            ${tdx.light_badge ? `
            <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span class="badge-pill ${trafficLightClass(tdx.light)}">${escapeHtml(tdx.light_badge)}</span>
              ${bias !== null && bias !== undefined ? `<span class="text-slate-400">乖离 ${fmtSignedPct(bias)}</span>` : ""}
            </div>` : ""}
            <p class="text-slate-400">${escapeHtml(c.detail)}</p>
          </div>`;
          })
          .join("")}
      </div>`;

    const c = st.consumer;
    document.getElementById("strategy-consumer").innerHTML = `
      <div class="flex items-center justify-between">
        <div>
          <span class="text-xs text-orange-400 font-semibold">内需消费进攻端 (二选一)</span>
          <h3 class="text-base font-bold text-white">千禾味业 vs 首旅酒店</h3>
        </div>
      </div>
      <div class="space-y-2 text-xs">
        ${(c.candidates || [])
          .map((it) => {
            const tdx = it.tdx_assessment || {};
            const bias = tdx.zhuoyao?.cost_bias_pct;
            return `
          <div class="bg-slate-950/60 rounded-lg p-2.5 border border-slate-800/80 space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <div>
                <strong class="text-white">${escapeHtml(it.name)} (${escapeHtml(it.code)})</strong>
                <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 ml-1">${escapeHtml(it.priority_tag)}</span>
              </div>
              <span class="tabular-nums font-semibold ${aShareColor(it.chg_pct)}">${fmtNum(it.price)} (${fmtSignedPct(it.chg_pct)})</span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="badge-pill ${toneBadgeClass(it.tone)}">${escapeHtml(it.decision)}</span>
              ${tdx.light_badge ? `<span class="badge-pill ${trafficLightClass(tdx.light)}">${escapeHtml(tdx.light_badge)}</span>` : ""}
              ${bias !== null && bias !== undefined ? `<span class="text-[11px] text-slate-400">乖离 ${fmtSignedPct(bias)}</span>` : ""}
            </div>
            <p class="text-slate-400">${escapeHtml(it.detail)}</p>
          </div>`;
          })
          .join("")}
      </div>`;

    document.getElementById("discipline-bar").innerHTML = (st.discipline_bar || [])
      .map((line) => `<li>${escapeHtml(line)}</li>`)
      .join("");
  }

  function renderModuleC(daily) {
    const rows = daily?.monitoring_matrix || [];
    const tbody = document.getElementById("matrix-tbody");
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="py-4 text-center text-slate-500">暂无行情矩阵，请先运行早盘或收盘抓取脚本</td></tr>';
      return;
    }
    tbody.innerHTML = rows
      .map((r) => {
        const chgCls = aShareColor(r.chg_pct);
        const maText = r.ma5 ? `${fmtNum(r.ma5)} / ${fmtNum(r.ma10)} / ${fmtNum(r.ma20)} / ${fmtNum(r.ma60)}` : "-";
        const devText = r.dev_support_pct !== null && r.dev_support_pct !== undefined ? fmtSignedPct(r.dev_support_pct) : "-";
        return `
          <tr class="hover:bg-slate-900/60 transition ${!r.tradable ? "opacity-80" : ""}">
            <td class="py-2.5 px-2">
              <div class="font-semibold text-white">${escapeHtml(r.name)} <span class="text-xs text-slate-500">${escapeHtml(r.code)}</span></div>
              <div class="text-[11px] text-slate-400">${escapeHtml(r.role_label)}</div>
            </td>
            <td class="py-2.5 px-2 text-right font-semibold tabular-nums ${chgCls}">${fmtNum(r.price)}</td>
            <td class="py-2.5 px-2 text-right font-semibold tabular-nums ${chgCls}">${fmtSignedPct(r.chg_pct)}</td>
            <td class="py-2.5 px-2 text-right hidden sm:table-cell text-xs text-slate-300 tabular-nums">${fmtNum(r.amount_wan, 0)}万 / ${fmtNum(r.vol_ratio)}</td>
            <td class="py-2.5 px-2 text-center hidden md:table-cell text-[11px] text-slate-400 tabular-nums">${maText}</td>
            <td class="py-2.5 px-2 text-center text-xs tabular-nums">
              <span class="text-emerald-300">${escapeHtml(r.support_zone)}</span>
              ${r.resist_zone !== "-" ? `<span class="text-slate-500 mx-1">/</span><span class="text-red-300">${escapeHtml(r.resist_zone)}</span>` : ""}
            </td>
            <td class="py-2.5 px-2 text-right text-xs tabular-nums ${r.dev_support_pct > 2 ? "text-amber-300" : "text-slate-300"}">${devText}</td>
            <td class="py-2.5 px-2 text-right"><span class="badge-pill ${toneBadgeClass(r.badge_tone)}">${escapeHtml(r.badge)}</span></td>
          </tr>`;
      })
      .join("");
  }

  function renderModuleD(tdxMap, assessments, config) {
    const stocks = config.stocks || {};
    const container = document.getElementById("tdx-cards");
    container.innerHTML = Object.keys(stocks)
      .map((code) => {
        const meta = stocks[code];
        const t = tdxMap[code] || {};
        const a = assessments[code] || {};
        const fl = a.feilong || {};
        const kp = a.kongpan || {};
        const zy = a.zhuoyao || {};
        const isHot = fl.veto_new_buy || (t.feilong_bo !== null && t.feilong_bo !== undefined && Number(t.feilong_bo) > 85);
        const trendArrow = kp.trend === "rising" ? "↑上升" : kp.trend === "shrinking" ? "↓萎缩" : "→走平";
        const bias = zy.cost_bias_pct;
        const triggers = a.red_triggers || [];

        return `
          <div class="rounded-xl bg-slate-900/75 border border-slate-800 p-3.5 text-xs space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-1.5">
              <div>
                <strong class="text-sm text-white">${escapeHtml(meta.name)}</strong>
                <span class="text-slate-500 ml-1">${escapeHtml(code)}</span>
                <span class="text-[10px] text-slate-500 ml-1.5">更新: ${escapeHtml(t.updated_at || "--")}</span>
              </div>
              ${a.light_badge
                ? `<span class="badge-pill ${trafficLightClass(a.light)}">${escapeHtml(a.light_badge)} (${a.resonance_score ?? 0}分)</span>`
                : `<span class="badge-pill bg-slate-800 text-slate-400 border border-slate-700">待评估</span>`}
            </div>

            <div class="grid grid-cols-3 gap-2 text-center">
              <div class="rounded-lg bg-slate-950/70 p-2 border border-slate-800/80 space-y-0.5">
                <div class="text-[10px] text-slate-400">飞龙在天S (波/段)</div>
                <div class="font-bold tabular-nums ${isHot ? "text-red-400" : "text-sky-300"}">
                  ${t.feilong_bo ?? "--"} / ${t.feilong_duan ?? "--"}
                  ${t.feilong_s_signal ? '<span class="ml-1 px-1 rounded bg-red-500/30 text-red-300 text-[10px]">S</span>' : ""}
                </div>
                <div class="text-[10px] text-slate-400 truncate">${escapeHtml(fl.zone || "--")}</div>
              </div>
              <div class="rounded-lg bg-slate-950/70 p-2 border border-slate-800/80 space-y-0.5">
                <div class="text-[10px] text-slate-400">主力控盘 (程/度)</div>
                <div class="font-bold tabular-nums ${kp.is_loose ? "text-red-400" : "text-violet-300"}">
                  ${t.kongpan_level ?? "--"} / ${t.kongpan_degree ?? "--"}
                </div>
                <div class="text-[10px] text-slate-400 truncate">${escapeHtml(kp.status || "--")} · ${trendArrow}</div>
              </div>
              <div class="rounded-lg bg-slate-950/70 p-2 border border-slate-800/80 space-y-0.5">
                <div class="text-[10px] text-slate-400">捉妖(游资/成本)</div>
                <div class="font-bold tabular-nums text-amber-300">
                  ${t.zhuoyao_hot ?? "--"} / ${t.main_cost ?? "--"}
                </div>
                <div class="text-[10px] ${zy.cost_veto ? "text-red-400" : "text-slate-400"} truncate">
                  ${bias !== null && bias !== undefined ? `乖离 ${fmtSignedPct(bias)} · ${escapeHtml(zy.cushion_label || "")}` : escapeHtml(zy.cushion_label || "--")}
                </div>
              </div>
            </div>

            ${triggers.length ? `
              <div class="rounded-lg bg-red-950/40 border border-red-500/35 px-2.5 py-1.5 text-[11px] text-red-200">
                红灯触发：${escapeHtml(triggers.join("；"))}
              </div>` : `
              <div class="text-[11px] text-slate-400 truncate">
                ${escapeHtml(zy.cap_status || t.feilong_note || "")}${kp.label ? " · " + escapeHtml(kp.label) : ""}
              </div>`}
          </div>`;
      })
      .join("");
  }

  function renderModuleF(navHistory, ledger) {
    const m = navHistory.summary_metrics || {};
    const cumRetEl = document.getElementById("kpi-cum-ret");
    cumRetEl.textContent = fmtSignedPct(m.cum_return_pct ?? 0);
    cumRetEl.className = `text-2xl font-bold mt-1 ${aShareColor(m.cum_return_pct ?? 0)}`;
    const pnl = Number(m.cum_pnl_rmb ?? 0);
    document.getElementById("kpi-cum-pnl").textContent = `净盈亏：${pnl >= 0 ? "+" : ""}${fmtNum(pnl)} 元`;

    const alphaEl = document.getElementById("kpi-alpha");
    alphaEl.textContent = fmtSignedPct(m.alpha_pct ?? 0);
    alphaEl.className = `text-2xl font-bold mt-1 ${aShareColor(m.alpha_pct ?? 0)}`;

    document.getElementById("kpi-mdd").textContent = `${fmtNum(m.max_drawdown_pct ?? 0)}%`;
    document.getElementById("kpi-discipline").textContent = `纪律 ${fmtNum(m.discipline_score_pct ?? 100, 1)}%`;
    const winStr = m.win_rate_pct === null || m.win_rate_pct === undefined ? "胜率 待平仓" : `胜率 ${m.win_rate_pct}%`;
    document.getElementById("kpi-breakdown").textContent = `正T ${fmtNum(m.t_profit_total ?? 0)}元 · 波段 ${fmtNum(m.swing_pnl_total ?? 0)}元 · ${winStr}`;

    // Render ECharts Curve
    renderNavChart(navHistory.records || []);

    // Render NAV records table
    const navTbody = document.getElementById("nav-records-tbody");
    navTbody.innerHTML = [...(navHistory.records || [])]
      .reverse()
      .map(
        (r) => `
        <tr class="hover:bg-slate-900/60">
          <td class="py-2 px-2 font-medium text-white">${escapeHtml(r.date)}${r.is_anchor ? '<span class="ml-1 text-[10px] text-amber-300">(T=0)</span>' : ""}</td>
          <td class="py-2 px-2 text-right tabular-nums">${fmtNum(r.total_assets)}</td>
          <td class="py-2 px-2 text-right tabular-nums">${fmtNum(r.position_ratio_pct)}%</td>
          <td class="py-2 px-2 text-right tabular-nums text-sky-300">${fmtNum(r.nav, 4)}</td>
          <td class="py-2 px-2 text-right tabular-nums ${aShareColor(r.daily_return_pct)}">${fmtSignedPct(r.daily_return_pct)}</td>
          <td class="py-2 px-2 text-right tabular-nums font-semibold ${aShareColor(r.cum_return_pct)}">${fmtSignedPct(r.cum_return_pct)}</td>
          <td class="py-2 px-2 text-right tabular-nums ${aShareColor(r.sh_cum_return_pct)}">${fmtSignedPct(r.sh_cum_return_pct)}</td>
          <td class="py-2 px-2 text-right tabular-nums ${aShareColor(r.alpha_pct)}">${fmtSignedPct(r.alpha_pct)}</td>
          <td class="py-2 px-2 text-slate-300">${escapeHtml(r.summary)}</td>
        </tr>`
      )
      .join("");

    // Render Trades table
    const trades = ledger.trades || [];
    const tradesTbody = document.getElementById("trades-tbody");
    tradesTbody.innerHTML = trades.length
      ? [...trades]
          .reverse()
          .map((t) => {
            const qtyInfo = t.shares ? `${fmtNum(t.price, 2)} × ${t.shares}` : "--";
            const badge = t.strict_discipline
              ? '<span class="badge-pill bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">✅ 严格执行</span>'
              : '<span class="badge-pill bg-amber-500/15 text-amber-300 border border-amber-500/30">⚠️ 偏离纪律</span>';
            return `
              <tr class="hover:bg-slate-900/60">
                <td class="py-2 px-2 text-white">${escapeHtml(t.date)}</td>
                <td class="py-2 px-2">${escapeHtml(t.type_label)}</td>
                <td class="py-2 px-2">${escapeHtml(t.name)} <span class="text-slate-500">${escapeHtml(t.code)}</span></td>
                <td class="py-2 px-2 text-right tabular-nums">${qtyInfo}</td>
                <td class="py-2 px-2 text-right tabular-nums text-slate-400">${fmtNum(t.fee)}</td>
                <td class="py-2 px-2 text-right tabular-nums font-semibold ${aShareColor(t.net_cash_flow)}">${t.net_cash_flow >= 0 ? "+" : ""}${fmtNum(t.net_cash_flow)}</td>
                <td class="py-2 px-2 text-slate-300">${escapeHtml(t.note || "-")}</td>
                <td class="py-2 px-2 text-right">${badge}</td>
              </tr>`;
          })
          .join("")
      : '<tr><td colspan="8" class="py-4 text-center text-slate-500">自 2026-12-14 起尚未录入新交易（运行 python3 scripts/log_trade.py 10秒记账）</td></tr>';

    // Reference sample
    const ref = ledger.reference_sample || {};
    document.getElementById("sample-title").textContent = ref.title || "12-11 实战样本复盘";
    document.getElementById("sample-list").innerHTML = (ref.highlights || []).map((h) => `<li>${escapeHtml(h)}</li>`).join("");
  }

  function renderNavChart(records) {
    if (!window.echarts) return;
    const dom = document.getElementById("nav-chart");
    if (!navChart) navChart = echarts.init(dom);
    const showMed = document.getElementById("toggle-med-index").checked;

    const dates = records.map((r) => r.date);
    const stratSeries = records.map((r) => Number(r.cum_return_pct ?? 0));
    const shSeries = records.map((r) => Number(r.sh_cum_return_pct ?? 0));
    const medSeries = records.map((r) => Number(r.med_cum_return_pct ?? 0));

    const series = [
      {
        name: "医药二号策略收益率",
        type: "line",
        data: stratSeries,
        smooth: 0.2,
        symbolSize: 7,
        lineStyle: { width: 3, color: "#ef4444" },
        itemStyle: { color: "#ef4444" },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: "rgba(239, 68, 68, 0.25)" },
            { offset: 1, color: "rgba(239, 68, 68, 0.0)" },
          ]),
        },
      },
      {
        name: "上证指数同期收益率",
        type: "line",
        data: shSeries,
        smooth: 0.2,
        symbolSize: 5,
        lineStyle: { width: 2, type: "dashed", color: "#94a3b8" },
        itemStyle: { color: "#94a3b8" },
      },
    ];

    if (showMed) {
      series.push({
        name: "医疗服务指数",
        type: "line",
        data: medSeries,
        smooth: 0.2,
        symbolSize: 5,
        lineStyle: { width: 2, type: "dotted", color: "#38bdf8" },
        itemStyle: { color: "#38bdf8" },
      });
    }

    navChart.setOption(
      {
        tooltip: {
          trigger: "axis",
          backgroundColor: "rgba(15, 23, 42, 0.96)",
          borderColor: "#334155",
          textStyle: { color: "#e2e8f0", fontSize: 12 },
          formatter: function (params) {
            if (!params || !params.length) return "";
            const idx = params[0].dataIndex;
            const rec = records[idx];
            if (!rec) return "";
            return [
              `<div style="font-weight:700;margin-bottom:4px;">${escapeHtml(rec.date)}</div>`,
              `总资产：<b>${fmtNum(rec.total_assets)} 元</b>（仓位 ${fmtNum(rec.position_ratio_pct)}%）<br/>`,
              `当日收益：<b>${fmtSignedPct(rec.daily_return_pct)}</b> | 累计收益：<b>${fmtSignedPct(rec.cum_return_pct)}</b><br/>`,
              `上证同期：${fmtSignedPct(rec.sh_cum_return_pct)} | 超额 Alpha：<b>${fmtSignedPct(rec.alpha_pct)}</b><br/>`,
              `<span style="color:#94a3b8;">摘要：${escapeHtml(rec.summary || "")}</span>`,
            ].join("");
          },
        },
        legend: {
          top: 4,
          textStyle: { color: "#cbd5e1", fontSize: 12 },
        },
        grid: { left: 48, right: 20, top: 40, bottom: 30 },
        xAxis: {
          type: "category",
          data: dates,
          axisLine: { lineStyle: { color: "#334155" } },
          axisLabel: { color: "#94a3b8", fontSize: 11 },
        },
        yAxis: {
          type: "value",
          axisLabel: { color: "#94a3b8", formatter: "{value}%" },
          splitLine: { lineStyle: { color: "rgba(51, 65, 85, 0.45)" } },
        },
        series,
      },
      true
    );
  }

  function bindUIEvents() {
    document.getElementById("refresh-btn").addEventListener("click", async () => {
      const state = await loadAllData();
      renderAll(state);
    });

    document.getElementById("lock-btn").addEventListener("click", () => {
      sessionStorage.removeItem(SESSION_KEY);
      document.getElementById("app-shell").classList.add("hidden");
      document.getElementById("pin-overlay").classList.remove("hidden");
      document.getElementById("pin-input").value = "";
    });

    document.getElementById("toggle-med-index").addEventListener("change", () => {
      if (cachedState) renderNavChart(cachedState.navHistory.records || []);
    });

    document.getElementById("tdx-help-btn").addEventListener("click", () => {
      document.getElementById("tdx-cmd-box").classList.toggle("hidden");
    });

    document.getElementById("copy-tdx-btn").addEventListener("click", () => {
      const cmd = "cd /Users/admin/.gemini/antigravity/scratch/yiyao-erhao && python3 scripts/log_trade.py --tdx";
      if (navigator.clipboard) navigator.clipboard.writeText(cmd);
      document.getElementById("copy-tdx-btn").textContent = "已复制";
    });

    document.getElementById("toggle-ledger-btn").addEventListener("click", () => {
      document.getElementById("ledger-collapse").classList.toggle("hidden");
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
      if (dumbbellChart) dumbbellChart.resize();
    });
  }

  async function init() {
    bindUIEvents();
    const state = await loadAllData();
    const sec = state.config.security || {};
    const expectedHash = sec.pin_sha256;
    document.getElementById("pin-hint").textContent = sec.pin_hint || "";

    const unlock = () => {
      document.getElementById("pin-overlay").classList.add("hidden");
      document.getElementById("app-shell").classList.remove("hidden");
      renderAll(state);
      // Trigger resize once visible so ECharts sizes properly
      setTimeout(() => {
        if (navChart) navChart.resize();
        if (dumbbellChart) dumbbellChart.resize();
      }, 50);
    };

    if (!sec.pin_enabled || sessionStorage.getItem(SESSION_KEY) === expectedHash) {
      unlock();
      return;
    }

    document.getElementById("pin-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = document.getElementById("pin-input").value.trim();
      const h = await sha256Hex(val);
      if (h === expectedHash) {
        sessionStorage.setItem(SESSION_KEY, h);
        document.getElementById("pin-error").classList.add("hidden");
        unlock();
      } else {
        document.getElementById("pin-error").classList.remove("hidden");
      }
    });
  }

  init().catch((err) => {
    console.error(err);
    alert("看板加载失败：" + err.message);
  });
})();
