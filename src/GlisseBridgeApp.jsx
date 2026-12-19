import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { GlassTabs } from "@/components/liquid-glass/glass-tabs";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { Switch } from "@/components/liquid-glass/controls/Switch";

const MAIN_TABS = [
  { value: "tab-a", label: "竞价定调" },
  { value: "tab-b", label: "账户持仓" },
  { value: "tab-c", label: "每日策略" },
  { value: "tab-d", label: "净值纪律" },
];

const D_SEGMENTS = [
  { value: "nav", label: "每日对比" },
  { value: "trades", label: "交易打卡" },
  { value: "sample", label: "实战复盘" },
];

function readActiveTab(bridgeId, selector, activeClass, attrName, fallback) {
  const bridge = document.getElementById(bridgeId);
  if (!bridge) return fallback;
  const activeBtn = bridge.querySelector(`${selector}.${activeClass}`);
  return activeBtn?.getAttribute(attrName) || fallback;
}

function triggerNativeTab(bridgeId, attrName, value) {
  const bridge = document.getElementById(bridgeId);
  if (!bridge) return;
  const btn = bridge.querySelector(`[${attrName}="${value}"]`);
  if (btn) btn.click();
}

function NativeSwitchBridge({ mountId, inputId, labelText, color = "#3765F6" }) {
  const [mountNode, setMountNode] = useState(null);
  const [checked, setChecked] = useState(() => {
    const inp = document.getElementById(inputId);
    return Boolean(inp?.checked);
  });

  useEffect(() => {
    const node = document.getElementById(mountId);
    setMountNode(node);

    const inp = document.getElementById(inputId);
    if (!inp) return undefined;
    setChecked(Boolean(inp.checked));

    const onNativeChange = () => setChecked(Boolean(inp.checked));
    inp.addEventListener("change", onNativeChange);
    return () => inp.removeEventListener("change", onNativeChange);
  }, [mountId, inputId]);

  const handleCheckedChange = (next) => {
    setChecked(next);
    const inp = document.getElementById(inputId);
    if (inp) {
      inp.checked = next;
      inp.dispatchEvent(new Event("change", { bubbles: true }));
    }
  };

  if (!mountNode) return null;

  return createPortal(
    <Switch
      label={labelText}
      size="sm"
      theme="light"
      color={color}
      checked={checked}
      onChange={handleCheckedChange}
    />,
    mountNode
  );
}

function NativeButtonBridge({ mountId, buttonId, defaultLabel, material = "clear", className = "" }) {
  const [mountNode, setMountNode] = useState(null);
  const [btnState, setBtnState] = useState({ label: defaultLabel, disabled: false });

  useEffect(() => {
    const node = document.getElementById(mountId);
    setMountNode(node);

    const nativeBtn = document.getElementById(buttonId);
    if (!nativeBtn) return undefined;

    const syncBtn = () => {
      setBtnState({
        label: (nativeBtn.textContent || defaultLabel).trim() || defaultLabel,
        disabled: Boolean(nativeBtn.disabled),
      });
    };
    syncBtn();

    const obs = new MutationObserver(syncBtn);
    obs.observe(nativeBtn, {
      attributes: true,
      attributeFilter: ["disabled", "class"],
      childList: true,
      characterData: true,
      subtree: true,
    });
    return () => obs.disconnect();
  }, [mountId, buttonId, defaultLabel]);

  if (!mountNode) return null;

  return createPortal(
    <GlassButton
      material={material}
      size="sm"
      disabled={btnState.disabled}
      className={className}
      onClick={() => document.getElementById(buttonId)?.click()}
    >
      {btnState.label}
    </GlassButton>,
    mountNode
  );
}

