import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { TabBar, SegmentedControl, Switch, Sheet, Button } from "glisse";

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
    <span className="inline-flex items-center gap-1.5 glisse-compact-switch">
      <Switch
        aria-label={ariaLabel}
        checked={checked}
        onCheckedChange={handleCheckedChange}
      />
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
  const [mainTabWidth, setMainTabWidth] = useState(84);

  const [activeLedgerTab, setActiveLedgerTab] = useState(() =>
    readActiveTab("d-segment-native-bridge", ".ledger-tab", "active-tab", "data-tab", "nav")
  );
  const [segTabWidth, setSegTabWidth] = useState(96);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [packetText, setPacketText] = useState("");
  const [packetMsg, setPacketMsg] = useState({ visible: false, text: "", className: "" });

  // 1. 顶部 4 模块 TabBar 与原生隐藏桥双向同步
  useEffect(() => {
    const mount = document.getElementById("glisse-main-tabbar-root");
    setMainMount(mount);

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

    let ro = null;
    const updateWidth = () => {
      if (!mount) return;
      const w = mount.clientWidth;
      if (w > 0) {
        setMainTabWidth(Math.max(72, Math.min(136, Math.floor((w - 10) / 4))));
      }
    };
    updateWidth();
    if (mount && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateWidth);
      ro.observe(mount);
    }

    return () => {
      obs?.disconnect();
      ro?.disconnect();
    };
  }, []);

  // 3. 模块 D 底部 3 子视图 SegmentedControl 同步
  useEffect(() => {
    const mount = document.getElementById("glisse-d-segment-root");
    setDMount(mount);

    const bridge = document.getElementById("d-segment-native-bridge");
    const panelD = document.getElementById("panel-tab-d");

    const syncLedger = () => {
      setActiveLedgerTab(
        readActiveTab("d-segment-native-bridge", ".ledger-tab", "active-tab", "data-tab", "nav")
      );
    };
    syncLedger();

    const updateWidth = () => {
      if (!mount) return;
      const w = mount.clientWidth;
      if (w > 0) {
        setSegTabWidth(Math.max(82, Math.min(156, Math.floor((w - 4) / 3))));
      }
    };
    updateWidth();

    let btnObs = null;
    if (bridge) {
      btnObs = new MutationObserver(syncLedger);
      bridge.querySelectorAll(".ledger-tab").forEach((btn) => {
        btnObs.observe(btn, { attributes: true, attributeFilter: ["class"] });
      });
    }

    let panelObs = null;
    if (panelD) {
      panelObs = new MutationObserver(() => {
        if (!panelD.classList.contains("hidden")) {
          requestAnimationFrame(updateWidth);
        }
      });
      panelObs.observe(panelD, { attributes: true, attributeFilter: ["class"] });
    }

    let ro = null;
    if (mount && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateWidth);
      ro.observe(mount);
    }

    return () => {
      btnObs?.disconnect();
      panelObs?.disconnect();
      ro?.disconnect();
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

    const modalObs = modal
      ? new MutationObserver(syncOpen)
      : null;
    modalObs?.observe(modal, { attributes: true, attributeFilter: ["class"] });

    const msgObs = msgEl
      ? new MutationObserver(syncMsg)
      : null;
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
          <TabBar
            aria-label="主模块切换"
            items={MAIN_TABS}
            value={activeMainTab}
            onValueChange={handleMainTabChange}
            style={{
              "--lg-tab-width": `${mainTabWidth}px`,
              "--lg-tab-height": "34px",
            }}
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
          <SegmentedControl
            aria-label="净值明细视图切换"
            items={D_SEGMENTS}
            value={activeLedgerTab}
            onValueChange={handleLedgerTabChange}
            size="md"
            style={{
              "--lg-tab-width": `${segTabWidth}px`,
            }}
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
