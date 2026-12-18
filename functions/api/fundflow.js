// Cloudflare Pages Function: /api/fundflow
// Fetches SH (1.000001) + SZ (0.399001) capital flow from Eastmoney with smart intraday/off-hours ordering.

function toNum(v, fallback = 0) {
  if (v === null || v === undefined || v === "" || v === "-") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function isValidField(v) {
  if (v === null || v === undefined || v === "" || v === "-") return false;
  return Number.isFinite(Number(v));
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function getBjtClock() {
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
    const hour = Number(map.hour === "24" ? 0 : map.hour);
    const minute = Number(map.minute);
    const second = Number(map.second);
    const mins = hour * 60 + minute;
    const isWeekday = map.weekday !== "Sat" && map.weekday !== "Sun";
    const isTrading = isWeekday && ((mins >= 570 && mins <= 690) || (mins >= 780 && mins <= 900));
    const date = `${map.year}-${map.month}-${map.day}`;
    const hhmmss = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}`;
    return { date, hhmmss, isTrading, fetchedAt: `${date} ${hhmmss}` };
  } catch (_) {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    const iso = d.toISOString();
    const date = iso.slice(0, 10);
    const hhmmss = iso.slice(11, 19);
    const day = d.getUTCDay();
    const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
    const isTrading = day >= 1 && day <= 5 && ((mins >= 570 && mins <= 690) || (mins >= 780 && mins <= 900));
    return { date, hhmmss, isTrading, fetchedAt: `${date} ${hhmmss}` };
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 2800) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function buildPayload(dateStr, updatedAt, isIntraday, superLargeYuan, mainYuan, largeYuan, retailYuan, source) {
  const toYi = (v) => round2(v / 1e8);
  return {
    ok: true,
    fetched_at: getBjtClock().fetchedAt,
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

async function fetchFromUlist() {
  const url =
    "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f2,f3,f12,f14,f62,f66,f72,f78,f84&secids=1.000001,0.399001";
  const res = await fetchWithTimeout(
    url,
    { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://data.eastmoney.com/" } },
    2800
  );
  if (!res.ok) throw new Error(`EM flow ulist HTTP ${res.status}`);
  const data = await res.json();
  const rows = data?.data?.diff || [];
  if (rows.length < 2) throw new Error("EM flow ulist incomplete");

  let superLarge = 0;
  let mainFlow = 0;
  let largeFlow = 0;
  let retailFlow = 0;
  for (const r of rows) {
    if (![r.f62, r.f66, r.f72, r.f78, r.f84].every(isValidField)) {
      throw new Error("EM flow ulist invalid fields");
    }
    mainFlow += toNum(r.f62, 0);
    superLarge += toNum(r.f66, 0);
    largeFlow += toNum(r.f72, 0);
    retailFlow += toNum(r.f78, 0) + toNum(r.f84, 0);
  }
  if (superLarge === 0 && mainFlow === 0 && largeFlow === 0 && retailFlow === 0) {
    throw new Error("EM flow ulist all zero");
  }

  const clk = getBjtClock();
  return buildPayload(
    clk.date,
    clk.isTrading ? clk.hhmmss : "15:00",
    clk.isTrading,
    superLarge,
    mainFlow,
    largeFlow,
    retailFlow,
    "eastmoney_ulist"
  );
}

async function fetchFromKline(baseUrl, klt, isIntraday, sourceTag) {
  const fetchOne = async (secid) => {
    const url = `${baseUrl}?lmt=1&klt=${klt}&secid=${secid}&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56`;
    const res = await fetchWithTimeout(
      url,
      { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://data.eastmoney.com/" } },
      2800
    );
    if (!res.ok) throw new Error(`${sourceTag} HTTP ${res.status}`);
    const payload = await res.json();
    const klines = payload?.data?.klines || [];
    if (!klines.length) throw new Error(`${sourceTag} empty klines`);
    return String(klines[klines.length - 1]).split(",");
  };

  const [sh, sz] = await Promise.all([fetchOne("1.000001"), fetchOne("0.399001")]);
  if (sh.length < 6 || sz.length < 6) throw new Error(`${sourceTag} short row`);
  const ts = String(sh[0] || "");
  const dateStr = ts.slice(0, 10);
  const timePart = isIntraday && ts.length > 10 ? ts.slice(11, 19) : "15:00";
  const mainFlow = toNum(sh[1]) + toNum(sz[1]);
  const retailFlow = toNum(sh[2]) + toNum(sz[2]) + toNum(sh[3]) + toNum(sz[3]);
  const largeFlow = toNum(sh[4]) + toNum(sz[4]);
  const superLarge = toNum(sh[5]) + toNum(sz[5]);
  if (superLarge === 0 && mainFlow === 0 && largeFlow === 0 && retailFlow === 0) {
    throw new Error(`${sourceTag} all zero`);
  }
  return buildPayload(dateStr, timePart, isIntraday, superLarge, mainFlow, largeFlow, retailFlow, sourceTag);
}

async function fetchDayklineWithRetry() {
  const dayUrl = "https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get";
  try {
    return await fetchFromKline(dayUrl, 101, false, "eastmoney_daykline");
  } catch (_) {
    return await fetchFromKline(dayUrl, 101, false, "eastmoney_daykline");
  }
}

export async function onRequestGet() {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  };

  const clk = getBjtClock();
  const attempts = clk.isTrading
    ? [
        () => fetchFromUlist(),
        () => fetchFromKline("https://push2.eastmoney.com/api/qt/stock/fflow/kline/get", 1, true, "eastmoney_fflow"),
        () => fetchDayklineWithRetry(),
      ]
    : [
        () => fetchDayklineWithRetry(),
        () => fetchFromUlist(),
        () => fetchFromKline("https://push2.eastmoney.com/api/qt/stock/fflow/kline/get", 1, false, "eastmoney_fflow"),
      ];

  const errs = [];
  for (const run of attempts) {
    try {
      const data = await run();
      return new Response(JSON.stringify(data), { status: 200, headers });
    } catch (e) {
      errs.push(e?.message || String(e));
    }
  }

  return new Response(
    JSON.stringify({ ok: false, error: `fundflow unavailable: ${errs.join("; ")}` }),
    { status: 502, headers }
  );
}