function NativeRefreshButtonBridge({ mountId, buttonId }) {
  const [mountNode, setMountNode] = useState(null);
  const [btnState, setBtnState] = useState({ label: "刷新", disabled: false });
  const [rotatePulse, setRotatePulse] = useState(false);

  useEffect(() => {
    const node = document.getElementById(mountId);
    setMountNode(node);

    const nativeBtn = document.getElementById(buttonId);
    if (!nativeBtn) return undefined;

    const syncBtn = () => {
      setBtnState({
        label: (nativeBtn.textContent || "刷新").trim() || "刷新",
        disabled: Boolean(nativeBtn.disabled),
      });
    };
    syncBtn();

    const obs = new MutationObserver(syncBtn);
    obs.observe(nativeBtn, {
      attributes: true,
      attributeFilter: ["disabled", "class"],
      childList: true,
      characterData: true,
      subtree: true,
    });
    return () => obs.disconnect();
  }, [mountId, buttonId]);

  useEffect(() => {
    if (!rotatePulse) return undefined;
    const t = setTimeout(() => setRotatePulse(false), 380);
    return () => clearTimeout(t);
  }, [rotatePulse]);

  if (!mountNode) return null;

  const refreshIcon = (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`refresh-svg-icon shrink-0 ${rotatePulse ? "is-rotated" : ""} ${
        btnState.disabled ? "is-spinning" : ""
      }`}
    >
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
      <path d="M16 16h5v5" />
    </svg>
  );

  return createPortal(
    <GlassButton
      material="clear"
      size="sm"
      disabled={btnState.disabled}
      icon={refreshIcon}
      iconPosition="start"
      className="refresh-glass-btn h-7 px-2.5 text-[11px] text-[#181D25] border border-[#C3CED7] bg-white !shadow-none"
      onClick={() => {
        setRotatePulse(true);
        document.getElementById(buttonId)?.click();
      }}
    >
      {btnState.label}
    </GlassButton>,
    mountNode
  );
}

