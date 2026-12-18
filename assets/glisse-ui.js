/* Glisse-style 液态玻璃交互增强（仅作用于 4 处高频交互控件，零侵入业务与数据逻辑） */
(function () {
  "use strict";

  // 1. iOS / Safari 环境标记：确保全程走 GPU 合成 + backdrop-filter 高性能路径
  (function markSafariFallback() {
    try {
      const ua = navigator.userAgent || "";
      const isAppleTouch =
        /iP(hone|od|ad)/i.test(ua) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      const isSafari = /Safari/i.test(ua) && !/Chrome|CriOS|FxiOS|Edg|OPR/i.test(ua);
      if (isAppleTouch || isSafari) {
        document.documentElement.classList.add("glisse-safari-fallback");
      }
    } catch (_) {}
  })();

  // 2. 滑动液态透镜分段控件（顶部 4 模块 Tab 栏 & 模块 D 3 子视图分段条）
  function initGlisseSegmentedControl(railId, btnSelector, activeClass, visibilityWatchId) {
    const railEl = document.getElementById(railId);
    if (!railEl) return;
    const lens = railEl.querySelector(".glisse-lens");
    if (!lens) return;

    let hasMeasured = false;
    let isDragging = false;
    let pointerDown = false;
    let programmaticClick = false;
    let suppressClickUntil = 0;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let startLensX = 0;
    let currentLensX = 0;
    let lensW = 0;
    let minX = 0;
    let maxX = 0;

    function getButtons() {
      return Array.from(railEl.querySelectorAll(btnSelector));
    }

    function getActiveButton() {
      const btns = getButtons();
      return btns.find((b) => b.classList.contains(activeClass)) || btns[0] || null;
    }

    function measureButtonBox(btn) {
      const railRect = railEl.getBoundingClientRect();
      const btnRect = btn.getBoundingClientRect();
      return {
        x: btnRect.left - railRect.left - railEl.clientLeft,
        y: btnRect.top - railRect.top - railEl.clientTop,
        w: btnRect.width,
        h: btnRect.height,
      };
    }

    function applyLensVars(x, y, w, h) {
      currentLensX = x;
      lensW = w;
      lens.style.setProperty("--lens-x", `${x.toFixed(2)}px`);
      lens.style.setProperty("--lens-y", `${y.toFixed(2)}px`);
      lens.style.width = `${w.toFixed(2)}px`;
      lens.style.height = `${h.toFixed(2)}px`;
    }

    function syncToActive(animate = true) {
      if (railEl.offsetWidth === 0 || railEl.offsetHeight === 0) return;
      const activeBtn = getActiveButton();
      if (!activeBtn) return;
      const box = measureButtonBox(activeBtn);
      if (box.w <= 0 || box.h <= 0) return;

      if (!hasMeasured) {
        lens.classList.remove("glisse-animated");
        applyLensVars(box.x, box.y, box.w, box.h);
        lens.style.opacity = "1";
        railEl.classList.add("glisse-ready");
        hasMeasured = true;
        requestAnimationFrame(() => {
          lens.classList.add("glisse-animated");
        });
        return;
      }

      if (animate) {
        lens.classList.add("glisse-animated");
      } else {
        lens.classList.remove("glisse-animated");
      }
      applyLensVars(box.x, box.y, box.w, box.h);
      if (!animate) {
        requestAnimationFrame(() => {
          if (!isDragging) lens.classList.add("glisse-animated");
        });
      }
    }

    function clearHoverTargets() {
      getButtons().forEach((b) => b.classList.remove("glisse-hover-target"));
    }

    function findClosestButton(centerX) {
      const btns = getButtons();
      let best = null;
      let bestDist = Infinity;
      btns.forEach((b) => {
        const box = measureButtonBox(b);
        const mid = box.x + box.w / 2;
        const dist = Math.abs(mid - centerX);
        if (dist < bestDist) {
          bestDist = dist;
          best = { btn: b, box };
        }
      });
      return best;
    }

    function updateGlowPosition(clientX) {
      const railRect = railEl.getBoundingClientRect();
      const relX = clientX - railRect.left - railEl.clientLeft - currentLensX;
      const pct = lensW > 0 ? Math.max(10, Math.min(90, (relX / lensW) * 100)) : 50;
      lens.style.setProperty("--lens-glow-x", `${pct.toFixed(1)}%`);
    }

    // 监听激活类变化与尺寸变化
    const btnObserver = new MutationObserver(() => {
      if (!isDragging) syncToActive(true);
    });
    getButtons().forEach((b) => {
      btnObserver.observe(b, { attributes: true, attributeFilter: ["class"] });
    });

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => {
        if (!isDragging) syncToActive(false);
      });
      ro.observe(railEl);
    } else {
      window.addEventListener("resize", () => {
        if (!isDragging) syncToActive(false);
      });
    }

    if (visibilityWatchId) {
      const panelEl = document.getElementById(visibilityWatchId);
      if (panelEl) {
        const panelObserver = new MutationObserver(() => {
          if (!panelEl.classList.contains("hidden")) {
            requestAnimationFrame(() => syncToActive(false));
          }
        });
        panelObserver.observe(panelEl, { attributes: true, attributeFilter: ["class"] });
      }
    }

    // 触摸 / 鼠标横向拖拽透镜交互
    railEl.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (railEl.offsetWidth === 0) return;
      syncToActive(false);

      const btns = getButtons();
      if (!btns.length) return;
      const firstBox = measureButtonBox(btns[0]);
      const lastBox = measureButtonBox(btns[btns.length - 1]);
      minX = firstBox.x;
      maxX = Math.max(minX, lastBox.x + lastBox.w - lensW);

      pointerDown = true;
      isDragging = false;
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      startLensX = currentLensX;

      lens.classList.add("is-pressing");
      updateGlowPosition(e.clientX);
    });

    railEl.addEventListener("pointermove", (e) => {
      if (!pointerDown || e.pointerId !== activePointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      if (!isDragging) {
        if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
          pointerDown = false;
          lens.classList.remove("is-pressing");
          return;
        }
        if (Math.abs(dx) > 5 && Math.abs(dx) > Math.abs(dy)) {
          isDragging = true;
          lens.classList.remove("glisse-animated");
          lens.classList.add("is-dragging");
          try {
            railEl.setPointerCapture(activePointerId);
          } catch (_) {}
        }
      }

      if (!isDragging) return;

      let nextX = startLensX + dx;
      if (nextX < minX) {
        nextX = minX - (minX - nextX) * 0.22;
      } else if (nextX > maxX) {
        nextX = maxX + (nextX - maxX) * 0.22;
      }
      currentLensX = nextX;
      lens.style.setProperty("--lens-x", `${nextX.toFixed(2)}px`);
      updateGlowPosition(e.clientX);

      const closest = findClosestButton(nextX + lensW / 2);
      clearHoverTargets();
      if (closest?.btn && !closest.btn.classList.contains(activeClass)) {
        closest.btn.classList.add("glisse-hover-target");
      }
    });

    function finishPointer(e) {
      if (!pointerDown || (e && activePointerId !== null && e.pointerId !== activePointerId)) return;
      const wasDragging = isDragging;
      const pid = activePointerId;
      pointerDown = false;
      isDragging = false;
      activePointerId = null;

      lens.classList.remove("is-pressing", "is-dragging");
      clearHoverTargets();
      try {
        if (pid !== null && railEl.hasPointerCapture && railEl.hasPointerCapture(pid)) {
          railEl.releasePointerCapture(pid);
        }
      } catch (_) {}

      if (!wasDragging) return;

      const closest = findClosestButton(currentLensX + lensW / 2);
      lens.classList.add("glisse-animated");
      suppressClickUntil = Date.now() + 260;

      if (closest?.btn && !closest.btn.classList.contains(activeClass)) {
        programmaticClick = true;
        try {
          closest.btn.click();
        } finally {
          programmaticClick = false;
        }
      } else {
        syncToActive(true);
      }
    }

    railEl.addEventListener("pointerup", finishPointer);
    railEl.addEventListener("pointercancel", finishPointer);

    // 拖拽释放后拦截浏览器补发的合成 click，避免重复触发
    railEl.addEventListener(
      "click",
      (e) => {
        if (!programmaticClick && Date.now() < suppressClickUntil) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true
    );

    requestAnimationFrame(() => syncToActive(false));
  }

  // 3. 液态玻璃 Switch 增强（按压拉伸 + 横向轻扫切换）
  function initGlisseSwitches() {
    document.querySelectorAll(".glisse-switch").forEach((inp) => {
      let pointerDown = false;
      let swiped = false;
      let suppressNextClick = false;
      let startX = 0;
      let pid = null;

      inp.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        pointerDown = true;
        swiped = false;
        startX = e.clientX;
        pid = e.pointerId;
        inp.classList.add("is-pressing");
      });

      inp.addEventListener("pointermove", (e) => {
        if (!pointerDown || e.pointerId !== pid) return;
        const dx = e.clientX - startX;
        if (Math.abs(dx) >= 10) {
          swiped = true;
          const desired = dx > 0;
          if (inp.checked !== desired) {
            inp.checked = desired;
            inp.dispatchEvent(new Event("change", { bubbles: true }));
          }
        }
      });

      function release() {
        if (!pointerDown) return;
        pointerDown = false;
        pid = null;
        inp.classList.remove("is-pressing");
        if (swiped) {
          suppressNextClick = true;
          setTimeout(() => {
            suppressNextClick = false;
          }, 220);
        }
      }

      inp.addEventListener("pointerup", release);
      inp.addEventListener("pointercancel", release);
      inp.addEventListener("pointerleave", () => {
        inp.classList.remove("is-pressing");
      });

      inp.addEventListener("click", (e) => {
        if (suppressNextClick) {
          e.preventDefault();
          e.stopImmediatePropagation();
          suppressNextClick = false;
        }
      });
    });
  }

  // 4. 「导入文本」液态玻璃 Sheet / Dialog（弹簧入场、点遮罩/ESC/下滑关闭）
  function initGlisseSheet(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    const panel = modal.querySelector(".glisse-sheet-panel");
    const handle = modal.querySelector("[data-glisse-sheet-handle]");
    if (!panel) return;

    let closeTimer = null;
    let prevOverflow = "";

    function openSheetVisuals() {
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
      panel.style.transform = "";
      modal.style.backgroundColor = "";
      prevOverflow = document.body.style.overflow || "";
      document.body.style.overflow = "hidden";
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!modal.classList.contains("hidden")) {
            modal.classList.add("glisse-sheet-open");
          }
        });
      });
    }

    function cleanupClosedVisuals() {
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
      modal.classList.remove("glisse-sheet-open");
      panel.classList.remove("is-sheet-dragging");
      panel.style.transform = "";
      modal.style.backgroundColor = "";
      document.body.style.overflow = prevOverflow;
    }

    function closeSheetAnimated() {
      if (modal.classList.contains("hidden")) return;
      modal.classList.remove("glisse-sheet-open");
      panel.classList.remove("is-sheet-dragging");
      panel.style.transform = "";
      modal.style.backgroundColor = "";
      if (closeTimer) clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        modal.classList.add("hidden");
      }, 220);
    }

    const modalObserver = new MutationObserver(() => {
      if (modal.classList.contains("hidden")) {
        cleanupClosedVisuals();
      } else {
        openSheetVisuals();
      }
    });
    modalObserver.observe(modal, { attributes: true, attributeFilter: ["class"] });

    // 点击遮罩关闭
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeSheetAnimated();
    });

    // ESC 键关闭
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !modal.classList.contains("hidden")) {
        closeSheetAnimated();
      }
    });

    // 移动端顶部手柄下滑关闭
    if (handle) {
      let dragging = false;
      let startY = 0;
      let dy = 0;
      let pid = null;

      handle.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        dragging = true;
        startY = e.clientY;
        dy = 0;
        pid = e.pointerId;
        panel.classList.add("is-sheet-dragging");
        try {
          handle.setPointerCapture(pid);
        } catch (_) {}
      });

      handle.addEventListener("pointermove", (e) => {
        if (!dragging || e.pointerId !== pid) return;
        const delta = e.clientY - startY;
        dy = delta > 0 ? delta : delta * 0.18;
        panel.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
      });

      function endDrag(e) {
        if (!dragging || (e && pid !== null && e.pointerId !== pid)) return;
        dragging = false;
        const releasePid = pid;
        pid = null;
        panel.classList.remove("is-sheet-dragging");
        try {
          if (releasePid !== null && handle.hasPointerCapture && handle.hasPointerCapture(releasePid)) {
            handle.releasePointerCapture(releasePid);
          }
        } catch (_) {}

        if (dy > 75) {
          closeSheetAnimated();
        } else {
          panel.style.transform = "";
        }
      }

      handle.addEventListener("pointerup", endDrag);
      handle.addEventListener("pointercancel", endDrag);
    }
  }

  function boot() {
    initGlisseSegmentedControl("main-tab-rail", ".main-tab-btn", "active-main-tab");
    initGlisseSegmentedControl("d-segment-rail", ".ledger-tab", "active-tab", "panel-tab-d");
    initGlisseSwitches();
    initGlisseSheet("packet-import-modal");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
