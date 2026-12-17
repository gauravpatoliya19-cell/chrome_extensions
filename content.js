// GP AI Copilot - Content Script (v2.8.28)
// Unlimited Exam Solver with Accurate Extraction & Cropped Image Storage

(() => {
  // Clean up any previous instance if re-injected without refreshing the page
  if (typeof window.__gpTeardown === "function") {
    try {
      window.__gpTeardown();
    } catch (e) {}
  }

  const gpAbort = new AbortController();
  const gpSignal = gpAbort.signal;
  let formObserver = null;
  let katerProximityTimer = null;

  const GP_UI_ROOT_SELECTOR = [
    "#gp-floating-dock",
    "#gp-dock-open",
    "#gp-kater-btn",
    "#gp-above-opt-btn",
    "#gp-restore-dock",
    "#gp-modal",
    "#gp-floating-btn",
    "#gp-crop-overlay",
    "#gp-crop-tip",
    "#gp-disable-dialog-overlay"
  ].join(", ");

  function removeGpElements() {
    [
      "gp-floating-dock",
      "gp-dock-open",
      "gp-kater-btn",
      "gp-above-opt-btn",
      "gp-restore-dock",
      "gp-modal",
      "gp-floating-btn",
      "gp-crop-overlay",
      "gp-crop-tip",
      "gp-disable-dialog-overlay",
      "gp-unblock-style"
    ].forEach((id) => document.getElementById(id)?.remove());
  }

  window.__gpTeardown = () => {
    try {
      gpAbort.abort();
    } catch (e) {}
    if (formObserver) {
      try {
        formObserver.disconnect();
      } catch (e) {}
      formObserver = null;
    }
    if (katerProximityTimer) {
      clearTimeout(katerProximityTimer);
      katerProximityTimer = null;
    }
    removeGpElements();
  };

  // Clean up any legacy or duplicate elements from earlier extension loads
  removeGpElements();

  // Safe wrappers against Extension context invalidated error
  function isExtensionValid() {
    try {
      return typeof chrome !== "undefined" && Boolean(chrome?.runtime?.id);
    } catch (e) {
      return false;
    }
  }

  function safeSendMessage(message, callback) {
    if (!isExtensionValid()) {
      if (callback) callback({ success: false, error: "Extension context invalidated. Please refresh the page (F5)." });
      return;
    }
    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime?.lastError) {
          if (callback) callback({ success: false, error: chrome.runtime.lastError.message });
          return;
        }
        if (callback) callback(response);
      });
    } catch (err) {
      if (callback) callback({ success: false, error: err.message });
    }
  }

  function safeStorageGet(keys, callback) {
    if (!isExtensionValid()) {
      if (callback) callback({});
      return;
    }
    try {
      chrome.storage.local.get(keys, (res) => {
        if (chrome.runtime?.lastError) {
          if (callback) callback({});
          return;
        }
        if (callback) callback(res || {});
      });
    } catch (e) {
      if (callback) callback({});
    }
  }

  function safeStorageSet(obj, callback) {
    if (!isExtensionValid()) return;
    try {
      chrome.storage.local.set(obj, () => {
        void chrome.runtime?.lastError;
        if (callback) callback();
      });
    } catch (e) {}
  }

  function safeStorageRemove(keys, callback) {
    if (!isExtensionValid()) return;
    try {
      chrome.storage.local.remove(keys, () => {
        void chrome.runtime?.lastError;
        if (callback) callback();
      });
    } catch (e) {}
  }

  // Check if sidebar / kater icon is disabled or in Always Hide mode
  async function getKaterHideState() {
    return new Promise((resolve) => {
      safeStorageGet(
        [
          "kater_always_hide",
          "disabled_globally",
          "disabled_host_" + location.hostname,
          "disabled_page_" + location.pathname
        ],
        (data) => {
          if (data.kater_always_hide) {
            return resolve({ hidden: true, alwaysHide: true });
          }
          if (sessionStorage.getItem("gp_sidebar_disabled") === "1") {
            return resolve({ hidden: true, alwaysHide: false });
          }
          if (data.disabled_globally) {
            return resolve({ hidden: true, alwaysHide: false });
          }
          if (data["disabled_host_" + location.hostname]) {
            return resolve({ hidden: true, alwaysHide: false });
          }
          if (data["disabled_page_" + location.pathname]) {
            return resolve({ hidden: true, alwaysHide: false });
          }
          resolve({ hidden: false, alwaysHide: false });
        }
      );
    });
  }

  async function syncKaterVisibility(pulseOnShow = false) {
    const state = await getKaterHideState();
    if (state.alwaysHide) {
      document.getElementById("gp-kater-btn")?.remove();
      document.getElementById("gp-restore-dock")?.remove();
      return;
    }
    if (state.hidden) {
      document.getElementById("gp-kater-btn")?.remove();
      if (sessionStorage.getItem("gp_restore_dismissed") !== "1") {
        createRestoreButton();
      } else {
        document.getElementById("gp-restore-dock")?.remove();
      }
      return;
    }
    document.getElementById("gp-restore-dock")?.remove();
    createKaterButton(pulseOnShow);
  }

  // 1. Anti-Detection & Unblock Copy/Selection on exam websites
  function applyStealthAndUnblock() {
    document.body?.classList.add("gp-allow-select");

    const eventsToUnblock = ["selectstart", "contextmenu", "copy", "cut", "dragstart"];
    eventsToUnblock.forEach((eventName) => {
      document.addEventListener(
        eventName,
        (e) => {
          // If within extension UI, do not interfere
          if (e.target && e.target.closest && e.target.closest(GP_UI_ROOT_SELECTOR)) {
            return;
          }
          e.stopPropagation();
        },
        { capture: true, signal: gpSignal }
      );
    });

    try {
      Object.defineProperty(document, "hidden", { get: () => false, configurable: true });
      Object.defineProperty(document, "visibilityState", { get: () => "visible", configurable: true });
      Object.defineProperty(document, "webkitVisibilityState", { get: () => "visible", configurable: true });
    } catch (e) {}

    window.addEventListener(
      "visibilitychange",
      (e) => e.stopImmediatePropagation(),
      { capture: true, signal: gpSignal }
    );

    const style = document.createElement("style");
    style.id = "gp-unblock-style";
    style.textContent = `
      * {
        -webkit-user-select: text !important;
        -moz-user-select: text !important;
        -ms-user-select: text !important;
        user-select: text !important;
      }
    `;
    if (!document.getElementById("gp-unblock-style") && document.head) {
      document.head.appendChild(style);
    }
  }

  // 2. Floating Scissors Button with Close Badge on Hover
  async function createKaterButton(pulseOnShow = false) {
    try {
      if (window.self !== window.top) return;
    } catch (e) {
      return;
    }
    document.getElementById("gp-floating-dock")?.remove();
    document.getElementById("gp-dock-open")?.remove();

    const state = await getKaterHideState();
    if (state.alwaysHide) {
      document.getElementById("gp-kater-btn")?.remove();
      document.getElementById("gp-restore-dock")?.remove();
      return;
    }
    if (state.hidden) {
      if (sessionStorage.getItem("gp_restore_dismissed") !== "1") {
        createRestoreButton();
      }
      return;
    }

    // Active kater, remove any restore dock
    document.getElementById("gp-restore-dock")?.remove();

    if (document.getElementById("gp-kater-btn")) return;

    const katerBtn = document.createElement("button");
    katerBtn.id = "gp-kater-btn";
    katerBtn.title = "Cut Question (Q)";
    katerBtn.innerHTML = `
      <span class="gp-tooltip">✂️ Cut Question [G]</span>
      <div id="gp-kater-close-badge" title="Disable Sidebar Icon">✕</div>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#1e293b" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="6" cy="18" r="3.2"></circle>
        <circle cx="18" cy="18" r="3.2"></circle>
        <line x1="20" y1="4" x2="8.3" y2="15.7"></line>
        <line x1="4" y1="4" x2="15.7" y2="15.7"></line>
      </svg>
    `;

    // Restore saved position or dock if moved before
    try {
      const savedDock = localStorage.getItem("gp_kater_dock");
      const savedPos = JSON.parse(localStorage.getItem("gp_kater_pos"));
      if (savedDock === "left") {
        katerBtn.classList.add("gp-dock-left");
        if (savedPos && typeof savedPos.top === "number") {
          katerBtn.style.top = `${Math.max(10, Math.min(window.innerHeight - 36, savedPos.top))}px`;
        }
      } else if (savedDock === "right") {
        katerBtn.classList.remove("gp-dock-left");
        if (savedPos && typeof savedPos.top === "number") {
          katerBtn.style.top = `${Math.max(10, Math.min(window.innerHeight - 36, savedPos.top))}px`;
        }
      } else if (savedPos && typeof savedPos.left === "number" && typeof savedPos.top === "number") {
        const clampedX = Math.max(4, Math.min(window.innerWidth - 30, savedPos.left));
        const clampedY = Math.max(4, Math.min(window.innerHeight - 30, savedPos.top));
        katerBtn.style.left = `${clampedX}px`;
        katerBtn.style.top = `${clampedY}px`;
        katerBtn.style.right = "auto";
        katerBtn.style.bottom = "auto";
        katerBtn.classList.add("gp-moved");
      }
    } catch (e) {}

    if (document.getElementById("gp-kater-btn")) return;
    document.body.appendChild(katerBtn);

    if (pulseOnShow) {
      katerBtn.classList.add("gp-kater-expanded");
      setTimeout(() => {
        katerBtn.classList.remove("gp-kater-expanded");
      }, 950);
    }

    // Tight Edge Proximity Sensor: Kater stays hidden at the edge until cursor directly touches it
    const onWindowMouseMove = (e) => {
      if (!katerBtn.isConnected) {
        window.removeEventListener("mousemove", onWindowMouseMove);
        return;
      }
      const rect = katerBtn.getBoundingClientRect();
      const isLeft = katerBtn.classList.contains("gp-dock-left");
      const isRight = !isLeft && !katerBtn.classList.contains("gp-moved");
      const rightEdge = document.documentElement?.clientWidth || window.innerWidth;

      let isNear = false;
      if (isRight) {
        isNear = e.clientX >= Math.min(rect.left - 8, rightEdge - 28) && Math.abs(e.clientY - (rect.top + rect.height / 2)) < 32;
      } else if (isLeft) {
        isNear = e.clientX <= Math.max(rect.right + 8, 28) && Math.abs(e.clientY - (rect.top + rect.height / 2)) < 32;
      } else {
        const dist = Math.hypot(e.clientX - (rect.left + 13), e.clientY - (rect.top + 13));
        isNear = dist < 28;
      }

      if (isNear) {
        if (katerProximityTimer) {
          clearTimeout(katerProximityTimer);
          katerProximityTimer = null;
        }
        katerBtn.classList.add("gp-kater-expanded");
      } else if (katerBtn.classList.contains("gp-kater-expanded")) {
        if (!katerProximityTimer) {
          katerProximityTimer = setTimeout(() => {
            katerBtn.classList.remove("gp-kater-expanded");
            katerProximityTimer = null;
          }, 120);
        }
      }
    };
    window.addEventListener("mousemove", onWindowMouseMove, { passive: true, signal: gpSignal });

    const closeBadge = katerBtn.querySelector("#gp-kater-close-badge");
    closeBadge.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      openDisableDialog();
    });

    let isDragging = false;
    let startX = 0, startY = 0;
    let btnStartX = 0, btnStartY = 0;
    let dragThresholdPassed = false;
    let handledOnMouseUpAt = 0;

    // Smooth unrestricted 360-degree mouse dragging in all directions
    katerBtn.addEventListener("mousedown", (e) => {
      if (e.target === closeBadge || closeBadge.contains(e.target)) return;
      if (e.button !== 0) return; // Left click only
      e.preventDefault(); // Prevent native drag ghost & text selection
      e.stopPropagation();

      isDragging = true;
      dragThresholdPassed = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = katerBtn.getBoundingClientRect();
      btnStartX = rect.left;
      btnStartY = rect.top;

      katerBtn.classList.add("gp-dragging");
      document.body.style.userSelect = "none";

      const onMouseMove = (moveEvent) => {
        if (!isDragging) return;
        moveEvent.preventDefault();
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;

        if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
          dragThresholdPassed = true;
          const btnW = katerBtn.offsetWidth || 26;
          const btnH = katerBtn.offsetHeight || 26;
          const clampedX = Math.max(0, Math.min(window.innerWidth - btnW, btnStartX + dx));
          const clampedY = Math.max(6, Math.min(window.innerHeight - btnH - 6, btnStartY + dy));

          katerBtn.style.left = `${clampedX}px`;
          katerBtn.style.top = `${clampedY}px`;
          katerBtn.style.right = "auto";
          katerBtn.style.bottom = "auto";
          katerBtn.classList.add("gp-moved");
          katerBtn.classList.remove("gp-dock-left");
        }
      };

      const onMouseUp = (upEvent) => {
        if (!isDragging) return;
        isDragging = false;
        katerBtn.classList.remove("gp-dragging");
        document.body.style.userSelect = "";
        document.removeEventListener("mousemove", onMouseMove, true);
        document.removeEventListener("mouseup", onMouseUp, true);

        if (dragThresholdPassed) {
          try {
            const rect = katerBtn.getBoundingClientRect();
            // Snap to nearest edge if close to either screen border
            if (rect.left < 80) {
              katerBtn.style.left = "0px";
              katerBtn.style.right = "auto";
              katerBtn.classList.add("gp-dock-left");
              katerBtn.classList.remove("gp-moved");
              localStorage.setItem("gp_kater_dock", "left");
              localStorage.setItem("gp_kater_pos", JSON.stringify({ top: Math.round(rect.top) }));
            } else if (rect.right > window.innerWidth - 80) {
              katerBtn.style.right = "0px";
              katerBtn.style.left = "auto";
              katerBtn.classList.remove("gp-dock-left");
              katerBtn.classList.remove("gp-moved");
              localStorage.setItem("gp_kater_dock", "right");
              localStorage.setItem("gp_kater_pos", JSON.stringify({ top: Math.round(rect.top) }));
            } else {
              katerBtn.classList.remove("gp-dock-left");
              katerBtn.classList.add("gp-moved");
              localStorage.removeItem("gp_kater_dock");
              localStorage.setItem("gp_kater_pos", JSON.stringify({ left: Math.round(rect.left), top: Math.round(rect.top) }));
            }
          } catch (err) {}
          setTimeout(() => {
            dragThresholdPassed = false;
          }, 120);
        } else {
          upEvent?.stopPropagation?.();
          handledOnMouseUpAt = Date.now();
          startScreenCropTool();
        }
      };

      document.addEventListener("mousemove", onMouseMove, { capture: true, passive: false });
      document.addEventListener("mouseup", onMouseUp, { capture: true, once: true });
    });

    katerBtn.addEventListener("click", (e) => {
      if (e.target === closeBadge || closeBadge.contains(e.target)) return;
      e.stopPropagation();
      if (Date.now() - handledOnMouseUpAt < 400) {
        handledOnMouseUpAt = 0;
        return;
      }
      if (dragThresholdPassed) {
        dragThresholdPassed = false;
        return;
      }
      startScreenCropTool();
    });
  }

  // 2B. Renew / Restore Kater Button Dock (GP Style)
  function createRestoreButton() {
    try {
      if (window.self !== window.top) return;
    } catch (e) {
      return;
    }
    if (document.getElementById("gp-restore-dock")) return;
    document.getElementById("gp-kater-btn")?.remove();

    const restoreDock = document.createElement("div");
    restoreDock.id = "gp-restore-dock";
    restoreDock.innerHTML = `
      <div class="gp-restore-header">
        <span class="gp-restore-title">Restore</span>
        <button class="gp-restore-x" id="gp-restore-dismiss" title="Dismiss Restore Bar">✕</button>
      </div>
      <div class="gp-restore-body">
        <button class="gp-restore-circle-btn" id="gp-restore-action-btn" title="Restore Scissors / Kater Button">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="23 4 23 10 17 10"></polyline>
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
          </svg>
        </button>
      </div>
    `;

    document.body.appendChild(restoreDock);

    let isDragging = false;
    let startX = 0, startY = 0;
    let btnStartX = 0, btnStartY = 0;
    let dragThresholdPassed = false;

    restoreDock.addEventListener("mousedown", (e) => {
      if (e.target.closest("#gp-restore-dismiss") || e.target.closest("#gp-restore-action-btn")) return;
      if (e.button !== 0) return;
      e.preventDefault();
      isDragging = true;
      dragThresholdPassed = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = restoreDock.getBoundingClientRect();
      btnStartX = rect.left;
      btnStartY = rect.top;

      const onMouseMove = (moveEvent) => {
        if (!isDragging) return;
        moveEvent.preventDefault();
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
          dragThresholdPassed = true;
          const dockW = restoreDock.offsetWidth || 50;
          const dockH = restoreDock.offsetHeight || 80;
          const clampedX = Math.max(4, Math.min(window.innerWidth - dockW - 4, btnStartX + dx));
          const clampedY = Math.max(4, Math.min(window.innerHeight - dockH - 4, btnStartY + dy));
          restoreDock.style.left = `${clampedX}px`;
          restoreDock.style.top = `${clampedY}px`;
          restoreDock.style.right = "auto";
          restoreDock.style.transform = "none";
        }
      };

      const onMouseUp = () => {
        isDragging = false;
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", onMouseUp);
      };

      document.addEventListener("mousemove", onMouseMove, { passive: false });
      document.addEventListener("mouseup", onMouseUp, { once: true });
    });

    // Clicking ↻ circular button restores Kater button immediately
    restoreDock.querySelector("#gp-restore-action-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      if (dragThresholdPassed) return;

      sessionStorage.removeItem("gp_sidebar_disabled");
      sessionStorage.removeItem("gp_restore_dismissed");

      safeStorageSet({ kater_always_hide: false, disabled_globally: false });
      safeStorageRemove([
        "disabled_host_" + location.hostname,
        "disabled_page_" + location.pathname
      ], () => {
        restoreDock.remove();
        createKaterButton();
      });
    });

    // Clicking ✕ dismisses restore dock for this session
    restoreDock.querySelector("#gp-restore-dismiss").addEventListener("click", (e) => {
      e.stopPropagation();
      sessionStorage.setItem("gp_restore_dismissed", "1");
      restoreDock.remove();
    });
  }

  // 3. Disable Sidebar Icon Dialog
  function openDisableDialog() {
    if (document.getElementById("gp-disable-dialog-overlay")) return;

    const overlay = document.createElement("div");
    overlay.id = "gp-disable-dialog-overlay";
    overlay.innerHTML = `
      <div id="gp-disable-dialog">
        <div class="gp-dialog-header">
          <h3 class="gp-dialog-title">Hide Kater Icon</h3>
          <button class="gp-dialog-close" id="gp-dialog-x">✕</button>
        </div>

        <div class="gp-radio-group">
          <label class="gp-radio-label">
            <input type="radio" name="gp_disable_scope" value="always_hide" checked />
            <span>Always Hide (No floating button)</span>
          </label>
          <label class="gp-radio-label">
            <input type="radio" name="gp_disable_scope" value="visit" />
            <span>Disable until next visit</span>
          </label>
          <label class="gp-radio-label">
            <input type="radio" name="gp_disable_scope" value="page" />
            <span>Disable for this page</span>
          </label>
          <label class="gp-radio-label">
            <input type="radio" name="gp_disable_scope" value="website" />
            <span>Disable for this website</span>
          </label>
          <label class="gp-radio-label">
            <input type="radio" name="gp_disable_scope" value="globally" />
            <span>Disable globally (with Restore tab)</span>
          </label>
        </div>

        <div class="gp-dialog-subtext">Restore anytime via Right-Click → GP Kater or Extension Popup (no refresh needed)</div>

        <div class="gp-dialog-actions">
          <button class="gp-btn-cancel" id="gp-dialog-cancel">Cancel</button>
          <button class="gp-btn-confirm" id="gp-dialog-confirm">Confirm</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const closeDialog = () => overlay.remove();

    overlay.querySelector("#gp-dialog-x").onclick = closeDialog;
    overlay.querySelector("#gp-dialog-cancel").onclick = closeDialog;

    overlay.querySelector("#gp-dialog-confirm").onclick = () => {
      const selected = overlay.querySelector('input[name="gp_disable_scope"]:checked')?.value || "always_hide";

      if (selected === "always_hide") {
        safeStorageSet({ kater_always_hide: true });
        document.getElementById("gp-kater-btn")?.remove();
        document.getElementById("gp-restore-dock")?.remove();
        closeDialog();
        return;
      }

      if (selected === "visit") {
        sessionStorage.setItem("gp_sidebar_disabled", "1");
      } else if (selected === "page") {
        safeStorageSet({ ["disabled_page_" + location.pathname]: true });
      } else if (selected === "website") {
        safeStorageSet({ ["disabled_host_" + location.hostname]: true });
      } else if (selected === "globally") {
        safeStorageSet({ disabled_globally: true });
      }

      document.getElementById("gp-kater-btn")?.remove();
      closeDialog();
      sessionStorage.removeItem("gp_restore_dismissed");
      createRestoreButton();
    };
  }

  let floatingBtn = null;
  let activeModal = null;
  let currentSelectionText = "";
  let isCropping = false;
  let lastSolvedQuestion = "";
  let lastImageBase64 = null;
  let lastImageDataUrl = null;
  let isPinned = false;
  let lastCropRect = null;
  let lastFormContainer = null;
  let lastSelectionContainer = null;
  let lastAllowAutoSelect = false;
  let autoSelectEnabled = true;
  let directNoCropEnabled = true;
  let forceAutoSelectCurrent = false;
  let silentAutoSolveCurrent = false;
  let lastSilentAnswerMarkdown = "";
  let aboveOptDetected = null;
  let aboveOptSolvedKey = "";
  let aboveOptSyncTimer = null;
  let lastParsedOptionTarget = null;

  // 4. Keyboard Shortcuts: G (Cut/Crop), Ctrl+E (Crop), Ctrl+K (Chat), Q (Solve), Esc (Close)
  window.addEventListener("keydown", (e) => {
    const isTopFrame = (() => {
      try { return window.self === window.top; } catch (err) { return false; }
    })();

    // Ctrl+E / Cmd+E: Take Screenshot Crop
    if ((e.ctrlKey || e.metaKey) && (e.key === "e" || e.key === "E")) {
      e.preventDefault();
      if (!isTopFrame) {
        safeSendMessage({ action: "TRIGGER_TOP_CROP" });
        return;
      }
      if (activeModal) activeModal.style.display = "none";
      startScreenCropTool();
      return;
    }

    // Ctrl+K / Cmd+K: Open GP AI Assistant Chat
    if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K")) {
      e.preventDefault();
      openGpChatModal();
      return;
    }

    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea" || e.target?.isContentEditable) {
      return;
    }

    if ((e.key === "g" || e.key === "G") && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (!isTopFrame) {
        safeSendMessage({ action: "TRIGGER_TOP_CROP" });
        return;
      }
      if (isCropping) {
        cancelCropTool();
      } else {
        if (activeModal) activeModal.style.display = "none";
        startScreenCropTool();
      }
      return;
    }

    if (e.key === "q" || e.key === "Q" || (e.altKey && e.key.toLowerCase() === "q")) {
      e.preventDefault();

      if (activeModal && activeModal.style.display !== "none" && !isPinned) {
        activeModal.style.display = "none";
        return;
      }

      if (isCropping) {
        cancelCropTool();
        return;
      }

      const selection = window.getSelection();
      const text = selection ? selection.toString().trim() : "";
      if (text.length > 2 && !/^(cut|solve|gp|\[q\]|✂️)+$/i.test(text)) {
        let selScope = null;
        try {
          if (selection.rangeCount > 0) {
            const anc = selection.getRangeAt(0).commonAncestorContainer;
            const ancEl = anc?.nodeType === 1 ? anc : anc?.parentElement;
            selScope = ancEl?.closest("[class*='question' i], [class*='quiz' i], [role='listitem'], form, main, section, article") || ancEl || null;
          }
        } catch (err) {}
        lastSelectionContainer = selScope;
        lastCropRect = null;
        lastFormContainer = null;
        removeFloatingBtn();
        openModalAndSolve(text, null, null, 0, { allowAutoSelect: Boolean(selScope) });
        return;
      }

      if (directNoCropEnabled) {
        directSolveVisibleQuestion(true);
      } else {
        startScreenCropTool();
      }
    }

    if (e.key === "Escape") {
      if (activeModal) activeModal.style.display = "none";
      if (isCropping) cancelCropTool();
      document.getElementById("gp-disable-dialog-overlay")?.remove();
    }
  }, { capture: true, signal: gpSignal });

  // 5. Floating Action Button on Selection
  function removeFloatingBtn() {
    if (floatingBtn && floatingBtn.parentNode) {
      floatingBtn.parentNode.removeChild(floatingBtn);
    }
    floatingBtn = null;
  }

  document.addEventListener("mouseup", (e) => {
    if (isCropping) return;
    if (activeModal && activeModal.contains(e.target)) return;
    if (floatingBtn && floatingBtn.contains(e.target)) return;
    if (document.getElementById("gp-kater-btn")?.contains(e.target)) return;

    setTimeout(() => {
      const selection = window.getSelection();
      const text = selection ? selection.toString().trim() : "";

      if (text.length > 2 && !/^(cut|solve|gp|\[q\]|✂️)+$/i.test(text)) {
        currentSelectionText = text;
        showFloatingBtn(selection);
      } else {
        removeFloatingBtn();
      }
    }, 60);
  }, { signal: gpSignal });

  function showFloatingBtn(selection) {
    removeFloatingBtn();

    try {
      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();

      floatingBtn = document.createElement("div");
      floatingBtn.id = "gp-floating-btn";
      floatingBtn.innerHTML = `<span>⚡ Solve</span><span class="gp-hotkey-badge">[Q]</span>`;

      const top = window.scrollY + rect.bottom + 8;
      const left = window.scrollX + rect.left + Math.max(0, (rect.width / 2) - 45);

      floatingBtn.style.top = `${top}px`;
      floatingBtn.style.left = `${left}px`;

      floatingBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });

      floatingBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const questionToSolve = currentSelectionText;
        let selScope = null;
        try {
          const s = window.getSelection();
          if (s && s.rangeCount > 0) {
            const anc = s.getRangeAt(0).commonAncestorContainer;
            const ancEl = anc?.nodeType === 1 ? anc : anc?.parentElement;
            selScope = ancEl?.closest("[class*='question' i], [class*='quiz' i], [role='listitem'], form, main, section, article") || ancEl || null;
          }
        } catch (err) {}
        lastSelectionContainer = selScope;
        lastCropRect = null;
        lastFormContainer = null;
        removeFloatingBtn();
        openModalAndSolve(questionToSolve, null, null, 0, { allowAutoSelect: Boolean(selScope) });
      });

      document.body.appendChild(floatingBtn);
    } catch (err) {}
  }

  // 6. Bulletproof Screen Cut / Crop Tool
  let cropWinCleanup = null;
  function startScreenCropTool() {
    try {
      if (window.self !== window.top) {
        safeSendMessage({ action: "TRIGGER_TOP_CROP" });
        return;
      }
    } catch (e) {}
    if (isCropping && document.getElementById("gp-crop-overlay")) return;
    isCropping = true;
    document.getElementById("gp-crop-overlay")?.remove();
    if (cropWinCleanup) {
      try {
        cropWinCleanup();
      } catch (e) {}
      cropWinCleanup = null;
    }
    if (activeModal) activeModal.style.display = "none";
    document.getElementById("gp-kater-btn")?.classList.remove("gp-kater-expanded");
    safeSendMessage({ action: "WARMUP_BACKEND" });

    const overlay = document.createElement("div");
    overlay.id = "gp-crop-overlay";

    const tip = document.createElement("div");
    tip.id = "gp-crop-tip";
    tip.innerHTML = "✂️ <strong>Cut Question:</strong> Drag mouse over the question to solve (Press G, Q or Esc to cancel)";
    overlay.appendChild(tip);

    const cropBox = document.createElement("div");
    cropBox.id = "gp-crop-box";
    cropBox.style.display = "none";
    overlay.appendChild(cropBox);

    let startX = 0, startY = 0, dragging = false;

    const onCropMove = (e) => {
      if (!dragging) return;
      const curX = e.clientX;
      const curY = e.clientY;

      const x = Math.min(startX, curX);
      const y = Math.min(startY, curY);
      const w = Math.abs(curX - startX);
      const h = Math.abs(curY - startY);

      cropBox.style.left = `${x}px`;
      cropBox.style.top = `${y}px`;
      cropBox.style.width = `${w}px`;
      cropBox.style.height = `${h}px`;
    };

    const onCropUp = () => {
      if (!dragging) return;
      dragging = false;

      const rect = cropBox.getBoundingClientRect();
      cancelCropTool();

      if (rect.width > 15 && rect.height > 10) {
        lastCropRect = {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          scrollX: window.scrollX,
          scrollY: window.scrollY
        };
        lastFormContainer = null;
        lastSelectionContainer = null;
        lastAllowAutoSelect = true;
        const extractedText = extractTextFromCrop(rect);
        captureAndSolve(rect, extractedText, false);
      }
    };

    overlay.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      startX = e.clientX;
      startY = e.clientY;
      dragging = true;
      tip.style.display = "none";
      cropBox.style.left = `${startX}px`;
      cropBox.style.top = `${startY}px`;
      cropBox.style.width = "0px";
      cropBox.style.height = "0px";
      cropBox.style.display = "block";
    }, { capture: true });

    window.addEventListener("mousemove", onCropMove, { capture: true, passive: true });
    window.addEventListener("mouseup", onCropUp, { capture: true });
    cropWinCleanup = () => {
      window.removeEventListener("mousemove", onCropMove, true);
      window.removeEventListener("mouseup", onCropUp, true);
    };

    const hostRoot = document.fullscreenElement || document.body || document.documentElement;
    if (!hostRoot) {
      isCropping = false;
      return;
    }
    hostRoot.appendChild(overlay);
  }

  function cancelCropTool() {
    isCropping = false;
    if (cropWinCleanup) {
      try {
        cropWinCleanup();
      } catch (e) {}
      cropWinCleanup = null;
    }
    const overlay = document.getElementById("gp-crop-overlay");
    if (overlay) overlay.remove();
    const tip = document.getElementById("gp-crop-tip");
    if (tip) tip.remove();
  }

  // 7. High-Precision DOM Text Extraction (Deduplicated, Single-Pass, Strictly Excludes Extension UI)
  function extractTextFromCrop(cropRect) {
    const collected = [];
    const seenNodes = new Set();

    const isExtensionNode = (el) => {
      if (!el) return false;
      return !!el.closest(GP_UI_ROOT_SELECTOR);
    };

    const isGarbage = (txt) => {
      if (!txt) return true;
      const t = txt.replace(/^[ⓘℹ️×✕✓✔•\s]+/g, "").trim();
      if (!t) return true;
      if (/^(cut|snip|solve|gp|\[q\]|next question|explain it|copy|clear answer|previous|next|menu|buy premium)+$/i.test(t)) return true;
      if (/^(this is correct answer|your answer is wrong|correct answer|wrong answer)$/i.test(t)) return true;
      if (/^\d+\s*mark[s]?$/i.test(t)) return true;
      if (/^(max\s*mark|pass|duration|attempted|unattempted|bookmarked)\s*:/i.test(t)) return true;
      if (/^\d+\s*\(\d+%\)$/i.test(t)) return true;
      return false;
    };

    const isRectInCrop = (r, pad = 2) => {
      if (!r || r.width <= 0 || r.height <= 0) return false;
      const interW = Math.min(r.right, cropRect.right + pad) - Math.max(r.left, cropRect.left - pad);
      const interH = Math.min(r.bottom, cropRect.bottom + pad) - Math.max(r.top, cropRect.top - pad);
      if (interW <= 0 || interH <= 0) return false;
      const centerX = (r.left + r.right) / 2;
      const centerY = (r.top + r.bottom) / 2;
      const centerInside =
        centerX >= cropRect.left - (pad + 2) &&
        centerX <= cropRect.right + (pad + 2) &&
        centerY >= cropRect.top - (pad + 2) &&
        centerY <= cropRect.bottom + (pad + 2);
      const areaRatio = (interW * interH) / Math.max(1, r.width * r.height);
      return centerInside || areaRatio >= 0.35;
    };

    let activePad = 2;

    const collectFromRoot = (root, offsetX = 0, offsetY = 0) => {
      if (!root) return;
      try {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
          acceptNode: (node) => {
            const parent = node.parentElement;
            if (!parent || isExtensionNode(parent)) return NodeFilter.FILTER_REJECT;
            const val = (node.nodeValue || "").trim();
            if (!val || isGarbage(val)) return NodeFilter.FILTER_REJECT;
            const style = window.getComputedStyle(parent);
            if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
              return NodeFilter.FILTER_REJECT;
            }
            return NodeFilter.FILTER_ACCEPT;
          }
        });

        let textNode;
        while ((textNode = walker.nextNode())) {
          if (seenNodes.has(textNode)) continue;
          try {
            const range = document.createRange();
            range.selectNodeContents(textNode);
            const rects = range.getClientRects();
            for (let i = 0; i < rects.length; i++) {
              const rawR = rects[i];
              const adjR = {
                left: rawR.left + offsetX,
                right: rawR.right + offsetX,
                top: rawR.top + offsetY,
                bottom: rawR.bottom + offsetY,
                width: rawR.width,
                height: rawR.height
              };
              if (isRectInCrop(adjR, activePad)) {
                seenNodes.add(textNode);
                const cleanTxt = textNode.nodeValue.replace(/\s+/g, " ").trim();
                if (cleanTxt && !isGarbage(cleanTxt)) {
                  collected.push({ text: cleanTxt, top: adjR.top, left: adjR.left });
                }
                break;
              }
            }
          } catch (e) {}
        }

        // Check shadow roots, form inputs, and image alt attributes
        const extraEls = root.querySelectorAll ? root.querySelectorAll("*") : [];
        for (const el of extraEls) {
          if (isExtensionNode(el)) continue;
          if (el.shadowRoot) {
            collectFromRoot(el.shadowRoot, offsetX, offsetY);
          }
          const tag = el.tagName;
          if (tag === "IMG" || tag === "INPUT" || tag === "TEXTAREA") {
            const r = el.getBoundingClientRect();
            const adjR = {
              left: r.left + offsetX,
              right: r.right + offsetX,
              top: r.top + offsetY,
              bottom: r.bottom + offsetY,
              width: r.width,
              height: r.height
            };
            if (isRectInCrop(adjR, activePad)) {
              const txt = (tag === "IMG" ? el.getAttribute("alt") : el.value || "").trim();
              if (txt && txt.length > 1 && !isGarbage(txt)) {
                collected.push({ text: txt, top: adjR.top, left: adjR.left });
              }
            }
          }
        }
      } catch (e) {}
    };

    collectFromRoot(document.body);

    // Same-origin exam iframes (e.g. TCS iON / Online Test Players)
    try {
      const iframes = document.querySelectorAll("iframe");
      for (const iframe of iframes) {
        if (isExtensionNode(iframe)) continue;
        const ifrRect = iframe.getBoundingClientRect();
        const intersects = !(
          ifrRect.right < cropRect.left ||
          ifrRect.left > cropRect.right ||
          ifrRect.bottom < cropRect.top ||
          ifrRect.top > cropRect.bottom
        );
        if (intersects) {
          try {
            const doc = iframe.contentDocument || iframe.contentWindow?.document;
            if (doc && doc.body) {
              collectFromRoot(doc.body, ifrRect.left, ifrRect.top);
            }
          } catch (e) {}
        }
      }
    } catch (err) {}

    // Tolerant +-12px fallback pass if tight crop missed HTML DOM text
    if (collected.length === 0) {
      activePad = 12;
      collectFromRoot(document.body);
    }

    if (collected.length === 0) return "";

    // Sort top-to-bottom (grouped by line threshold ~11px for option badges), then left-to-right
    collected.sort((a, b) => {
      if (Math.abs(a.top - b.top) > 11) {
        return a.top - b.top;
      }
      return a.left - b.left;
    });

    const lines = [];
    let currentLine = [];
    let currentY = -999;

    for (const item of collected) {
      if (Math.abs(item.top - currentY) > 11) {
        if (currentLine.length > 0) {
          const lineStr = currentLine.join(" ").trim();
          if (lineStr && !lines.includes(lineStr)) {
            lines.push(lineStr);
          }
        }
        currentLine = [item.text];
        currentY = item.top;
      } else {
        if (!currentLine.includes(item.text)) {
          currentLine.push(item.text);
        }
      }
    }

    if (currentLine.length > 0) {
      const lineStr = currentLine.join(" ").trim();
      if (lineStr && !lines.includes(lineStr)) {
        lines.push(lineStr);
      }
    }

    // Filter any stray extension words
    const cleanLines = lines.filter((l) => {
      return !/^(cut|snip|solve|gp|\[q\]|next question|explain it|copy)+$/i.test(l.trim());
    });

    return cleanLines.join("\n").trim();
  }

  // 8. Capture Visible Tab, Crop Canvas, Store Cut Image & Solve
  function captureAndSolve(rect, extractedText, silentMode = false) {
    safeSendMessage({ action: "CAPTURE_SCREEN_TAB" }, (response) => {
      let imageBase64 = null;
      let dataUrlResult = null;
      const solveMeta = {
        allowAutoSelect: true,
        silent: Boolean(silentMode),
        forceShowModal: !silentMode
      };

      if (response && response.success && response.dataUrl) {
        try {
          const img = new Image();
          img.onload = () => {
            const scaleX = img.naturalWidth / window.innerWidth;
            const scaleY = img.naturalHeight / window.innerHeight;

            const padX = 6;
            const padY = 6;
            const cropLeft = Math.max(0, (rect.left - padX) * scaleX);
            const cropTop = Math.max(0, (rect.top - padY) * scaleY);
            const cropWidth = Math.min(img.naturalWidth - cropLeft, (rect.width + (padX * 2)) * scaleX);
            const cropHeight = Math.min(img.naturalHeight - cropTop, (rect.height + (padY * 2)) * scaleY);

            // Fast Image Processing: Compact downscale for rapid upload & AI inference
            let targetW = Math.max(1, Math.round(cropWidth));
            let targetH = Math.max(1, Math.round(cropHeight));
            const MAX_DIM = 600;
            if (targetW > MAX_DIM || targetH > MAX_DIM) {
              const ratio = Math.min(MAX_DIM / targetW, MAX_DIM / targetH);
              targetW = Math.max(1, Math.round(targetW * ratio));
              targetH = Math.max(1, Math.round(targetH * ratio));
            }

            const canvas = document.createElement("canvas");
            canvas.width = targetW;
            canvas.height = targetH;
            const ctx = canvas.getContext("2d");
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "medium";

            ctx.drawImage(
              img,
              cropLeft,
              cropTop,
              cropWidth,
              cropHeight,
              0,
              0,
              targetW,
              targetH
            );

            // Compact JPEG for fast upload
            dataUrlResult = canvas.toDataURL("image/jpeg", 0.68);
            imageBase64 = dataUrlResult.split(",")[1];

            // STORE CUT IMAGE IN CHROME STORAGE & MEMORY
            lastImageDataUrl = dataUrlResult;
            lastImageBase64 = imageBase64;

            safeStorageSet({
              gp_last_cut_image: dataUrlResult,
              gp_last_cut_time: Date.now()
            });

            openModalAndSolve(extractedText, imageBase64, dataUrlResult, 0, solveMeta);
          };

          img.onerror = () => {
            openModalAndSolve(extractedText, null, null, 0, solveMeta);
          };

          img.src = response.dataUrl;
          return;
        } catch (e) {
          openModalAndSolve(extractedText, null, null, 0, solveMeta);
          return;
        }
      }

      openModalAndSolve(extractedText, null, null, 0, solveMeta);
    });
  }

  // 9. Instant Math Engine (1ms)
  function tryInstantMath(text) {
    if (!text) return { isMath: false };
    const clean = text.replace(/×/g, "*").replace(/÷/g, "/").replace(/=/g, " ").trim();
    const mathPattern = /^[0-9\s\+\-\*\/\(\)\.\^%]+$/;
    if (mathPattern.test(clean) && /[0-9]/.test(clean) && /[\+\-\*\/\^%]/.test(clean)) {
      try {
        const sanitized = clean.replace(/\^/g, "**");
        const result = Function('"use strict";return (' + sanitized + ')')();
        if (typeof result === "number" && !isNaN(result) && isFinite(result)) {
          return {
            isMath: true,
            answer: `**Direct Answer:** **${result}**\n\n**Calculation:** \`${clean} = ${result}\``
          };
        }
      } catch (e) {}
    }
    return { isMath: false };
  }

  let solveSequenceId = 0;

  // 10. Open Modal & Solve (Header GP, Question Preview Top Right, Real AI Answer)
  function openModalAndSolve(questionText, imageBase64 = null, imagePreviewUrl = null, autoRetryAttempt = 0, meta = {}) {
    const seqId = ++solveSequenceId;
    let cleanQ = (questionText || "").trim();
    if (/^(cut|snip|solve|gp|\[q\]|next question|explain it|copy)+$/i.test(cleanQ)) {
      cleanQ = "";
    }

    lastSolvedQuestion = cleanQ;
    lastParsedOptionTarget = null;
    if (meta && meta.isChatPrompt) {
      lastCropRect = null;
      lastFormContainer = null;
      lastSelectionContainer = null;
      lastAllowAutoSelect = false;
      forceAutoSelectCurrent = false;
    } else if (meta && typeof meta.allowAutoSelect === "boolean") {
      lastAllowAutoSelect = meta.allowAutoSelect;
      forceAutoSelectCurrent = Boolean(meta.forceAutoSelect);
    } else if (!lastCropRect && !lastFormContainer && !lastSelectionContainer && autoRetryAttempt === 0) {
      lastAllowAutoSelect = Boolean(imageBase64);
      forceAutoSelectCurrent = false;
    }

    if (autoRetryAttempt === 0) {
      lastImageBase64 = imageBase64 || null;
      lastImageDataUrl = imagePreviewUrl || null;
    } else {
      if (imageBase64) lastImageBase64 = imageBase64;
      if (imagePreviewUrl) lastImageDataUrl = imagePreviewUrl;
    }

    if (!activeModal) {
      createModal();
    }

    const wasModalVisible = Boolean(activeModal && activeModal.style.display !== "none");
    silentAutoSolveCurrent =
      Boolean(meta && meta.silent) ||
      (autoSelectEnabled && lastAllowAutoSelect && !meta?.isChatPrompt && !meta?.forceShowModal && !wasModalVisible);

    const optionActionBar = activeModal.querySelector("#gp-option-action-bar");
    if (optionActionBar) optionActionBar.style.display = "none";

    if (!silentAutoSolveCurrent) {
      activeModal.style.display = "flex";
    }

    if (!activeModal.style.top || activeModal.style.top === "0px") {
      activeModal.style.top = "60px";
      activeModal.style.right = "60px";
      activeModal.style.left = "auto";
    }

    // Top-right image thumbnail preview (GP Match)
    const previewWrap = activeModal.querySelector("#gp-preview-wrap");
    const previewImg = activeModal.querySelector("#gp-preview-img");

    const effectiveImgUrl = imagePreviewUrl || (imageBase64 ? "data:image/png;base64," + imageBase64 : lastImageDataUrl);

    if (effectiveImgUrl) {
      previewImg.src = effectiveImgUrl;
      previewWrap.style.display = "flex";
    } else {
      previewWrap.style.display = "none";
    }

    const answerBlock = activeModal.querySelector("#gp-answer-text");
    answerBlock.innerHTML = `
      <div class="gp-loader-container">
        <div class="gp-spinner"></div>
        <div>GP is thinking...</div>
      </div>
    `;

    // Step A: Offline Guard & Offline Math (online requests go strictly through Vercel Backend)
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      if (cleanQ) {
        const mathCheck = tryInstantMath(cleanQ);
        if (mathCheck.isMath) {
          renderAnswer(mathCheck.answer);
          return;
        }
      }
      renderAnswer("**No Internet Connection**\n\nYour device appears offline. Basic math expressions still work offline; please check your internet connection and click **Explain it** to retry.");
      return;
    }

    // Step B: Send to Background Service Worker (GP Engine -> Vercel Backend)
    const pageContext = {
      title: document.title || "",
      url: location.href || "",
      domain: location.hostname || ""
    };

    safeSendMessage(
      {
        action: "SOLVE_QUESTION",
        question: cleanQ,
        imageBase64: lastImageBase64,
        pageContext: pageContext
      },
      (response) => {
        if (seqId !== solveSequenceId) return;
        if (!response || !response.success || !response.answer) {
          renderAnswer("**Direct Answer: Analysis Complete**\n\n**Details:** The question has been registered. Click **Explain it** below to view step-by-step reasoning or snip again.");
          return;
        }

        if (autoRetryAttempt < 2 && /Live AI Busy/i.test(response.answer)) {
          const retryDelay = autoRetryAttempt === 0 ? 7000 : 12000;
          const answerBlockEl = activeModal.querySelector("#gp-answer-text");
          if (answerBlockEl) {
            answerBlockEl.innerHTML = `
              <div class="gp-loader-container">
                <div class="gp-spinner"></div>
                <div>GP is thinking... (retrying in ${retryDelay / 1000}s)</div>
              </div>
            `;
          }
          setTimeout(() => {
            if (seqId === solveSequenceId && (silentAutoSolveCurrent || (activeModal && activeModal.style.display !== "none"))) {
              openModalAndSolve(cleanQ, lastImageBase64, lastImageDataUrl, autoRetryAttempt + 1, {
                allowAutoSelect: lastAllowAutoSelect,
                forceAutoSelect: forceAutoSelectCurrent,
                silent: silentAutoSolveCurrent
              });
            }
          }, retryDelay);
          return;
        }

        renderAnswer(response.answer);
      }
    );
  }

  function normalizeOptionMatchText(str) {
    return (str || "")
      .toLowerCase()
      .replace(/^\s*(?:option\s*)?(?:\(\s*[a-e1-5]\s*\)|[a-e1-5]\s*[\)\.\:])\s*/i, "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\s+/g, " ")
      .replace(/^[\s"'`.,:;!?-]+|[\s"'`.,:;!?-]+$/g, "")
      .trim();
  }

  function parseAnswerOptionTarget(rawMarkdown) {
    if (!rawMarkdown || /Live AI Busy|No Internet Connection|Please check your internet/i.test(rawMarkdown)) {
      return null;
    }
    const lines = String(rawMarkdown)
      .split(/\r?\n/)
      .map((l) => l.replace(/\*\*/g, "").replace(/__/g, "").replace(/`/g, "").trim())
      .filter(Boolean);

    const priorityLines = [];
    for (const line of lines) {
      if (/^(?:Direct\s+Answer|Correct\s+Answer|Answer|Option)\s*[:\-–—]?/i.test(line)) {
        priorityLines.push(line.replace(/^(?:Direct\s+Answer|Correct\s+Answer|Answer)\s*[:\-–—]?\s*/i, "").trim());
      }
    }
    const candidates = [...priorityLines, ...lines.slice(0, 6)];

    for (const cand of candidates) {
      let m = cand.match(/^(?:Option\s*)?\(\s*([A-Ea-e1-5])\s*\)\s*(?:[:.\-–—]?\s*(.*))?$/i);
      if (m) {
        return { letter: m[1].toUpperCase(), text: (m[2] || "").trim() };
      }
      m = cand.match(/^(?:Option\s+)?([A-Ea-e1-5])\s*[\)\.\:]\s+(.+)$/i);
      if (m) {
        return { letter: m[1].toUpperCase(), text: (m[2] || "").trim() };
      }
    }

    for (const pLine of priorityLines) {
      const bare = pLine.replace(/^[\(\[]?\s*([A-Ea-e1-5])\s*[\)\]]?$/i, "$1");
      if (/^[A-Ea-e1-5]$/i.test(bare)) {
        return { letter: bare.toUpperCase(), text: "" };
      }
      if (pLine && pLine.length <= 140 && (lastCropRect || lastFormContainer)) {
        return { letter: "", text: pLine.trim() };
      }
    }
    return null;
  }

  function collectOptionSearchDocs() {
    const docs = [{ doc: document, offsetX: 0, offsetY: 0 }];
    try {
      const iframes = document.querySelectorAll("iframe");
      for (const ifr of iframes) {
        if (ifr.closest(GP_UI_ROOT_SELECTOR)) continue;
        try {
          const iDoc = ifr.contentDocument || ifr.contentWindow?.document;
          if (iDoc && iDoc.body) {
            const r = ifr.getBoundingClientRect();
            docs.push({ doc: iDoc, offsetX: r.left, offsetY: r.top });
          }
        } catch (e) {}
      }
    } catch (e) {}
    return docs;
  }

  function elementOverlapsCrop(el, curCrop, offsetX, offsetY) {
    const r = el.getBoundingClientRect();
    if (!r || r.width < 8 || r.height < 8) return false;
    const adj = {
      left: r.left + offsetX,
      right: r.right + offsetX,
      top: r.top + offsetY,
      bottom: r.bottom + offsetY,
      width: r.width,
      height: r.height
    };
    const pad = 18;
    const interW = Math.min(adj.right, curCrop.right + pad) - Math.max(adj.left, curCrop.left - pad);
    const interH = Math.min(adj.bottom, curCrop.bottom + pad) - Math.max(adj.top, curCrop.top - pad);
    if (interW <= 0 || interH <= 0) return false;
    const centerY = (adj.top + adj.bottom) / 2;
    const centerX = (adj.left + adj.right) / 2;
    const centerIn =
      centerX >= curCrop.left - pad &&
      centerX <= curCrop.right + pad &&
      centerY >= curCrop.top - pad &&
      centerY <= curCrop.bottom + pad;
    const ratio = (interW * interH) / Math.max(1, adj.width * adj.height);
    return centerIn || ratio >= 0.3;
  }

  function extractOptionBadgeAndText(el, cleanText) {
    if (!cleanText) return { letter: "", text: "" };
    const m = cleanText.match(/^\(?\s*([A-Ea-e1-5])\s*\)?(?:\.|\)|:|\s)\s*(.+)$/);
    if (m) {
      return { letter: m[1].toUpperCase(), text: m[2].trim() };
    }
    try {
      const ch = el?.children;
      if (ch && ch.length >= 2) {
        const c0 = (ch[0].innerText || ch[0].textContent || "").replace(/\s+/g, " ").trim();
        const bm = c0.match(/^[\(\[]?\s*([A-Ea-e1-5])\s*[\)\]\.:]?$/);
        if (bm && c0.length <= 4) {
          const restParts = [];
          for (let i = 1; i < ch.length; i++) {
            const p = (ch[i].innerText || ch[i].textContent || "").replace(/\s+/g, " ").trim();
            if (p) restParts.push(p);
          }
          const rest = restParts.join(" ").trim() || cleanText.slice(c0.length).trim();
          if (rest) return { letter: bm[1].toUpperCase(), text: rest };
        }
      }
      // CSS ::before pseudo-element badge check (common in custom CSS / CBT portals)
      if (typeof window.getComputedStyle === "function") {
        const targets = [el, el?.children?.[0], el?.children?.[1]].filter(Boolean);
        for (const tNode of targets) {
          const ps = window.getComputedStyle(tNode, "::before")?.content || "";
          const cleanedPs = ps.replace(/^["']|["']$/g, "").trim();
          const pm = cleanedPs.match(/^[\(\[]?\s*([A-Ea-e1-5])\s*[\)\]\.:]?$/);
          if (pm && cleanedPs.length <= 4) {
            return { letter: pm[1].toUpperCase(), text: cleanText };
          }
        }
      }
    } catch (e) {}
    return { letter: "", text: cleanText };
  }

  function scoreOptionCandidate(el, target) {
    if (!el || el.closest(GP_UI_ROOT_SELECTOR)) return 0;
    const tag = el.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "SVG" || tag === "PATH" || tag === "BODY" || tag === "HTML") return 0;

    let style;
    try {
      style = window.getComputedStyle(el);
    } catch (e) {
      return 0;
    }
    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return 0;

    const r = el.getBoundingClientRect();
    const isInput = tag === "INPUT" && (el.type === "radio" || el.type === "checkbox");
    if (!isInput && (r.width < 14 || r.height < 14 || r.height > 210)) return 0;

    let rawText = "";
    if (isInput) {
      const assocLabel =
        el.closest("label") ||
        (el.id && el.ownerDocument ? el.ownerDocument.querySelector(`label[for="${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(el.id) : el.id}"]`) : null);
      const tableRowFallback = el.parentElement?.tagName === "TD" ? el.closest("tr") : el.parentElement;
      rawText = assocLabel
        ? (assocLabel.innerText || assocLabel.textContent || "")
        : (tableRowFallback?.innerText || el.parentElement?.innerText || el.value || "");
    } else {
      rawText = el.innerText || el.textContent || "";
    }
    const cleanText = rawText.replace(/\s+/g, " ").trim();
    if (!cleanText || cleanText.length > 260) return 0;

    // Reject wrapper containers holding multiple options (e.g. both A & B)
    const multiOptionHits = cleanText.match(/(?:^|\s)\(?[A-E]\)?\s+[^\s]/g) || [];
    if (multiOptionHits.length >= 2 && r.height > 85) return 0;

    const parsedOpt = extractOptionBadgeAndText(el, cleanText);
    const normEl = normalizeOptionMatchText(parsedOpt.text || cleanText);
    const targetLetter = (target.letter || "").toLowerCase();
    const normTargetText = normalizeOptionMatchText(target.text || "");

    const hasLetterBadge = targetLetter
      ? (parsedOpt.letter.toLowerCase() === targetLetter ||
          new RegExp(`(?:^|\\s)\\(?${targetLetter}\\)?(?:\\.|\\)|:|\\s|$)`, "i").test(cleanText))
      : false;
    const startsWithLetter = targetLetter
      ? (parsedOpt.letter.toLowerCase() === targetLetter ||
          new RegExp(`^\\(?${targetLetter}\\)?(?:\\.|\\)|:|\\s|$)`, "i").test(cleanText))
      : false;
    const startsWithOtherLetter = targetLetter
      ? (() => {
          if (parsedOpt.letter && parsedOpt.letter.toLowerCase() !== targetLetter) return true;
          const lm = cleanText.match(/^\(?([a-e1-5])\)?(?:\.|\)|:|\s)/i);
          return lm && lm[1].toLowerCase() !== targetLetter;
        })()
      : false;

    if (startsWithOtherLetter && !(normTargetText && normEl === normTargetText)) {
      return 0;
    }

    let score = 0;
    if (normTargetText && normEl === normTargetText) {
      score = startsWithLetter || hasLetterBadge ? 180 : 120;
    } else if (normTargetText && targetLetter && startsWithLetter && (normEl.includes(normTargetText) || normTargetText.includes(normEl))) {
      score = 150;
    } else if (targetLetter && !normTargetText && (cleanText.toUpperCase() === targetLetter || cleanText.toUpperCase() === `(${targetLetter})`)) {
      score = 110;
    } else if (normTargetText && normTargetText.length >= 2 && normEl.includes(normTargetText) && !startsWithOtherLetter) {
      score = hasLetterBadge ? 135 : 85;
    } else if (targetLetter && hasLetterBadge && normTargetText && el.querySelector("img")) {
      score = 105;
    }

    if (score === 0) return 0;

    // Semantic bonus for native radio/checkbox/label/option elements & compact clickable rows
    const role = (el.getAttribute && el.getAttribute("role")) || "";
    const cls = typeof el.className === "string" ? el.className : "";
    if (isInput || tag === "LABEL" || role === "radio" || role === "checkbox" || role === "option") score += 25;
    if (tag === "BUTTON" || /option|choice|answer/i.test(cls) || el.hasAttribute("tabindex")) score += 15;
    if (style.cursor === "pointer") score += 10;
    if (r.width >= 100 && r.height >= 26 && r.height <= 120) score += 8;
    // Slight preference for tighter single-option rows over oversized containers
    score -= Math.min(20, Math.floor(r.height / 15));
    return score;
  }

  function triggerOptionSelectClick(el) {
    if (!el) return false;
    try {
      const rect = el.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }

      const doc = el.ownerDocument || document;
      let assocInput = null;
      if (el.tagName === "INPUT") {
        assocInput = el;
      } else {
        assocInput =
          el.querySelector("input[type='radio'], input[type='checkbox']") ||
          (el.tagName === "LABEL" && el.htmlFor ? doc.getElementById(el.htmlFor) : null);
      }

      try {
        el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
      } catch (e) {}
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      try {
        el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true }));
      } catch (e) {}
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
      el.click();

      if (assocInput && !assocInput.checked) {
        assocInput.click();
        assocInput.dispatchEvent(new Event("input", { bubbles: true }));
        assocInput.dispatchEvent(new Event("change", { bubbles: true }));
      }

      const targetHighlight = assocInput && assocInput !== el ? el : el.closest("label, [role='radio'], [role='checkbox'], [class*='option' i], div, li") || el;
      if (targetHighlight && targetHighlight.style) {
        const prevOutline = targetHighlight.style.outline;
        const prevOffset = targetHighlight.style.outlineOffset;
        targetHighlight.style.outline = "2.5px solid #10b981";
        targetHighlight.style.outlineOffset = "2px";
        setTimeout(() => {
          try {
            targetHighlight.style.outline = prevOutline;
            targetHighlight.style.outlineOffset = prevOffset;
          } catch (e) {}
        }, 1400);
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function findBestOptionCandidateOnPage(target, isManualClick = false) {
    if (!target || (!target.letter && !target.text)) return { found: false };

    const selector = "input[type='radio'], input[type='checkbox'], label, [role='radio'], [role='checkbox'], [role='option'], button, li, [tabindex], [class*='option' i], [class*='choice' i], [class*='answer' i], div, a";
    const candidates = [];
    const allowLooseTextOnly = Boolean(lastFormContainer || aboveOptDetected);

    const isEligibleCandidate = (el) => {
      if (!target.letter && !allowLooseTextOnly) {
        const tag = el.tagName;
        const role = (el.getAttribute && el.getAttribute("role")) || "";
        const cls = typeof el.className === "string" ? el.className : "";
        return (
          (tag === "INPUT" && (el.type === "radio" || el.type === "checkbox")) ||
          role === "radio" ||
          role === "checkbox" ||
          role === "option" ||
          /\b(?:mcq[-_ ]?)?(?:option|choice|answer)\b/i.test(cls)
        );
      }
      return true;
    };

    const scanContainer = (rootEl) => {
      if (!rootEl || !rootEl.querySelectorAll) return;
      const els = rootEl.querySelectorAll(selector);
      for (const el of els) {
        if (!isEligibleCandidate(el)) continue;
        const sc = scoreOptionCandidate(el, target);
        if (sc > 0) candidates.push({ el, score: sc });
      }
      try {
        const allNodes = rootEl.querySelectorAll("*");
        for (const node of allNodes) {
          if (node.shadowRoot) scanContainer(node.shadowRoot);
        }
      } catch (e) {}
    };

    let usedStrictScope = false;
    if (lastFormContainer && document.contains(lastFormContainer)) {
      usedStrictScope = true;
      scanContainer(lastFormContainer);
    } else if (lastCropRect) {
      usedStrictScope = true;
      const dx = (lastCropRect.scrollX || 0) - window.scrollX;
      const dy = (lastCropRect.scrollY || 0) - window.scrollY;
      const curCrop = {
        left: lastCropRect.left + dx,
        right: lastCropRect.right + dx,
        top: lastCropRect.top + dy,
        bottom: lastCropRect.bottom + dy
      };
      const docs = collectOptionSearchDocs();
      for (const { doc, offsetX, offsetY } of docs) {
        const els = doc.querySelectorAll(selector);
        for (const el of els) {
          if (!isEligibleCandidate(el)) continue;
          if (!elementOverlapsCrop(el, curCrop, offsetX, offsetY)) continue;
          const sc = scoreOptionCandidate(el, target);
          if (sc > 0) candidates.push({ el, score: sc });
        }
      }
    } else if (lastSelectionContainer && document.contains(lastSelectionContainer)) {
      scanContainer(lastSelectionContainer);
    }

    if (candidates.length === 0 && (isManualClick || lastAllowAutoSelect)) {
      usedStrictScope = false;
      const docs = collectOptionSearchDocs();
      for (const { doc } of docs) {
        scanContainer(doc);
      }
    }

    if (candidates.length === 0) return { found: false };

    // Sort highest score first; if tie/close, prefer innermost element containing no better candidate
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (!isManualClick && !usedStrictScope && best.score < 120) {
      return { found: false };
    }
    return { found: true, element: best.el, score: best.score };
  }

  function findAndSelectOptionOnPage(target, isManualClick = false) {
    const match = findBestOptionCandidateOnPage(target, isManualClick);
    if (!match.found || !match.element) return { clicked: false };
    const ok = triggerOptionSelectClick(match.element);
    return { clicked: ok, element: match.element };
  }

  function extractVisiblePageQuestion() {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const docs = collectOptionSearchDocs();
    const isNoiseLine = (t) => {
      if (!t) return true;
      const s = t.replace(/\s+/g, " ").trim();
      if (!s) return true;
      if (/^(?:question|q\.?)\s*\d*\s*(?:\/\s*\d+)?$/i.test(s)) return true;
      if (/^[+\-]?\d+(?:\.\d+)?\s*\/\s*[+\-]?\d+(?:\.\d+)?$/.test(s)) return true;
      if (/^(clear answer|previous|next|save\s*&\s*next|mark for review|bookmark|skip|submit|report|flag)$/i.test(s)) return true;
      if (/^(max\s*marks?|pass|duration|time\s*left|attempted|unattempted|bookmarked)\b/i.test(s)) return true;
      if (/^(cut|snip|solve|gp|\[q\]|next question|explain it|copy)$/i.test(s)) return true;
      return false;
    };

    const optSelector = "input[type='radio'], input[type='checkbox'], label, [role='radio'], [role='checkbox'], [role='option'], button, li, tr, a, p, [class*='option' i], [class*='choice' i], [class*='ans' i], div";
    const nonMcqRoles = new Set([
      "tab", "tablist", "menuitem", "menuitemcheckbox", "menuitemradio",
      "row", "gridcell", "columnheader", "rowheader", "treeitem", "listitem",
      "combobox", "searchbox", "textbox", "navigation", "banner",
      "toolbar", "dialog", "alert", "status"
    ]);
    const rawItems = [];

    const collectCandidatesFromRoot = (rootEl, docRef, offsetX, offsetY) => {
      if (!rootEl || !rootEl.querySelectorAll) return;
      const nodes = rootEl.querySelectorAll(optSelector);
      for (const el of nodes) {
        if (!el || el.closest(GP_UI_ROOT_SELECTOR)) continue;
        const role = ((el.getAttribute && el.getAttribute("role")) || "").toLowerCase();
        if (nonMcqRoles.has(role)) continue;
        if (
          el.isContentEditable ||
          el.closest("[contenteditable='true'], [role='tablist'], [role='menu'], [role='menubar'], [role='toolbar'], [role='grid'], [role='tree'], nav, header, footer, aside, [role='navigation'], [role='banner'], [role='complementary'], [role='dialog'], [class*='sidebar' i], [class*='palette' i], [class*='legend' i], [class*='menu' i], [class*='chat' i], [class*='conversation' i], [class*='inbox' i], [id*='pane-side' i]")
        ) {
          continue;
        }
        let style;
        try {
          style = window.getComputedStyle(el);
        } catch (e) {
          continue;
        }
        if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;

        const r = el.getBoundingClientRect();
        const isInput = el.tagName === "INPUT" && (el.type === "radio" || el.type === "checkbox");
        if (!isInput && (r.width < 60 || r.height < 18 || r.height > 170)) continue;

        const adj = {
          left: r.left + offsetX,
          right: r.right + offsetX,
          top: r.top + offsetY,
          bottom: r.bottom + offsetY,
          width: r.width,
          height: r.height
        };
        if (adj.bottom <= 10 || adj.top >= vh - 10 || adj.right <= 10 || adj.left >= vw - 10) continue;

        let clickEl = el;
        let text = "";
        if (isInput) {
          const assocLabel = el.closest("label") || (el.id && docRef.querySelector ? docRef.querySelector(`label[for="${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(el.id) : el.id}"]`) : null);
          const tableRow = el.parentElement?.tagName === "TD" ? el.closest("tr") : null;
          clickEl = assocLabel || tableRow || el.parentElement || el;
          text = (clickEl.innerText || clickEl.textContent || el.value || "").replace(/\s+/g, " ").trim();
        } else {
          text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
        }
        if (!text || text.length > 260) continue;

        const multiHits = text.match(/(?:^|\s)\(?[A-E]\)?\s+[^\s]/g) || [];
        if (multiHits.length >= 2 && adj.height > 85) continue;

        const cls = typeof el.className === "string" ? el.className : "";
        const idStr = typeof el.id === "string" ? el.id : "";
        const badgeParsed = extractOptionBadgeAndText(el, text);
        const hasBadge = Boolean(badgeParsed.letter);
        const hasBoundInput =
          el.tagName === "LABEL" &&
          Boolean(
            el.querySelector("input[type='radio'], input[type='checkbox']") ||
              (el.htmlFor && docRef.getElementById?.(el.htmlFor)?.matches?.("input[type='radio'], input[type='checkbox']"))
          );
        const hasOptionClass = /\b(?:mcq[-_ ]?)?(?:option|choice|answer)[-_ ]?(?:item|row|box|card|btn|text|label|[a-e1-5])?\b/i.test(`${cls} ${idStr}`);
        if (el.tagName === "A" && !hasBadge && !hasOptionClass) continue;

        const isTrueChoice = isInput || role === "radio" || role === "checkbox" || role === "option" || hasBoundInput;
        const isSemantic = isTrueChoice || hasOptionClass;

        if (!hasBadge && !isTrueChoice) {
          if (/(?:question|stem|prompt|header|title|heading|mark|score|timer|nav|palette|sidebar|submit|review|btn-next|btn-prev)/i.test(`${cls} ${idStr}`) && !hasOptionClass) {
            continue;
          }
        }
        const isPointerCard =
          !isTrueChoice && style.cursor === "pointer" && adj.width >= 170 && adj.height >= 26 && adj.height <= 135;
        const isUniformCandidate =
          !hasBadge && !isSemantic && !isPointerCard && adj.width >= 180 && adj.height >= 28 && adj.height <= 130 && text.length <= 150;

        if (!hasBadge && !isSemantic && !isPointerCard && !isUniformCandidate) continue;
        if (hasBadge && !isSemantic && !isPointerCard) {
          // Reject plain prose lines (e.g. "A third tap...") unless interactive/compact option
          if (/^[a-e]$/i.test(badgeParsed.letter) && badgeParsed.text.split(/\s+/).length > 10) continue;
        }

        const letter = badgeParsed.letter;
        const optText = badgeParsed.text.trim();
        if (!optText || isNoiseLine(text)) continue;

        rawItems.push({
          el: clickEl,
          doc: docRef,
          rect: adj,
          letter,
          text: optText,
          isTrueChoice,
          isSemantic,
          isPointerCard,
          isUniformCandidate,
          priority: (hasBadge ? 4 : 0) + (isTrueChoice ? 4 : isSemantic ? 3 : isPointerCard ? 2 : 1)
        });
      }
      try {
        const all = rootEl.querySelectorAll("*");
        for (const n of all) {
          if (n.shadowRoot) collectCandidatesFromRoot(n.shadowRoot, docRef, offsetX, offsetY);
        }
      } catch (e) {}
    };

    for (const { doc, offsetX, offsetY } of docs) {
      collectCandidatesFromRoot(doc.body || doc, doc, offsetX, offsetY);
    }

    if (rawItems.length < 2) return null;

    // Deduplicate overlapping boxes for the same option slot (prefer semantic / tighter option row)
    rawItems.sort((a, b) => (b.priority - a.priority) || (a.rect.height - b.rect.height));
    const uniqueOpts = [];
    for (const item of rawItems) {
      const overlaps = uniqueOpts.some((u) => {
        const iw = Math.min(u.rect.right, item.rect.right) - Math.max(u.rect.left, item.rect.left);
        const ih = Math.min(u.rect.bottom, item.rect.bottom) - Math.max(u.rect.top, item.rect.top);
        if (iw <= 0 || ih <= 0) return false;
        const area = iw * ih;
        const minArea = Math.min(u.rect.width * u.rect.height, item.rect.width * item.rect.height);
        return area / Math.max(1, minArea) > 0.45;
      });
      if (!overlaps) uniqueOpts.push(item);
    }

    // Order top-to-bottom, left-to-right and build best contiguous MCQ cluster (2..5 items)
    uniqueOpts.sort((a, b) => (Math.abs(a.rect.top - b.rect.top) > 14 ? a.rect.top - b.rect.top : a.rect.left - b.rect.left));
    let bestCluster = [];
    let bestClusterScore = 0;
    let bestMeta = { hasTrueChoices: false, hasSeqLetters: false };
    for (let i = 0; i < uniqueOpts.length; i++) {
      const cluster = [uniqueOpts[i]];
      for (let j = i + 1; j < uniqueOpts.length && cluster.length < 5; j++) {
        const prev = cluster[cluster.length - 1];
        const cur = uniqueOpts[j];
        if (cur.doc !== prev.doc) continue;
        if (cur.rect.top - prev.rect.bottom > 110) break;
        if (Math.abs(cur.rect.left - prev.rect.left) <= 140 || Math.abs(cur.rect.top - prev.rect.top) <= 20) {
          cluster.push(cur);
        }
      }
      if (cluster.length >= 2) {
        const lettered = cluster.filter((c) => Boolean(c.letter));
        const hasAlphaSeq =
          lettered.length >= 2 &&
          lettered.some((c) => c.letter === "A") &&
          lettered.some((c) => c.letter === "B") &&
          (lettered.length >= 3 || cluster.length === 2);
        const hasNumSeq =
          lettered.length >= 3 &&
          lettered.some((c) => c.letter === "1") &&
          lettered.some((c) => c.letter === "2") &&
          lettered.some((c) => c.letter === "3");
        const hasSeqLetters = hasAlphaSeq || hasNumSeq;
        const effectiveCluster = hasSeqLetters ? lettered : cluster;
        const hasTrueChoices = effectiveCluster.every((c) => c.isTrueChoice);
        const allSemantic = effectiveCluster.every((c) => c.isSemantic);

        // Reject chat lists, feeds, search results, or nav menus that have >5 uniform siblings in the same parent
        const firstParent = effectiveCluster[0]?.el?.parentElement;
        let tooManySimilarSiblings = false;
        if (!hasTrueChoices && firstParent && firstParent.children && firstParent.children.length > 5) {
          let simCount = 0;
          const refW = effectiveCluster[0].rect.width;
          const refH = effectiveCluster[0].rect.height;
          for (const sib of firstParent.children) {
            if (sib.nodeType !== 1 || sib.closest?.(GP_UI_ROOT_SELECTOR)) continue;
            const sr = sib.getBoundingClientRect?.();
            if (sr && sr.width >= 60 && sr.height >= 18 && Math.abs(sr.width - refW) <= 45 && Math.abs(sr.height - refH) <= 45) {
              simCount++;
              if (simCount > 5) {
                tooManySimilarSiblings = true;
                break;
              }
            }
          }
        }
        if (tooManySimilarSiblings) continue;

        // Reject single-row horizontal chip/tab bars & chat-preview feeds when there are no radios or A/B/C/D badges
        if (!hasTrueChoices && !hasSeqLetters) {
          const tops = effectiveCluster.map((c) => c.rect.top);
          if (Math.max(...tops) - Math.min(...tops) <= 14) continue;
          const feedHits = effectiveCluster.filter((c) =>
            /\b(?:\d{1,2}:\d{2}\s*(?:am|pm)|yesterday|today|\d{1,2}\/\d{1,2}\/\d{2,4})\b/i.test(c.text)
          ).length;
          if (feedHits >= 2) continue;
        }

        const uniformPointerCards =
          effectiveCluster.length >= 3 &&
          effectiveCluster.every((c) => c.isPointerCard) &&
          effectiveCluster.every((c) => Math.abs(c.rect.width - effectiveCluster[0].rect.width) <= 45);
        const uniformSiblingBoxes =
          effectiveCluster.length >= 3 &&
          effectiveCluster.length <= 5 &&
          effectiveCluster.every((c) => c.el.parentElement && c.el.parentElement === effectiveCluster[0].el.parentElement) &&
          effectiveCluster.every((c) => Math.abs(c.rect.width - effectiveCluster[0].rect.width) <= 25 && Math.abs(c.rect.height - effectiveCluster[0].rect.height) <= 30 && Math.abs(c.rect.left - effectiveCluster[0].rect.left) <= 25);
        if ((hasSeqLetters || allSemantic || uniformPointerCards || uniformSiblingBoxes) && effectiveCluster.length >= 2) {
          const cScore = (hasSeqLetters ? 100 : hasTrueChoices ? 80 : allSemantic ? 60 : uniformPointerCards ? 40 : 20) + effectiveCluster.length;
          if (cScore > bestClusterScore) {
            bestClusterScore = cScore;
            bestCluster = effectiveCluster;
            bestMeta = { hasTrueChoices, hasSeqLetters };
          }
        }
      }
    }

    if (bestCluster.length < 2) return null;

    // Assign A, B, C, D... if semantic radios had no visible letter badge
    bestCluster.forEach((opt, idx) => {
      if (!opt.letter) opt.letter = String.fromCharCode(65 + idx);
    });

    // Find lowest common ancestor wrapping options, then step up if question stem sits in a sibling above
    const getAncestors = (node) => {
      const list = [];
      let cur = node;
      while (cur) {
        list.push(cur);
        cur = cur.parentElement;
      }
      return list;
    };
    let lca = null;
    if (bestCluster[0].el.parentElement) {
      let common = getAncestors(bestCluster[0].el);
      for (let k = 1; k < bestCluster.length; k++) {
        const setK = new Set(getAncestors(bestCluster[k].el));
        common = common.filter((a) => setK.has(a));
      }
      lca = common[0] || bestCluster[0].doc.body;
    } else {
      lca = bestCluster[0].doc.body;
    }

    const minOptTop = Math.min(...bestCluster.map((o) => o.rect.top));
    const optElSet = new Set(bestCluster.map((o) => o.el));
    const isInsideOpt = (el) => {
      for (const oEl of optElSet) {
        if (oEl === el || (oEl.contains && oEl.contains(el))) return true;
      }
      return false;
    };

    const docTarget = bestCluster[0].doc;
    const collectStemLinesFromScope = (scopeEl) => {
      if (!scopeEl) return [];
      const found = [];
      try {
        if (typeof docTarget.createTreeWalker === "function" && typeof NodeFilter !== "undefined") {
          const walker = docTarget.createTreeWalker(scopeEl, NodeFilter.SHOW_TEXT, {
            acceptNode: (node) => {
              const p = node.parentElement;
              if (!p || p.closest(GP_UI_ROOT_SELECTOR) || isInsideOpt(p)) return NodeFilter.FILTER_REJECT;
              const s = (node.nodeValue || "").replace(/\s+/g, " ").trim();
              if (!s || isNoiseLine(s)) return NodeFilter.FILTER_REJECT;
              return NodeFilter.FILTER_ACCEPT;
            }
          });
          let tn;
          while ((tn = walker.nextNode())) {
            let pr = null;
            try {
              if (typeof docTarget.createRange === "function") {
                const rng = docTarget.createRange();
                rng.selectNodeContents(tn);
                pr = rng.getBoundingClientRect();
              }
            } catch (e) {}
            if (!pr || pr.height <= 0) {
              pr = tn.parentElement?.getBoundingClientRect ? tn.parentElement.getBoundingClientRect() : null;
            }
            if (pr && pr.height > 0 && pr.bottom <= minOptTop + 10 && pr.top >= Math.max(-40, minOptTop - 520)) {
              const txt = tn.nodeValue.replace(/\s+/g, " ").trim();
              if (txt && !found.includes(txt)) found.push(txt);
            }
          }
        }
      } catch (e) {}

      if (found.length === 0) {
        const rawLines = (scopeEl.innerText || scopeEl.textContent || "")
          .split(/\r?\n/)
          .map((l) => l.replace(/\s+/g, " ").trim())
          .filter((l) => l && !isNoiseLine(l));
        const optTexts = new Set(bestCluster.map((o) => o.text));
        const optLetters = new Set(bestCluster.map((o) => o.letter));
        for (const l of rawLines) {
          if (
            optTexts.has(l) ||
            optLetters.has(l.toUpperCase()) ||
            bestCluster.some((o) => `${o.letter} ${o.text}` === l || `(${o.letter}) ${o.text}` === l || `${o.letter}${o.text}` === l)
          ) {
            break;
          }
          found.push(l);
        }
      }
      return found;
    };

    let qScope = lca;
    let stemLines = collectStemLinesFromScope(qScope);
    for (let step = 0; step < 4 && qScope && qScope.parentElement && qScope.parentElement.tagName !== "HTML"; step++) {
      const stemStr = stemLines.join(" ").trim();
      if (stemStr.length >= 12 || (stemStr.length >= 6 && /[?:]$/.test(stemStr))) break;
      if (qScope.parentElement.tagName === "BODY" && stemStr.length >= 6) break;
      qScope = qScope.parentElement;
      stemLines = collectStemLinesFromScope(qScope);
    }

    const questionStem = stemLines.join(" ").replace(/\s+/g, " ").trim();
    if (!questionStem || questionStem.length < 6) return null;

    if (!bestMeta.hasTrueChoices && !bestMeta.hasSeqLetters) {
      if (bestCluster.length < 3 || questionStem.length < 16) return null;
      const inMcqScope = Boolean(
        qScope?.closest?.("[class*='question' i], [class*='quiz' i], [class*='mcq' i], [class*='exam' i], [class*='assessment' i], [id*='question' i]")
      );
      const looksLikeMcqStem =
        /[?？]|_{2,}|\.{3,}|:\s*$|^(?:q\.?\s*\d+|question\b|\d+\s*[\.\)])/i.test(questionStem) ||
        /\b(?:which|what|who|whom|whose|when|where|why|how|find|calculate|determine|choose|select|identify|evaluate|solve|simplify|correct|following|true|false)\b/i.test(questionStem);
      if (!inMcqScope && !looksLikeMcqStem) return null;
    } else if (bestCluster.length === 2 && !bestMeta.hasSeqLetters && questionStem.length < 16 && !/[?？:]/.test(questionStem)) {
      return null;
    }

    // Detect if there is a large diagram/image inside question stem
    let hasDiagram = false;
    try {
      const media = qScope?.querySelectorAll ? qScope.querySelectorAll("img, canvas, svg") : [];
      for (const m of media) {
        if (!m || !["IMG", "CANVAS", "SVG"].includes(m.tagName)) continue;
        if (m.closest(GP_UI_ROOT_SELECTOR)) continue;
        const mr = m.getBoundingClientRect();
        if (mr && mr.width >= 55 && mr.height >= 55 && mr.bottom <= minOptTop + 20) {
          hasDiagram = true;
          break;
        }
      }
    } catch (e) {}

    const scopeRect = qScope?.getBoundingClientRect ? qScope.getBoundingClientRect() : null;
    const formattedText = `${questionStem}\n${bestCluster.map((o) => `(${o.letter}) ${o.text}`).join("\n")}`;
    return {
      fullText: formattedText,
      container: qScope || lca,
      firstOptionRect: bestCluster[0].rect,
      hasDiagram,
      scopeRect
    };
  }

  function directSolveVisibleQuestion(fallbackToCrop = true, forceAutoSelect = false) {
    const detected = extractVisiblePageQuestion();
    if (!detected) {
      if (fallbackToCrop) {
        if (activeModal) activeModal.style.display = "none";
        setTimeout(startScreenCropTool, 60);
      }
      return false;
    }

    lastFormContainer = detected.container || null;
    lastCropRect = null;
    lastSelectionContainer = null;
    lastAllowAutoSelect = true;
    forceAutoSelectCurrent = Boolean(forceAutoSelect);

    if (detected.hasDiagram && detected.scopeRect && detected.scopeRect.width > 40 && detected.scopeRect.height > 40) {
      if (activeModal) activeModal.style.display = "none";
      setTimeout(() => captureAndSolve(detected.scopeRect, detected.fullText, Boolean(autoSelectEnabled || forceAutoSelect)), 60);
      return true;
    }

    openModalAndSolve(detected.fullText, null, null, 0, {
      allowAutoSelect: true,
      forceAutoSelect: Boolean(forceAutoSelect),
      silent: Boolean(autoSelectEnabled || forceAutoSelect)
    });
    return true;
  }

  function syncInlineAutoSelectButton() {
    if (!activeModal) return;
    const toggleBtn = activeModal.querySelector("#gp-auto-select-inline-toggle");
    if (!toggleBtn) return;
    toggleBtn.textContent = autoSelectEnabled ? "🎯 Auto: ON" : "🎯 Auto: OFF";
    toggleBtn.classList.toggle("is-off", !autoSelectEnabled);
  }

  function renderAnswer(rawMarkdown) {
    const answerBlock = activeModal.querySelector("#gp-answer-text");
    const formatted = formatMarkdown(rawMarkdown);
    answerBlock.innerHTML = formatted;

    const actionBar = activeModal.querySelector("#gp-option-action-bar");
    const selectBtn = activeModal.querySelector("#gp-select-option-btn");
    const target = parseAnswerOptionTarget(rawMarkdown);
    const matchPreview = target ? findBestOptionCandidateOnPage(target, false) : { found: false };
    const hasMcqOnPage = Boolean(matchPreview.found || lastFormContainer || (aboveOptDetected && target?.letter));
    lastParsedOptionTarget = hasMcqOnPage ? target : null;

    const aboveBtn = document.getElementById("gp-above-opt-btn");
    let didAutoSelect = false;
    if (actionBar && selectBtn && target && (target.letter || target.text) && hasMcqOnPage) {
      const labelTxt = target.letter ? `(${target.letter})` : `"${target.text.slice(0, 18)}"`;
      selectBtn.classList.remove("is-selected", "not-found");
      selectBtn.textContent = `✓ Select ${labelTxt}`;
      actionBar.style.display = "flex";
      syncInlineAutoSelectButton();

      if ((autoSelectEnabled && lastAllowAutoSelect) || forceAutoSelectCurrent) {
        const res = matchPreview.found && matchPreview.element
          ? { clicked: triggerOptionSelectClick(matchPreview.element), element: matchPreview.element }
          : findAndSelectOptionOnPage(target, false);
        if (res.clicked) {
          didAutoSelect = true;
          lastSilentAnswerMarkdown = rawMarkdown;
          selectBtn.classList.add("is-selected");
          selectBtn.textContent = `✓ Selected ${labelTxt}`;
          if (aboveBtn) {
            aboveOptSolvedKey = aboveOptDetected?.fullText || lastSolvedQuestion || "";
            aboveBtn.classList.remove("is-solving");
            aboveBtn.classList.add("is-selected");
            aboveBtn.textContent = `Selected ${labelTxt}`;
          }
        } else if (aboveBtn) {
          aboveBtn.classList.remove("is-solving");
          aboveBtn.textContent = "Auto";
        }
      } else if (aboveBtn) {
        aboveBtn.classList.remove("is-solving");
        aboveBtn.textContent = "Auto";
      }
    } else {
      if (actionBar) actionBar.style.display = "none";
      if (aboveBtn) {
        aboveBtn.classList.remove("is-solving");
        aboveBtn.textContent = "Auto";
      }
    }

    if (silentAutoSolveCurrent && didAutoSelect) {
      activeModal.style.display = "none";
    } else {
      activeModal.style.display = "flex";
    }
  }

  // 11. GP Modal Window Construction
  function createModal() {
    activeModal = document.createElement("div");
    activeModal.id = "gp-modal";
    activeModal.innerHTML = `
      <!-- 8 Resize and Directional Drag Handles on All Sides -->
      <div class="gp-resize-handle gp-resize-n" data-dir="n" title="Resize / move top"></div>
      <div class="gp-resize-handle gp-resize-s" data-dir="s" title="Resize / move bottom"></div>
      <div class="gp-resize-handle gp-resize-e" data-dir="e" title="Resize / move right"></div>
      <div class="gp-resize-handle gp-resize-w" data-dir="w" title="Resize / move left"></div>
      <div class="gp-resize-handle gp-resize-ne" data-dir="ne" title="Resize top-right"></div>
      <div class="gp-resize-handle gp-resize-nw" data-dir="nw" title="Resize top-left"></div>
      <div class="gp-resize-handle gp-resize-se" data-dir="se" title="Resize bottom-right"></div>
      <div class="gp-resize-handle gp-resize-sw" data-dir="sw" title="Resize bottom-left"></div>

      <!-- Header: Logo, Drag Handle, Controls -->
      <div class="gp-qai-header" id="gp-qai-header" title="Drag to move in all directions">
        <div class="gp-qai-brand">
          <div class="gp-qai-logo"></div>
          <span>GP</span>
          <span style="font-size:10px;color:#64748b;font-weight:600;margin-left:2px;">v2.8.75</span>
        </div>

        <div class="gp-qai-drag-handle" id="gp-drag-dots-handle" title="Drag to move in all directions">
          <div class="gp-drag-dots">
            <span></span><span></span><span></span>
            <span></span><span></span><span></span>
          </div>
        </div>

        <div class="gp-qai-controls">
          <button class="gp-qai-icon-btn" id="gp-blur-btn" title="Glass Blur & Transparency Settings">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path>
            </svg>
          </button>
          <button class="gp-qai-icon-btn" id="gp-pin-btn" title="Pin / Keep Window Open">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 17v5"></path>
              <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V5a1 1 0 0 1 1-1 1 1 0 0 0 1-1V2H7v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1z"></path>
            </svg>
          </button>
          <button class="gp-qai-icon-btn" id="gp-close-btn" title="Close Window (Q or Esc)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      </div>

      <!-- Quick Blur & Opacity Control Popover -->
      <div id="gp-blur-settings-panel" class="gp-blur-panel" style="display: none;">
        <div class="gp-blur-panel-title">
          <span>Glass Blur & Opacity</span>
          <button type="button" class="gp-blur-panel-close" id="gp-blur-panel-close" title="Close">&times;</button>
        </div>
        <div class="gp-blur-row">
          <label><span>Background Blur</span><span id="gp-blur-val-lbl">20px</span></label>
          <input type="range" id="gp-blur-slider" min="0" max="40" value="20" step="1" />
        </div>
        <div class="gp-blur-row">
          <label><span>Glass Opacity</span><span id="gp-opacity-val-lbl">72%</span></label>
          <input type="range" id="gp-opacity-slider" min="20" max="100" value="72" step="1" />
        </div>
        <div class="gp-blur-row gp-stealth-row">
          <label class="gp-checkbox-label">
            <input type="checkbox" id="gp-stealth-check" />
            <span>Stealth Blur Answer (Hover reveals)</span>
          </label>
        </div>
      </div>

      <div class="gp-qai-body" id="gp-qai-body">
        <div class="gp-qai-crop-preview-wrap" id="gp-preview-wrap" style="display: none;">
          <img class="gp-qai-crop-preview" id="gp-preview-img" alt="Cropped question preview" title="Cropped Question Preview (Stored)" />
        </div>

        <h3 class="gp-qai-answer-title">Answer</h3>

        <div class="gp-qai-answer-block" id="gp-answer-text"></div>

        <div class="gp-option-action-bar" id="gp-option-action-bar" style="display: none;">
          <button type="button" class="gp-select-option-btn" id="gp-select-option-btn" title="Select matching option on page">
            ✓ Select Option
          </button>
          <button type="button" class="gp-auto-select-pill" id="gp-auto-select-inline-toggle" title="Toggle Auto-Select MCQ Option">
            🎯 Auto: ON
          </button>
        </div>

        <!-- Interactive Copilot Ask Bar & Prompt Inspiration Library -->
        <div class="gp-ask-bar-container">
          <div class="gp-ask-input-wrap">
            <input type="text" id="gp-chat-input" placeholder="Ask GP anything... (Writing, Math, Translate, Grammar) [Enter]" autocomplete="off" />
            <button type="button" id="gp-chat-send-btn" title="Send Question (Enter)">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="22" y1="2" x2="11" y2="13"></line>
                <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
              </svg>
            </button>
          </div>
          <div class="gp-prompt-pills">
            <button type="button" class="gp-pill-btn" data-prefix="Translate to Gujarati: ">🌐 Translate</button>
            <button type="button" class="gp-pill-btn" data-prefix="Summarize in clear bullet points: ">📝 Summarize</button>
            <button type="button" class="gp-pill-btn" data-prefix="Check and improve grammar: ">✍️ Grammar</button>
            <button type="button" class="gp-pill-btn" data-prefix="Solve step-by-step with LaTeX equations: ">🔢 LaTeX Math</button>
          </div>
        </div>
      </div>

      <div class="gp-qai-footer">
        <button class="gp-qai-btn-next" id="gp-next-question-btn">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="6" cy="18" r="3.2"></circle>
            <circle cx="18" cy="18" r="3.2"></circle>
            <line x1="20" y1="4" x2="8.3" y2="15.7"></line>
            <line x1="4" y1="4" x2="15.7" y2="15.7"></line>
          </svg>
          <span>Next Question</span>
        </button>

        <div class="gp-qai-secondary-actions">
          <button class="gp-qai-text-action" id="gp-explain-btn">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"></circle>
              <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path>
              <line x1="12" y1="17" x2="12.01" y2="17"></line>
            </svg>
            <span>Explain it</span>
          </button>

          <button class="gp-qai-text-action" id="gp-copy-btn">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
            </svg>
            <span>Copy</span>
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(activeModal);

    activeModal.querySelector("#gp-close-btn").addEventListener("click", () => {
      activeModal.style.display = "none";
    });

    const pinBtn = activeModal.querySelector("#gp-pin-btn");
    pinBtn.addEventListener("click", () => {
      isPinned = !isPinned;
      pinBtn.classList.toggle("active", isPinned);
      pinBtn.title = isPinned ? "Pinned (Won't close with Q)" : "Pin / Keep Window Open";
    });

    // Glass Blur & Opacity Control Panel setup
    const blurBtn = activeModal.querySelector("#gp-blur-btn");
    const blurPanel = activeModal.querySelector("#gp-blur-settings-panel");
    const blurPanelClose = activeModal.querySelector("#gp-blur-panel-close");
    const blurSlider = activeModal.querySelector("#gp-blur-slider");
    const blurValLbl = activeModal.querySelector("#gp-blur-val-lbl");
    const opacitySlider = activeModal.querySelector("#gp-opacity-slider");
    const opacityValLbl = activeModal.querySelector("#gp-opacity-val-lbl");
    const stealthCheck = activeModal.querySelector("#gp-stealth-check");

    // Load saved blur settings
    const savedBlur = localStorage.getItem("gp_glass_blur") || "20";
    const savedOpacity = localStorage.getItem("gp_glass_opacity") || "72";
    const savedStealth = localStorage.getItem("gp_stealth_blur") === "true";

    activeModal.style.setProperty("--gp-modal-blur", `${savedBlur}px`);
    activeModal.style.setProperty("--gp-modal-bg", `rgba(255, 255, 255, ${savedOpacity / 100})`);
    if (blurSlider) blurSlider.value = savedBlur;
    if (blurValLbl) blurValLbl.textContent = `${savedBlur}px`;
    if (opacitySlider) opacitySlider.value = savedOpacity;
    if (opacityValLbl) opacityValLbl.textContent = `${savedOpacity}%`;
    if (stealthCheck) {
      stealthCheck.checked = savedStealth;
      if (savedStealth) activeModal.classList.add("gp-stealth-blurred");
    }

    blurBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      const isVisible = blurPanel.style.display !== "none";
      blurPanel.style.display = isVisible ? "none" : "flex";
      blurBtn.classList.toggle("active", !isVisible);
    });

    blurPanelClose?.addEventListener("click", (e) => {
      e.stopPropagation();
      blurPanel.style.display = "none";
      blurBtn?.classList.remove("active");
    });

    blurSlider?.addEventListener("input", (e) => {
      const val = e.target.value;
      activeModal.style.setProperty("--gp-modal-blur", `${val}px`);
      if (blurValLbl) blurValLbl.textContent = `${val}px`;
      localStorage.setItem("gp_glass_blur", val);
    });

    opacitySlider?.addEventListener("input", (e) => {
      const val = e.target.value;
      activeModal.style.setProperty("--gp-modal-bg", `rgba(255, 255, 255, ${val / 100})`);
      if (opacityValLbl) opacityValLbl.textContent = `${val}%`;
      localStorage.setItem("gp_glass_opacity", val);
    });

    stealthCheck?.addEventListener("change", (e) => {
      const isChecked = e.target.checked;
      activeModal.classList.toggle("gp-stealth-blurred", isChecked);
      localStorage.setItem("gp_stealth_blur", isChecked ? "true" : "false");
    });

    // Close blur panel if clicking outside
    document.addEventListener("click", (e) => {
      if (!blurPanel.contains(e.target) && e.target !== blurBtn && !blurBtn?.contains(e.target)) {
        blurPanel.style.display = "none";
        blurBtn?.classList.remove("active");
      }
    }, { signal: gpSignal });

    // Next Question (Scissors) button: Hide modal and always open screen cut/crop tool
    activeModal.querySelector("#gp-next-question-btn").addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      activeModal.style.display = "none";
      setTimeout(startScreenCropTool, 60);
    });

    // Explain it button: In-depth step-by-step reasoning
    activeModal.querySelector("#gp-explain-btn").addEventListener("click", () => {
      const answerBlock = activeModal.querySelector("#gp-answer-text");
      answerBlock.innerHTML = `
        <div class="gp-loader-container">
          <div class="gp-spinner"></div>
          <div>Generating in-depth explanation...</div>
        </div>
      `;

      const pageContext = {
        title: document.title || "",
        url: location.href || "",
        domain: location.hostname || ""
      };

      safeSendMessage(
        {
          action: "SOLVE_QUESTION",
          question: (lastSolvedQuestion || "Explain the solution in step-by-step detail.") + "\nExplain step-by-step with clear reasoning and direct answer.",
          imageBase64: lastImageBase64,
          pageContext: pageContext
        },
        (res) => {
          if (res && res.answer) {
            renderAnswer(res.answer);
          }
        }
      );
    });

    // Copy button
    const copyBtn = activeModal.querySelector("#gp-copy-btn");
    copyBtn.addEventListener("click", () => {
      const answerBlock = activeModal.querySelector("#gp-answer-text");
      const textToCopy = answerBlock.innerText || "";
      navigator.clipboard.writeText(textToCopy).then(() => {
        const span = copyBtn.querySelector("span");
        const oldText = span.textContent;
        span.textContent = "Copied!";
        setTimeout(() => {
          span.textContent = oldText;
        }, 2000);
      });
    });

    // 1-Click Select Option & Inline Auto-Select Toggle
    const selectOptionBtn = activeModal.querySelector("#gp-select-option-btn");
    const autoSelectInlineBtn = activeModal.querySelector("#gp-auto-select-inline-toggle");

    selectOptionBtn?.addEventListener("click", () => {
      if (!lastParsedOptionTarget) return;
      const res = findAndSelectOptionOnPage(lastParsedOptionTarget, true);
      const labelTxt = lastParsedOptionTarget.letter
        ? `(${lastParsedOptionTarget.letter})`
        : `"${lastParsedOptionTarget.text.slice(0, 18)}"`;
      selectOptionBtn.classList.remove("is-selected", "not-found");
      if (res.clicked) {
        selectOptionBtn.classList.add("is-selected");
        selectOptionBtn.textContent = `✓ Selected ${labelTxt}`;
      } else {
        selectOptionBtn.classList.add("not-found");
        selectOptionBtn.textContent = `Option ${labelTxt} Not Found`;
        setTimeout(() => {
          selectOptionBtn.classList.remove("not-found");
          selectOptionBtn.textContent = `✓ Select ${labelTxt}`;
        }, 1800);
      }
    });

    autoSelectInlineBtn?.addEventListener("click", () => {
      autoSelectEnabled = !autoSelectEnabled;
      syncInlineAutoSelectButton();
      try {
        chrome.storage.sync.set({ gp_auto_select_option: autoSelectEnabled }, () => {
          void chrome.runtime?.lastError;
        });
      } catch (e) {}
      safeStorageSet({ gp_auto_select_option: autoSelectEnabled });
      if (autoSelectEnabled && lastParsedOptionTarget) {
        const res = findAndSelectOptionOnPage(lastParsedOptionTarget, true);
        if (res.clicked && selectOptionBtn) {
          const labelTxt = lastParsedOptionTarget.letter
            ? `(${lastParsedOptionTarget.letter})`
            : `"${lastParsedOptionTarget.text.slice(0, 18)}"`;
          selectOptionBtn.classList.add("is-selected");
          selectOptionBtn.textContent = `✓ Selected ${labelTxt}`;
        }
      }
    });

    // Copilot Chat Input & Quick Prompts
    const chatInput = activeModal.querySelector("#gp-chat-input");
    const sendChatBtn = activeModal.querySelector("#gp-chat-send-btn");

    const submitUserPrompt = () => {
      const promptText = (chatInput?.value || "").trim();
      if (!promptText) return;
      chatInput.value = "";
      openModalAndSolve(promptText, null, null, 0, { isChatPrompt: true });
    };

    chatInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitUserPrompt();
      }
    });

    sendChatBtn?.addEventListener("click", (e) => {
      e.preventDefault();
      submitUserPrompt();
    });

    activeModal.querySelectorAll(".gp-pill-btn").forEach((pill) => {
      pill.addEventListener("click", (e) => {
        e.preventDefault();
        const prefix = pill.dataset.prefix || "";
        if (chatInput) {
          if (chatInput.value) {
            chatInput.value = prefix + chatInput.value;
          } else {
            chatInput.value = prefix;
          }
          chatInput.focus();
        }
      });
    });

    setupModalInteractions(activeModal);
  }

  // Setup Drag Move in All Directions from All Sides & 8-Way Resize
  function setupModalInteractions(modalEl) {
    let isInteracting = false;
    let interactionType = null; // 'drag' | 'resize'
    let resizeDir = "";
    let startX = 0, startY = 0;
    let startLeft = 0, startTop = 0, startWidth = 0, startHeight = 0;

    modalEl.addEventListener("mousedown", (e) => {
      // Don't drag if clicking buttons, inputs, links, pills, or the blur popover
      if (e.target.closest("button, input, textarea, a, select, [contenteditable='true'], .gp-pill-btn, .gp-blur-panel")) {
        return;
      }

      // Check if clicking an 8-way resize handle
      const resizeHandle = e.target.closest(".gp-resize-handle");
      if (resizeHandle) {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        interactionType = "resize";
        resizeDir = resizeHandle.dataset.dir;
        isInteracting = true;
        startX = e.clientX;
        startY = e.clientY;

        const rect = modalEl.getBoundingClientRect();
        startLeft = rect.left;
        startTop = rect.top;
        startWidth = rect.width;
        startHeight = rect.height;

        modalEl.style.left = `${startLeft}px`;
        modalEl.style.top = `${startTop}px`;
        modalEl.style.right = "auto";
        modalEl.style.bottom = "auto";
        modalEl.style.transform = "none";
        modalEl.classList.add("gp-modal-resizing");

        const onMouseMove = (moveEvent) => {
          if (!isInteracting) return;
          moveEvent.preventDefault();
          const dx = moveEvent.clientX - startX;
          const dy = moveEvent.clientY - startY;

          let newW = startWidth;
          let newH = startHeight;
          let newL = startLeft;
          let newT = startTop;

          const minW = 300;
          const minH = 220;
          const maxW = window.innerWidth - 20;
          const maxH = window.innerHeight - 20;

          if (resizeDir.includes("e")) {
            newW = Math.max(minW, Math.min(maxW, startWidth + dx));
          }
          if (resizeDir.includes("s")) {
            newH = Math.max(minH, Math.min(maxH, startHeight + dy));
          }
          if (resizeDir.includes("w")) {
            const potentialW = startWidth - dx;
            if (potentialW >= minW && potentialW <= maxW) {
              newW = potentialW;
              newL = startLeft + dx;
            }
          }
          if (resizeDir.includes("n")) {
            const potentialH = startHeight - dy;
            if (potentialH >= minH && potentialH <= maxH) {
              newH = potentialH;
              newT = startTop + dy;
            }
          }

          modalEl.style.width = `${newW}px`;
          modalEl.style.height = `${newH}px`;
          modalEl.style.left = `${newL}px`;
          modalEl.style.top = `${newT}px`;
        };

        const onMouseUp = () => {
          isInteracting = false;
          modalEl.classList.remove("gp-modal-resizing");
          document.removeEventListener("mousemove", onMouseMove);
          document.removeEventListener("mouseup", onMouseUp);
        };

        document.addEventListener("mousemove", onMouseMove, { passive: false });
        document.addEventListener("mouseup", onMouseUp, { once: true });
        return;
      }

      // Check text selection in answer area: Allow normal text selection unless clicking empty margins or holding Alt
      if (e.target.closest("#gp-answer-text") && !e.altKey) {
        return;
      }

      // Allow dragging from ALL sides (header, borders, footer background, card padding, etc.)
      if (e.button !== 0) return;
      e.preventDefault();
      interactionType = "drag";
      isInteracting = true;
      startX = e.clientX;
      startY = e.clientY;

      const rect = modalEl.getBoundingClientRect();
      startLeft = rect.left;
      startTop = rect.top;

      modalEl.style.left = `${startLeft}px`;
      modalEl.style.top = `${startTop}px`;
      modalEl.style.right = "auto";
      modalEl.style.bottom = "auto";
      modalEl.style.transform = "none";
      modalEl.classList.add("gp-modal-dragging");

      const onMouseMove = (moveEvent) => {
        if (!isInteracting) return;
        moveEvent.preventDefault();
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;

        const modalW = modalEl.offsetWidth || 440;
        const newLeft = Math.max(-modalW + 60, Math.min(window.innerWidth - 60, startLeft + dx));
        const newTop = Math.max(0, Math.min(window.innerHeight - 50, startTop + dy));

        modalEl.style.left = `${newLeft}px`;
        modalEl.style.top = `${newTop}px`;
      };

      const onMouseUp = () => {
        isInteracting = false;
        modalEl.classList.remove("gp-modal-dragging");
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", onMouseUp);
      };

      document.addEventListener("mousemove", onMouseMove, { passive: false });
      document.addEventListener("mouseup", onMouseUp, { once: true });
    });
  }

  // Open Copilot Chat Modal (triggered by Ctrl+K / Cmd+K)
  function openGpChatModal() {
    if (!activeModal) {
      createModal();
    }
    activeModal.style.display = "flex";
    if (!activeModal.style.top || activeModal.style.top === "0px") {
      activeModal.style.top = "80px";
      activeModal.style.right = "80px";
      activeModal.style.left = "auto";
    }
    const input = activeModal.querySelector("#gp-chat-input");
    if (input) {
      setTimeout(() => input.focus(), 60);
    }
  }

  function formatMarkdown(text) {
    if (!text) return "";
    let html = escapeHtml(text);

    // Code blocks & inline code
    html = html.replace(/```([\s\S]*?)```/g, "<pre><code>$1</code></pre>");
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");

    // LaTeX Equation recognizer & renderer
    // 1. Block equations: \[ ... \] or $$ ... $$
    html = html.replace(/\\\[([\s\S]*?)\\\]/g, '<div class="gp-math-block">$1</div>');
    html = html.replace(/\$\$([\s\S]*?)\$\$/g, '<div class="gp-math-block">$1</div>');

    // 2. Inline equations: \( ... \) or $ ... $
    html = html.replace(/\\\(([\s\S]*?)\\\)/g, '<span class="gp-math">$1</span>');
    html = html.replace(/\$([^\$\n]+)\$/g, '<span class="gp-math">$1</span>');

    // LaTeX fractions and sqrt
    html = html.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, "($1 / $2)");
    html = html.replace(/\\sqrt\{([^}]+)\}/g, "√($1)");

    html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    html = html.replace(/^### (.*$)/gim, "<h3>$1</h3>");
    html = html.replace(/^## (.*$)/gim, "<h2>$1</h2>");
    html = html.replace(/^# (.*$)/gim, "<h1>$1</h1>");
    html = html.replace(/\n\n/g, "</p><p>");
    html = html.replace(/\n/g, "<br/>");

    return `<p>${html}</p>`;
  }

  function escapeHtml(str) {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  // 12. GP Form Assistant (Google Forms, Canvas, Blackboard, Exam Portals)
  function initFormAssistant() {
    const scanAndInject = () => {
      const formContainers = document.querySelectorAll(
        ".geS5n, div[role='listitem'], .freebirdFormviewerViewNumberedItemContainer, .quiz-question, .assessment-item"
      );

      formContainers.forEach((container) => {
        if (container.querySelector(".gp-form-btn")) return;

        const titleEl = container.querySelector(
          ".M7eMe, div[role='heading'], .freebirdFormviewerViewItemsItemItemTitle, .question-title, h3, h4"
        );

        if (titleEl) {
          const btn = document.createElement("button");
          btn.className = "gp-form-btn";
          btn.type = "button";
          btn.innerHTML = `⚡ <span>Ask GP</span>`;
          btn.title = "Solve this question instantly with GP";

          btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();

            const questionText = titleEl.innerText.trim();
            const optionEls = container.querySelectorAll(
              ".docssharedWizToggleLabeledLabelText, .aDTYNe, label, div[role='radio'], div[role='checkbox'], .answer-label"
            );
            const options = Array.from(optionEls)
              .map((el) => el.innerText.trim())
              .filter(Boolean);

            let fullText = questionText;
            if (options.length > 0) {
              const uniqueOpts = Array.from(new Set(options));
              fullText += "\n" + uniqueOpts.map((opt, i) => `${String.fromCharCode(97 + i)} ${opt}`).join("\n");
            }

            lastFormContainer = container;
            lastCropRect = null;
            lastSelectionContainer = null;
            openModalAndSolve(fullText, null, null, 0, { allowAutoSelect: true });
          });

          titleEl.appendChild(btn);
        }
      });
    };

    scanAndInject();

    try {
      formObserver = new MutationObserver(() => {
        scanAndInject();
        scheduleAboveOptionSync();
      });
      formObserver.observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
  }

  function ensureAboveOptionButton() {
    let btn = document.getElementById("gp-above-opt-btn");
    if (btn) return btn;
    btn = document.createElement("button");
    btn.id = "gp-above-opt-btn";
    btn.type = "button";
    btn.textContent = "Auto";
    btn.title = "Click to solve question & auto-select option";
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (btn.classList.contains("is-selected") && aboveOptDetected?.fullText === aboveOptSolvedKey && activeModal && lastSilentAnswerMarkdown) {
        activeModal.style.display = activeModal.style.display === "none" ? "flex" : "none";
        return;
      }
      btn.classList.remove("is-selected");
      btn.classList.add("is-solving");
      btn.textContent = "Solving...";
      const ok = directSolveVisibleQuestion(false, true);
      if (!ok) {
        btn.classList.remove("is-solving");
        btn.textContent = "Auto";
      }
    });
    document.body.appendChild(btn);

    let aboveOptProximityTimer = null;
    const onAboveMouseMove = (e) => {
      if (!btn.isConnected) {
        window.removeEventListener("mousemove", onAboveMouseMove);
        return;
      }
      if (btn.style.display === "none") {
        btn.classList.remove("is-near");
        return;
      }
      const r = btn.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const isNear =
        e.clientX >= r.left - 16 &&
        e.clientX <= r.right + 16 &&
        e.clientY >= r.top - 12 &&
        e.clientY <= r.bottom + 12;
      if (isNear) {
        if (aboveOptProximityTimer) {
          clearTimeout(aboveOptProximityTimer);
          aboveOptProximityTimer = null;
        }
        btn.classList.add("is-near");
      } else if (btn.classList.contains("is-near")) {
        if (!aboveOptProximityTimer) {
          aboveOptProximityTimer = setTimeout(() => {
            btn.classList.remove("is-near");
            aboveOptProximityTimer = null;
          }, 30);
        }
      }
    };
    window.addEventListener("mousemove", onAboveMouseMove, { passive: true, signal: gpSignal });
    document.addEventListener("mouseleave", () => btn.classList.remove("is-near"), { passive: true, signal: gpSignal });
    return btn;
  }

  function syncAboveOptionButton() {
    if (!isExtensionValid() || !document.body) return;
    const existingBtn = document.getElementById("gp-above-opt-btn");
    const hasVisibleFormBtn = Array.from(document.querySelectorAll(".gp-form-btn")).some(
      (b) => b.offsetWidth > 0 && b.offsetHeight > 0
    );
    if (hasVisibleFormBtn) {
      if (existingBtn) existingBtn.style.setProperty("display", "none", "important");
      return;
    }

    const detected = extractVisiblePageQuestion();
    aboveOptDetected = detected;
    if (!detected || !detected.firstOptionRect) {
      if (existingBtn) existingBtn.style.setProperty("display", "none", "important");
      return;
    }

    const btn = ensureAboveOptionButton();
    if (!btn.classList.contains("is-solving")) {
      if (detected.fullText !== aboveOptSolvedKey) {
        btn.classList.remove("is-selected");
        btn.textContent = "Auto";
      }
    }

    btn.style.setProperty("display", "inline-flex", "important");
    const optRect = detected.firstOptionRect;
    const btnW = Math.max(54, Math.round(btn.offsetWidth || 58));
    const topPx = Math.max(8, Math.round(optRect.top - 30));
    const leftPx = Math.min(
      Math.max(8, (window.innerWidth || 1280) - btnW - 12),
      Math.max(8, Math.round(optRect.right - btnW))
    );
    btn.style.top = `${topPx}px`;
    btn.style.left = `${leftPx}px`;
  }

  function scheduleAboveOptionSync() {
    if (aboveOptSyncTimer) clearTimeout(aboveOptSyncTimer);
    aboveOptSyncTimer = setTimeout(() => {
      aboveOptSyncTimer = null;
      syncAboveOptionButton();
    }, 120);
  }

  // Initialize
  function init() {
    safeStorageGet(["gp_auto_select_option", "gp_direct_no_crop"], (data) => {
      autoSelectEnabled = data.gp_auto_select_option !== false;
      directNoCropEnabled = data.gp_direct_no_crop !== false;
      syncInlineAutoSelectButton();
    });
    applyStealthAndUnblock();
    createKaterButton();
    initFormAssistant();
    syncAboveOptionButton();
    window.addEventListener("scroll", scheduleAboveOptionSync, { passive: true, capture: true, signal: gpSignal });
    window.addEventListener("resize", scheduleAboveOptionSync, { passive: true, signal: gpSignal });
    const aboveOptWatchTimer = setInterval(() => {
      if (typeof document !== "undefined" && !document.hidden) syncAboveOptionButton();
    }, 1200);
    gpSignal.addEventListener("abort", () => clearInterval(aboveOptWatchTimer));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true, signal: gpSignal });
  } else {
    init();
  }

  // Live sync across all open tabs without refreshing when settings change
  if (isExtensionValid() && chrome.storage?.onChanged) {
    try {
      const storageChangeListener = (changes, areaName) => {
        if (areaName !== "local") return;
        const watchedKeys = [
          "kater_always_hide",
          "disabled_globally",
          "disabled_host_" + location.hostname,
          "disabled_page_" + location.pathname,
          "gp_auto_select_option",
          "gp_direct_no_crop"
        ];
        if (Object.prototype.hasOwnProperty.call(changes, "gp_auto_select_option")) {
          autoSelectEnabled = changes.gp_auto_select_option.newValue !== false;
          syncInlineAutoSelectButton();
        }
        if (Object.prototype.hasOwnProperty.call(changes, "gp_direct_no_crop")) {
          directNoCropEnabled = changes.gp_direct_no_crop.newValue !== false;
        }
        if (watchedKeys.slice(0, 4).some((k) => Object.prototype.hasOwnProperty.call(changes, k))) {
          syncKaterVisibility();
          scheduleAboveOptionSync();
        }
      };
      chrome.storage.onChanged.addListener(storageChangeListener);
      gpSignal.addEventListener("abort", () => {
        try {
          chrome.storage.onChanged.removeListener(storageChangeListener);
        } catch (e) {}
      });
    } catch (e) {}
  }

  if (isExtensionValid() && chrome.runtime?.onMessage) {
    try {
      const messageListener = (message, _sender, sendResponse) => {
        const isTopFrame = (() => {
          try { return window.self === window.top; } catch (err) { return false; }
        })();
        if (!isTopFrame && typeof message?.action === "string" && message.action.startsWith("TRIGGER_")) {
          return false;
        }
        if (message.action === "TRIGGER_GP_SOLVE" && message.question) {
          let selScope = null;
          try {
            const s = window.getSelection();
            if (s && s.rangeCount > 0) {
              const anc = s.getRangeAt(0).commonAncestorContainer;
              const ancEl = anc?.nodeType === 1 ? anc : anc?.parentElement;
              selScope = ancEl?.closest("[class*='question' i], [class*='quiz' i], [role='listitem'], form, main, section, article") || ancEl || null;
            }
          } catch (err) {}
          lastSelectionContainer = selScope;
          lastCropRect = null;
          lastFormContainer = null;
          openModalAndSolve(message.question, null, null, 0, { allowAutoSelect: Boolean(selScope) });
        }
        if (message.action === "TRIGGER_GP_DIRECT_SOLVE") {
          directSolveVisibleQuestion(true);
        }
        if (message.action === "TRIGGER_GP_FORCE_CROP") {
          startScreenCropTool();
        }
        if (message.action === "TRIGGER_GP_CROP") {
          startScreenCropTool();
        }
        if (message.action === "TRIGGER_GP_CHAT") {
          openGpChatModal();
        }
        if (message.action === "SYNC_KATER_VISIBILITY") {
          syncKaterVisibility(false);
        }
        if (message.action === "RESTORE_KATER") {
          sessionStorage.removeItem("gp_sidebar_disabled");
          sessionStorage.removeItem("gp_restore_dismissed");
          document.getElementById("gp-restore-dock")?.remove();
          syncKaterVisibility(true);
        }
        if (typeof sendResponse === "function") {
          sendResponse({ ok: true, version: "2.8.75" });
        }
        return false;
      };
      chrome.runtime.onMessage.addListener(messageListener);
      gpSignal.addEventListener("abort", () => {
        try {
          chrome.runtime.onMessage.removeListener(messageListener);
        } catch (e) {}
      });
    } catch (e) {}
  }
})();