export default function GlisseBridgeApp() {
  const [mainMount, setMainMount] = useState(null);
  const [dMount, setDMount] = useState(null);
  const [sheetMount, setSheetMount] = useState(null);
  const [quickImportMount, setQuickImportMount] = useState(null);

  const [activeMainTab, setActiveMainTab] = useState("tab-a");
  const [activeLedgerTab, setActiveLedgerTab] = useState("nav");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [packetText, setPacketText] = useState("");
  const [packetMsg, setPacketMsg] = useState({ visible: false, text: "", className: "" });

  // 1. 顶部 4 模块分段导航与原生隐藏桥双向同步
  useEffect(() => {
    setMainMount(document.getElementById("glisse-main-tabbar-root"));
    setQuickImportMount(document.getElementById("glisse-quick-import-root"));

    const bridge = document.getElementById("main-tab-native-bridge");
    const syncMain = () => {
      setActiveMainTab(
        readActiveTab("main-tab-native-bridge", ".main-tab-btn", "active-main-tab", "data-main-tab", "tab-a")
      );
    };
    syncMain();

    let obs = null;
    if (bridge) {
      obs = new MutationObserver(syncMain);
      bridge.querySelectorAll(".main-tab-btn").forEach((btn) => {
        obs.observe(btn, { attributes: true, attributeFilter: ["class"] });
      });
    }

    return () => {
      obs?.disconnect();
    };
  }, []);

  // 2. 模块 D 底部 3 子视图分段条同步
  useEffect(() => {
    setDMount(document.getElementById("glisse-d-segment-root"));

    const bridge = document.getElementById("d-segment-native-bridge");
    const syncLedger = () => {
      setActiveLedgerTab(
        readActiveTab("d-segment-native-bridge", ".ledger-tab", "active-tab", "data-tab", "nav")
      );
    };
    syncLedger();

    let btnObs = null;
    if (bridge) {
      btnObs = new MutationObserver(syncLedger);
      bridge.querySelectorAll(".ledger-tab").forEach((btn) => {
        btnObs.observe(btn, { attributes: true, attributeFilter: ["class"] });
      });
    }

    return () => {
      btnObs?.disconnect();
    };
  }, []);

  // 3. 「导入文本」纯白圆角抽屉与原生隐藏表单同步
  useEffect(() => {
    setSheetMount(document.getElementById("glisse-sheet-root"));

    const modal = document.getElementById("packet-import-modal");
    const msgEl = document.getElementById("packet-import-msg");
    const nativeTa = document.getElementById("packet-import-textarea");

    const syncOpen = () => {
      if (!modal) return;
      const isOpen = !modal.classList.contains("hidden");
      setSheetOpen(isOpen);
      if (isOpen && nativeTa) {
        setPacketText(nativeTa.value || "");
      }
    };

    const syncMsg = () => {
      if (!msgEl) return;
      setPacketMsg({
        visible: !msgEl.classList.contains("hidden") && Boolean(msgEl.textContent?.trim()),
        text: msgEl.textContent || "",
        className: msgEl.className || "",
      });
    };

    syncOpen();
    syncMsg();

    const modalObs = modal ? new MutationObserver(syncOpen) : null;
    modalObs?.observe(modal, { attributes: true, attributeFilter: ["class"] });

    const msgObs = msgEl ? new MutationObserver(syncMsg) : null;
    msgObs?.observe(msgEl, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    });

    return () => {
      modalObs?.disconnect();
      msgObs?.disconnect();
    };
  }, []);

  // 4. 固定顶栏高度实时同步 (--app-header-h) + 滚动状态 + 盘面 Live 胶囊联动
  useEffect(() => {
    const headerEl = document.getElementById("app-header");
    const syncHeaderHeight = () => {
      if (!headerEl) return;
      const h = Math.ceil(headerEl.getBoundingClientRect().height);
      if (h > 0) {
        document.documentElement.style.setProperty("--app-header-h", `${h}px`);
      }
    };
    syncHeaderHeight();

    let headerRo = null;
    if (headerEl && typeof ResizeObserver !== "undefined") {
      headerRo = new ResizeObserver(syncHeaderHeight);
      headerRo.observe(headerEl);
    }
    window.addEventListener("resize", syncHeaderHeight, { passive: true });

    const syncScroll = () => {
      if (!headerEl) return;
      headerEl.classList.toggle("is-scrolled", window.scrollY > 8);
    };
    syncScroll();
    window.addEventListener("scroll", syncScroll, { passive: true });

    const badgeEl = document.getElementById("session-badge");
    const syncBadge = () => {
      if (!badgeEl) return;
      const txt = badgeEl.textContent || "";
      const isLive = txt.includes("盘中") || txt.includes("竞价");
      badgeEl.classList.toggle("session-live", isLive);
    };
    syncBadge();

    const badgeObs = badgeEl ? new MutationObserver(syncBadge) : null;
    badgeObs?.observe(badgeEl, {
      childList: true,
      characterData: true,
      subtree: true,
    });

    return () => {
      headerRo?.disconnect();
      window.removeEventListener("resize", syncHeaderHeight);
      window.removeEventListener("scroll", syncScroll);
      badgeObs?.disconnect();
    };
  }, []);

  const handleMainTabChange = (nextVal) => {
    setActiveMainTab(nextVal);
    triggerNativeTab("main-tab-native-bridge", "data-main-tab", nextVal);
  };

  const handleLedgerTabChange = (nextVal) => {
    setActiveLedgerTab(nextVal);
    triggerNativeTab("d-segment-native-bridge", "data-tab", nextVal);
  };

  const handleSheetOpenChange = (open) => {
    setSheetOpen(open);
    const modal = document.getElementById("packet-import-modal");
    if (modal) {
      modal.classList.toggle("hidden", !open);
    }
  };

  const handlePacketSubmit = (e) => {
    e.preventDefault();
    const nativeTa = document.getElementById("packet-import-textarea");
    const nativeForm = document.getElementById("packet-import-form");
    if (nativeTa) nativeTa.value = packetText;
    if (nativeForm) {
      nativeForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }
  };

  const handlePacketReset = () => {
    document.getElementById("packet-import-reset")?.click();
  };

  return (
    <>
      {mainMount &&
        createPortal(
          <GlassTabs
            aria-label="主模块切换"
            size="md"
            options={MAIN_TABS}
            value={activeMainTab}
            onValueChange={handleMainTabChange}
            highlightClassName="bg-white shadow-sm"
            className="lg-tabs-full bg-[#F2F3F6]"
          />,
          mainMount
        )}

      <NativeSwitchBridge
        mountId="glisse-switch-live-root"
        inputId="live-auto-toggle"
        labelText="实时10s"
        color="#3765F6"
      />

      <NativeRefreshButtonBridge
        mountId="glisse-refresh-btn-root"
        buttonId="refresh-btn"
      />

      {quickImportMount &&
        createPortal(
          <button
            type="button"
            title="导入策略文本包"
            aria-label="导入策略文本包"
            onClick={() => document.getElementById("open-packet-modal-btn")?.click()}
            className="w-7 h-7 rounded-[8px] border border-[#C3CED7] bg-white text-[#181D25] hover:bg-[#F2F3F6] active:scale-95 transition inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="5" y1="7" x2="19" y2="7" />
              <line x1="5" y1="12" x2="19" y2="12" />
              <line x1="5" y1="17" x2="14" y2="17" />
            </svg>
          </button>,
          quickImportMount
        )}

      {activeMainTab === "tab-c" && (
        <NativeButtonBridge
          mountId="glisse-import-btn-root"
          buttonId="open-packet-modal-btn"
          defaultLabel="导入文本"
          material="tinted"
          className="lg-primary-btn h-7 px-3 text-[11px] bg-[#3765F6] active:bg-[#2849C8] text-white border-0 shadow-sm"
        />
      )}

      {activeMainTab === "tab-d" && (
        <>
          <NativeSwitchBridge
            mountId="glisse-switch-sh-root"
            inputId="toggle-sh-index"
            labelText="上证指数"
            color="#3765F6"
          />
          <NativeSwitchBridge
            mountId="glisse-switch-med-root"
            inputId="toggle-med-index"
            labelText="医疗服务指数"
            color="#3765F6"
          />
        </>
      )}

      {activeMainTab === "tab-d" &&
        dMount &&
        createPortal(
          <GlassTabs
            aria-label="净值明细视图切换"
            size="sm"
            options={D_SEGMENTS}
            value={activeLedgerTab}
            onValueChange={handleLedgerTabChange}
            highlightClassName="bg-white shadow-sm"
            className="lg-tabs-full bg-[#F2F3F6]"
          />,
          dMount
        )}

      {sheetMount &&
        sheetOpen &&
        createPortal(
          <div
            className="lg-drawer-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="导入 09:25 / 15:00 策略文本包"
            onClick={(e) => {
              if (e.target === e.currentTarget) handleSheetOpenChange(false);
            }}
          >
            <div className="lg-drawer-panel space-y-3">
              <div className="mx-auto h-1 w-10 rounded-full bg-[#C3CED7] sm:hidden" />
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#181D25] tracking-tight">
                  导入 09:25 / 15:00 策略文本包
                </h3>
                <button
                  type="button"
                  onClick={() => handleSheetOpenChange(false)}
                  className="h-7 w-7 rounded-full bg-[#F2F3F6] text-[#606E80] hover:text-[#181D25] text-xs font-semibold flex items-center justify-center"
                  aria-label="关闭"
                >
                  ✕
                </button>
              </div>
              <p className="text-[11px] text-[#606E80]">
                粘贴后同时刷新模块 A 状态、模块 B 持仓策略与模块 C 作战表
              </p>
              <form onSubmit={handlePacketSubmit} className="space-y-3">
                <textarea
                  rows={8}
                  value={packetText}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPacketText(val);
                    const nativeTa = document.getElementById("packet-import-textarea");
                    if (nativeTa) nativeTa.value = val;
                  }}
                  placeholder="粘贴【09:25 反重力竞价更新包】或【15:00 反重力盘后全量策略包】..."
                  className="w-full rounded-2xl bg-[#F2F3F6] border border-[#C3CED7] p-3 text-xs text-[#181D25] focus:border-[#3765F6] focus:outline-none leading-relaxed tabular-nums"
                />
                {packetMsg.visible && (
                  <div className={packetMsg.className}>{packetMsg.text}</div>
                )}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <GlassButton
                    type="button"
                    material="clear"
                    size="md"
                    className="text-[#181D25] border border-[#C3CED7] bg-[#F2F3F6]"
                    onClick={handlePacketReset}
                  >
                    恢复云端基线数据
                  </GlassButton>
                  <GlassButton
                    type="submit"
                    material="tinted"
                    size="md"
                    className="lg-primary-btn bg-[#3765F6] active:bg-[#2849C8] text-white border-0 shadow-sm"
                  >
                    解析并立即生效
                  </GlassButton>
                </div>
              </form>
            </div>
          </div>,
          sheetMount
        )}
    </>
  );
}
