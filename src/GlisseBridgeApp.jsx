import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Sheet, Button } from "glisse";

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

function CleanSegmentedControl({ items, value, onValueChange, ariaLabel, size = "main" }) {
  const activeIndex = Math.max(
    0,
    items.findIndex((it) => it.value === value)
  );

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`clean-seg-rail ${size === "sub" ? "clean-seg-rail--sub" : "clean-seg-rail--main"}`}
      style={{
        "--seg-count": items.length,
        "--seg-idx": activeIndex,
      }}
    >
      <span className="clean-seg-indicator" aria-hidden="true" />
      {items.map((item) => {
        const isActive = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onValueChange(item.value)}
            className={`clean-seg-btn ${isActive ? "is-active" : ""}`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

function NativeSwitchBridge({ mountId, inputId, ariaLabel, labelText }) {
  const [mountNode, setMountNode] = useState(null);
  const [checked, setChecked] = useState(() => {
    const inp = document.getElementById(inputId);
    return Boolean(inp?.checked);
  });

  useEffect(() => {
    const node = document.getElementById(mountId);
    setMountNode(node);

    const inp = document.getElementById(inputId);
    if (!inp) return;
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
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        onClick={() => handleCheckedChange(!checked)}
        className={`ios-switch ${checked ? "is-on" : ""}`}
      >
        <span className="ios-switch-thumb" aria-hidden="true" />
      </button>
      <span
        className="cursor-pointer select-none"
        onClick={() => handleCheckedChange(!checked)}
      >
        {labelText}
      </span>
    </span>,
    mountNode
  );
}

export default function GlisseBridgeApp() {
  const [mainMount, setMainMount] = useState(null);
  const [dMount, setDMount] = useState(null);
  const [sheetMount, setSheetMount] = useState(null);

  const [activeMainTab, setActiveMainTab] = useState(() =>
    readActiveTab("main-tab-native-bridge", ".main-tab-btn", "active-main-tab", "data-main-tab", "tab-a")
  );
  const [activeLedgerTab, setActiveLedgerTab] = useState(() =>
    readActiveTab("d-segment-native-bridge", ".ledger-tab", "active-tab", "data-tab", "nav")
  );

  const [sheetOpen, setSheetOpen] = useState(false);
  const [packetText, setPacketText] = useState("");
  const [packetMsg, setPacketMsg] = useState({ visible: false, text: "", className: "" });

  // 1. 顶部 4 模块分段导航与原生隐藏桥双向同步
  useEffect(() => {
    setMainMount(document.getElementById("glisse-main-tabbar-root"));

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

  // 3. 模块 D 底部 3 子视图分段条同步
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

  // 4. 「导入文本」Glisse Sheet 与原生隐藏表单同步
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

  // 5. 吸顶 Header 滚动浮空磨砂状态 & 盘面 Live 活力橙胶囊联动
  useEffect(() => {
    const headerEl = document.getElementById("app-header");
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
          <CleanSegmentedControl
            ariaLabel="主模块切换"
            items={MAIN_TABS}
            value={activeMainTab}
            onValueChange={handleMainTabChange}
            size="main"
          />,
          mainMount
        )}

      <NativeSwitchBridge
        mountId="glisse-switch-live-root"
        inputId="live-auto-toggle"
        ariaLabel="盘中每10秒自动拉取腾讯实时行情"
        labelText="实时10s"
      />
      <NativeSwitchBridge
        mountId="glisse-switch-sh-root"
        inputId="toggle-sh-index"
        ariaLabel="叠加显示上证指数"
        labelText="上证指数"
      />
      <NativeSwitchBridge
        mountId="glisse-switch-med-root"
        inputId="toggle-med-index"
        ariaLabel="叠加显示医疗服务指数"
        labelText="医疗服务指数"
      />

      {dMount &&
        createPortal(
          <CleanSegmentedControl
            ariaLabel="净值明细视图切换"
            items={D_SEGMENTS}
            value={activeLedgerTab}
            onValueChange={handleLedgerTabChange}
            size="sub"
          />,
          dMount
        )}

      {sheetMount &&
        createPortal(
          <Sheet
            open={sheetOpen}
            onOpenChange={handleSheetOpenChange}
            title="导入 09:25 / 15:00 策略文本包"
            handle
            closeButton
            dismissible
          >
            <div className="space-y-3 pb-1">
              <p className="text-[11px] text-[#64748B]">
                粘贴后同时刷新模块 A 状态、模块 B 持仓策略与模块 C 作战表
              </p>
              <form onSubmit={handlePacketSubmit} className="space-y-2.5">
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
                  className="glisse-sheet-textarea w-full rounded-xl bg-white/88 border border-slate-200/85 p-2.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none leading-relaxed"
                />
                {packetMsg.visible && (
                  <div className={packetMsg.className}>{packetMsg.text}</div>
                )}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <Button
                    type="button"
                    variant="glass"
                    size="md"
                    onClick={handlePacketReset}
                  >
                    恢复云端基线数据
                  </Button>
                  <Button type="submit" variant="filled" size="md">
                    解析并立即生效
                  </Button>
                </div>
              </form>
            </div>
          </Sheet>,
          sheetMount
        )}
    </>
  );
}
