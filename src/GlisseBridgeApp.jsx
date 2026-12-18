import React, { useEffect, useRef, useState } from "react";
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
  const railRef = useRef(null);
  const flyTimerRef = useRef(null);
  const dragMetaRef = useRef({
    down: false,
    dragging: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    initialLensX: 0,
    currentX: 0,
    lastX: 0,
    lastTime: 0,
    velocity: 0,
    pillW: 0,
    innerW: 0,
    maxX: 0,
    tapIdx: 0,
    suppressClickUntil: 0,
  });

  const [metrics, setMetrics] = useState({ innerW: 0, pillW: 0 });
  const [isPressing, setIsPressing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isFlying, setIsFlying] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [lensScaleX, setLensScaleX] = useState(1.05);
  const [previewIndex, setPreviewIndex] = useState(null);

  const activeIndex = Math.max(
    0,
    items.findIndex((it) => it.value === value)
  );
  const highlightedIndex = isDragging && previewIndex !== null ? previewIndex : activeIndex;

  useEffect(() => {
    const railEl = railRef.current;
    if (!railEl) return;

    const updateMetrics = () => {
      const innerW = Math.max(0, railEl.clientWidth - 8);
      if (innerW > 16) {
        setMetrics({
          innerW,
          pillW: innerW / items.length,
        });
      }
    };

    updateMetrics();
    let ro = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateMetrics);
      ro.observe(railEl);
    } else {
      window.addEventListener("resize", updateMetrics);
    }

    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", updateMetrics);
    };
  }, [items.length, value]);

  useEffect(() => {
    return () => {
      if (flyTimerRef.current) clearTimeout(flyTimerRef.current);
    };
  }, []);

  const triggerFly = () => {
    if (flyTimerRef.current) clearTimeout(flyTimerRef.current);
    setIsFlying(true);
    flyTimerRef.current = setTimeout(() => {
      setIsFlying(false);
      flyTimerRef.current = null;
    }, 280);
  };

  const clampLensX = (x, innerW, pillW) => {
    const maxX = Math.max(0, innerW - pillW);
    return Math.max(0, Math.min(maxX, x));
  };

  const restLensX =
    metrics.innerW > 0
      ? clampLensX(activeIndex * metrics.pillW, metrics.innerW, metrics.pillW)
      : 0;
  const currentLensX = isDragging ? dragX : restLensX;
  const isLiquid = isPressing || isDragging || isFlying;

  const handlePointerDown = (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const railEl = railRef.current;
    if (!railEl) return;

    const innerW = Math.max(0, railEl.clientWidth - 8);
    if (innerW <= 16) return;
    const pillW = innerW / items.length;
    if (metrics.innerW !== innerW) {
      setMetrics({ innerW, pillW });
    }

    const rect = railEl.getBoundingClientRect();
    const localX = e.clientX - rect.left - railEl.clientLeft - 4;
    const maxX = Math.max(0, innerW - pillW);
    const currentRestX = clampLensX(activeIndex * pillW, innerW, pillW);
    const tapIdx = Math.max(0, Math.min(items.length - 1, Math.floor(localX / pillW)));
    const onActivePill = localX >= currentRestX && localX <= currentRestX + pillW;
    const initialLensX = onActivePill
      ? currentRestX
      : Math.max(0, Math.min(maxX, localX - pillW / 2));

    dragMetaRef.current = {
      ...dragMetaRef.current,
      down: true,
      dragging: false,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      initialLensX,
      currentX: initialLensX,
      lastX: e.clientX,
      lastTime: performance.now(),
      velocity: 0,
      pillW,
      innerW,
      maxX,
      tapIdx,
    };

    try {
      railEl.setPointerCapture(e.pointerId);
    } catch (_) {}

    setIsPressing(true);
    setLensScaleX(1.05);
  };

  const handlePointerMove = (e) => {
    const meta = dragMetaRef.current;
    if (!meta.down || e.pointerId !== meta.pointerId) return;

    const dx = e.clientX - meta.startX;
    if (!meta.dragging) {
      if (Math.abs(dx) > 3) {
        meta.dragging = true;
        setIsDragging(true);
      } else {
        return;
      }
    }

    const now = performance.now();
    const dt = Math.max(1, now - meta.lastTime);
    const vx = (e.clientX - meta.lastX) / dt;
    meta.velocity = vx;
    meta.lastX = e.clientX;
    meta.lastTime = now;

    const nextX = Math.max(0, Math.min(meta.maxX, meta.initialLensX + dx));
    meta.currentX = nextX;

    const nextIdx =
      meta.pillW > 0
        ? Math.max(0, Math.min(items.length - 1, Math.round(nextX / meta.pillW)))
        : activeIndex;

    setDragX(nextX);
    setLensScaleX(Number((1.05 + Math.min(0.05, Math.abs(vx) * 0.03)).toFixed(3)));
    setPreviewIndex(nextIdx);
  };

  const finishPointer = (e) => {
    const meta = dragMetaRef.current;
    if (!meta.down) return;
    if (e && meta.pointerId !== null && e.pointerId !== meta.pointerId) return;

    const wasDragging = meta.dragging;
    const pid = meta.pointerId;
    meta.down = false;
    meta.dragging = false;
    meta.pointerId = null;

    const railEl = railRef.current;
    try {
      if (pid !== null && railEl?.hasPointerCapture?.(pid)) {
        railEl.releasePointerCapture(pid);
      }
    } catch (_) {}

    meta.suppressClickUntil = Date.now() + 260;

    if (wasDragging && meta.pillW > 0) {
      const projected = Math.max(0, Math.min(meta.maxX, meta.currentX + meta.velocity * 75));
      const targetIdx = Math.max(
        0,
        Math.min(items.length - 1, Math.round(projected / meta.pillW))
      );

      setIsDragging(false);
      setIsPressing(false);
      setPreviewIndex(null);

      const targetItem = items[targetIdx];
      if (targetItem && targetItem.value !== value) {
        triggerFly();
        onValueChange(targetItem.value);
      }
      return;
    }

    setIsDragging(false);
    setIsPressing(false);
    setPreviewIndex(null);

    const tappedItem = items[meta.tapIdx];
    if (tappedItem && tappedItem.value !== value) {
      triggerFly();
      onValueChange(tappedItem.value);
    }
  };

  return (
    <div
      ref={railRef}
      role="tablist"
      aria-label={ariaLabel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
      className={`clean-seg-rail ${size === "sub" ? "clean-seg-rail--sub" : "clean-seg-rail--main"}`}
      style={{
        "--seg-count": items.length,
        "--pill-w":
          metrics.pillW > 0
            ? `${metrics.pillW}px`
            : `calc((100% - 8px) / ${items.length})`,
        "--lens-x": `${currentLensX.toFixed(2)}px`,
        "--lens-sx": lensScaleX,
      }}
    >
      <div className="clean-seg-base-layer">
        {items.map((item, idx) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={item.value === value}
            onClick={() => {
              if (Date.now() < dragMetaRef.current.suppressClickUntil) return;
              if (item.value !== value) {
                triggerFly();
                onValueChange(item.value);
              }
            }}
            className={`clean-seg-btn ${idx === highlightedIndex ? "is-active" : ""}`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div
        className={`clean-seg-lens ${isLiquid ? "is-liquid" : ""} ${
          isDragging ? "is-dragging" : ""
        }`}
        aria-hidden="true"
      />
    </div>
  );
}

function NativeSwitchBridge({ mountId, inputId, ariaLabel, labelText }) {
  const [mountNode, setMountNode] = useState(null);
  const [isPressing, setIsPressing] = useState(false);
  const swMetaRef = useRef({
    down: false,
    pointerId: null,
    startX: 0,
    swiped: false,
    suppressClickUntil: 0,
  });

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

  const onSwitchPointerDown = (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    swMetaRef.current = {
      ...swMetaRef.current,
      down: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      swiped: false,
    };
    setIsPressing(true);
  };

  const onSwitchPointerMove = (e) => {
    const meta = swMetaRef.current;
    if (!meta.down || e.pointerId !== meta.pointerId) return;
    const dx = e.clientX - meta.startX;
    if (Math.abs(dx) >= 10) {
      meta.swiped = true;
      const desired = dx > 0;
      if (desired !== checked) {
        handleCheckedChange(desired);
      }
    }
  };

  const onSwitchPointerEnd = (e) => {
    const meta = swMetaRef.current;
    if (!meta.down) return;
    if (e && meta.pointerId !== null && e.pointerId !== meta.pointerId) return;
    if (meta.swiped) {
      meta.suppressClickUntil = Date.now() + 240;
    }
    meta.down = false;
    meta.pointerId = null;
    meta.swiped = false;
    setIsPressing(false);
  };

  if (!mountNode) return null;

  return createPortal(
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        onPointerDown={onSwitchPointerDown}
        onPointerMove={onSwitchPointerMove}
        onPointerUp={onSwitchPointerEnd}
        onPointerCancel={onSwitchPointerEnd}
        onPointerLeave={() => {
          if (!swMetaRef.current.down) setIsPressing(false);
        }}
        onClick={() => {
          if (Date.now() < swMetaRef.current.suppressClickUntil) return;
          handleCheckedChange(!checked);
        }}
        className={`ios-switch ${checked ? "is-on" : ""} ${isPressing ? "is-pressing" : ""}`}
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
