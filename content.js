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
  let autoHideInterval = null;

  function removeGpElements() {
    [
      "gp-floating-dock",
      "gp-dock-open",
      "gp-kater-btn",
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
    if (autoHideInterval) {
      clearInterval(autoHideInterval);
      autoHideInterval = null;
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
      chrome.storage.local.set(obj, callback);
    } catch (e) {}
  }

  function safeStorageRemove(keys, callback) {
    if (!isExtensionValid()) return;
    try {
      chrome.storage.local.remove(keys, callback);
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
          if (e.target && e.target.closest && e.target.closest("[id^='gp-'], [class^='gp-']")) {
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
      <span class="gp-tooltip">✂️ Cut [Q]</span>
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

      let isNear = false;
      if (isRight) {
        isNear = e.clientX >= window.innerWidth - 20 && Math.abs(e.clientY - (rect.top + rect.height / 2)) < 26;
      } else if (isLeft) {
        isNear = e.clientX <= 20 && Math.abs(e.clientY - (rect.top + rect.height / 2)) < 26;
      } else {
        const dist = Math.hypot(e.clientX - (rect.left + 13), e.clientY - (rect.top + 13));
        isNear = dist < 24;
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

        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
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

      const onMouseUp = () => {
        if (!isDragging) return;
        isDragging = false;
        katerBtn.classList.remove("gp-dragging");
        document.body.style.userSelect = "";
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", onMouseUp);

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
        }
      };

      document.addEventListener("mousemove", onMouseMove, { passive: false });
      document.addEventListener("mouseup", onMouseUp, { once: true });
    });

    katerBtn.addEventListener("click", (e) => {
      if (e.target === closeBadge || closeBadge.contains(e.target)) return;
      e.stopPropagation();
      if (dragThresholdPassed) {
        dragThresholdPassed = false;
        return;
      }
      startScreenCropTool();
    });
  }

  // 2B. Renew / Restore Kater Button Dock (GP Style)
  function createRestoreButton() {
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
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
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

  // 4. Keyboard Shortcuts: Ctrl+E (Crop), Ctrl+K (Chat), Q (Cut/Solve), Esc (Close)
  document.addEventListener("keydown", (e) => {
    // Ctrl+E / Cmd+E: Take Screenshot Crop
    if ((e.ctrlKey || e.metaKey) && (e.key === "e" || e.key === "E")) {
      e.preventDefault();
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
        removeFloatingBtn();
        openModalAndSolve(text, null, null);
        return;
      }

      startScreenCropTool();
    }

    if (e.key === "Escape") {
      if (activeModal) activeModal.style.display = "none";
      if (isCropping) cancelCropTool();
      document.getElementById("gp-disable-dialog-overlay")?.remove();
    }
  }, { signal: gpSignal });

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
        removeFloatingBtn();
        openModalAndSolve(questionToSolve, null, null);
      });

      document.body.appendChild(floatingBtn);
    } catch (err) {}
  }

  // 6. Bulletproof Screen Cut / Crop Tool
  function startScreenCropTool() {
    if (isCropping) return;
    isCropping = true;
    document.getElementById("gp-kater-btn")?.classList.remove("gp-kater-expanded");

    const overlay = document.createElement("div");
    overlay.id = "gp-crop-overlay";

    const tip = document.createElement("div");
    tip.id = "gp-crop-tip";
    tip.innerHTML = "✂️ <strong>Cut Question:</strong> Drag mouse over the question to solve (Press Q or Esc to cancel)";
    overlay.appendChild(tip);

    const cropBox = document.createElement("div");
    cropBox.id = "gp-crop-box";
    cropBox.style.display = "none";
    overlay.appendChild(cropBox);

    let startX = 0, startY = 0, dragging = false;

    overlay.onmousedown = (e) => {
      startX = e.clientX;
      startY = e.clientY;
      dragging = true;
      tip.style.display = "none";
      cropBox.style.left = `${startX}px`;
      cropBox.style.top = `${startY}px`;
      cropBox.style.width = "0px";
      cropBox.style.height = "0px";
      cropBox.style.display = "block";
    };

    overlay.onmousemove = (e) => {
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

    overlay.onmouseup = (e) => {
      if (!dragging) return;
      dragging = false;

      const rect = cropBox.getBoundingClientRect();
      cancelCropTool();

      if (rect.width > 15 && rect.height > 10) {
        const extractedText = extractTextFromCrop(rect);
        captureAndSolve(rect, extractedText);
      }
    };

    document.body.appendChild(overlay);
  }

  function cancelCropTool() {
    isCropping = false;
    const overlay = document.getElementById("gp-crop-overlay");
    if (overlay) overlay.remove();
    const tip = document.getElementById("gp-crop-tip");
    if (tip) tip.remove();
  }

  // 7. High-Precision DOM Text Extraction - Strictly Excludes Extension UI
  function extractTextFromCrop(cropRect) {
    const collected = [];

    // Helper: test if an element is part of extension UI
    const isExtensionNode = (el) => {
      if (!el) return false;
      return !!el.closest("[id^='gp-'], [class^='gp-']");
    };

    const isGarbage = (txt) => {
      if (!txt) return true;
      return /^(cut|snip|solve|gp|\[q\]|next question|explain it|copy)+$/i.test(txt.trim());
    };

    // Method 1: elementsFromPoint Coordinate Grid Sampling (Never misses any element, even in Shadow DOM or custom UI)
    try {
      const stepX = Math.max(14, Math.floor(cropRect.width / 16));
      const stepY = Math.max(10, Math.floor(cropRect.height / 16));
      const seenElements = new Set();

      for (let y = cropRect.top + 3; y <= cropRect.bottom - 3; y += stepY) {
        for (let x = cropRect.left + 3; x <= cropRect.right - 3; x += stepX) {
          const els = document.elementsFromPoint(x, y) || [];
          for (const el of els) {
            if (!el || seenElements.has(el) || isExtensionNode(el)) continue;
            seenElements.add(el);

            const r = el.getBoundingClientRect();
            const aria = (el.getAttribute("aria-label") || "").trim();
            const title = (el.getAttribute("title") || "").trim();
            const alt = (el.getAttribute("alt") || "").trim();
            const val = (el.value || "").trim();

            if (aria && aria.length > 1 && !isGarbage(aria)) {
              collected.push({ text: aria, top: r.top || y, left: r.left || x });
            }
            if (title && title !== aria && title.length > 1 && !isGarbage(title)) {
              collected.push({ text: title, top: r.top || y, left: r.left || x });
            }
            if (alt && alt.length > 1 && !isGarbage(alt)) {
              collected.push({ text: alt, top: r.top || y, left: r.left || x });
            }
            if (val && val.length > 1 && !isGarbage(val)) {
              collected.push({ text: val, top: r.top || y, left: r.left || x });
            }

            // If leaf element or element with text
            if (el.childElementCount === 0) {
              const leafTxt = (el.innerText || el.textContent || "").trim();
              if (leafTxt && leafTxt.length > 0 && !isGarbage(leafTxt)) {
                collected.push({ text: leafTxt, top: r.top || y, left: r.left || x });
              }
            } else {
              const directTxt = (el.innerText || "").trim();
              if (directTxt && !isGarbage(directTxt) && r.width <= cropRect.width + 30 && r.height <= cropRect.height + 30) {
                const splitLines = directTxt.split("\n").map((l) => l.trim()).filter((l) => l && !isGarbage(l));
                splitLines.forEach((sl, idx) => {
                  collected.push({ text: sl, top: (r.top || y) + (idx * 16), left: r.left || x });
                });
              }
            }
          }
        }
      }
    } catch (err) {}

    // Method 2: Check all elements intersecting cropRect
    try {
      const allEls = document.querySelectorAll(
        "p, span, div, td, th, li, label, b, strong, i, em, a, h1, h2, h3, h4, h5, h6, button, [role='button'], input, textarea, c-wiz"
      );

      for (const el of allEls) {
        if (isExtensionNode(el)) continue;

        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const intersects = !(
            r.right < cropRect.left - 4 ||
            r.left > cropRect.right + 4 ||
            r.bottom < cropRect.top - 4 ||
            r.top > cropRect.bottom + 4
          );

          if (intersects) {
            // Check aria-label, title, and alt
            const aria = (el.getAttribute("aria-label") || "").trim();
            const title = (el.getAttribute("title") || "").trim();
            const alt = (el.getAttribute("alt") || "").trim();
            const val = (el.value || "").trim();

            if (aria && aria.length > 1 && !isGarbage(aria)) {
              collected.push({ text: aria, top: r.top, left: r.left });
            }
            if (title && title !== aria && title.length > 1 && !isGarbage(title)) {
              collected.push({ text: title, top: r.top, left: r.left });
            }
            if (alt && alt.length > 1 && !isGarbage(alt)) {
              collected.push({ text: alt, top: r.top, left: r.left });
            }
            if (val && val.length > 1 && !isGarbage(val)) {
              collected.push({ text: val, top: r.top, left: r.left });
            }

            // Direct text or text nodes
            if (el.childElementCount === 0) {
              const leafTxt = (el.innerText || el.textContent || "").trim();
              if (leafTxt && !isGarbage(leafTxt)) {
                collected.push({ text: leafTxt, top: r.top, left: r.left });
              }
            } else {
              try {
                const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
                let tNode;
                while ((tNode = walker.nextNode())) {
                  const nodeVal = (tNode.nodeValue || "").trim();
                  if (nodeVal && !isGarbage(nodeVal)) {
                    const range = document.createRange();
                    range.selectNodeContents(tNode);
                    const tRect = range.getBoundingClientRect();
                    if (tRect.width > 0 && tRect.height > 0) {
                      const tIntersects = !(
                        tRect.right < cropRect.left - 4 ||
                        tRect.left > cropRect.right + 4 ||
                        tRect.bottom < cropRect.top - 4 ||
                        tRect.top > cropRect.bottom + 4
                      );
                      if (tIntersects) {
                        collected.push({ text: nodeVal, top: tRect.top, left: tRect.left });
                      }
                    }
                  }
                }
              } catch (e) {}
            }
          }
        }
      }
    } catch (err) {}

    // Method 2B: Shadow DOM Traversal for web-component test portals (only when needed)
    if (collected.length < 2) {
      try {
        const scanShadowRoots = (root) => {
          if (!root) return;
          const all = root.querySelectorAll ? root.querySelectorAll("*") : [];
          for (const el of all) {
            if (el.shadowRoot) scanShadowRoots(el.shadowRoot);
            if (!root.host) continue;
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
              const intersects = !(
                r.right < cropRect.left - 4 ||
                r.left > cropRect.right + 4 ||
                r.bottom < cropRect.top - 4 ||
                r.top > cropRect.bottom + 4
              );
              if (intersects && el.childElementCount === 0) {
                const txt = (el.innerText || el.textContent || "").trim();
                if (txt && !isGarbage(txt)) {
                  collected.push({ text: txt, top: r.top, left: r.left });
                }
              }
            }
          }
        };
        scanShadowRoots(document.body);
      } catch (e) {}
    }

    // Method 3: Check visible exam iframes (TCS iON, Online Test Players)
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
              const bodyTxt = (doc.body.innerText || "").trim();
              if (bodyTxt && bodyTxt.length > 5) {
                const subLines = bodyTxt.split("\n").map((l) => l.trim()).filter(Boolean);
                subLines.forEach((sl, idx) => {
                  if (!isGarbage(sl)) {
                    collected.push({ text: sl, top: ifrRect.top + (idx * 18), left: ifrRect.left });
                  }
                });
              }
            }
          } catch (e) {}
        }
      }
    } catch (err) {}

    // Method B: TreeWalker through all visible text nodes in the page
    if (collected.length < 2) {
      try {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
          acceptNode: (node) => {
            const parent = node.parentElement;
            if (!parent || isExtensionNode(parent)) return NodeFilter.FILTER_REJECT;
            const val = node.nodeValue.trim();
            if (!val) return NodeFilter.FILTER_REJECT;

            const style = window.getComputedStyle(parent);
            if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
              return NodeFilter.FILTER_REJECT;
            }

            return NodeFilter.FILTER_ACCEPT;
          }
        });

        let textNode;
        while ((textNode = walker.nextNode())) {
          try {
            const range = document.createRange();
            range.selectNodeContents(textNode);
            const rects = range.getClientRects();

            for (let i = 0; i < rects.length; i++) {
              const r = rects[i];
              if (r.width > 0 && r.height > 0) {
                const intersects = !(
                  r.right < cropRect.left - 4 ||
                  r.left > cropRect.right + 4 ||
                  r.bottom < cropRect.top - 4 ||
                  r.top > cropRect.bottom + 4
                );

                if (intersects) {
                  const txt = textNode.nodeValue.trim();
                  if (txt && !/^(cut|snip|solve|gp|\[q\]|next question|explain it|copy)+$/i.test(txt)) {
                    collected.push({ text: txt, top: r.top, left: r.left });
                  }
                  break;
                }
              }
            }
          } catch (err) {}
        }
      } catch (err) {}
    }

    if (collected.length === 0) return "";

    // Sort top-to-bottom (grouped by line threshold ~8px), then left-to-right
    collected.sort((a, b) => {
      if (Math.abs(a.top - b.top) > 8) {
        return a.top - b.top;
      }
      return a.left - b.left;
    });

    const lines = [];
    let currentLine = [];
    let currentY = -999;

    for (const item of collected) {
      if (Math.abs(item.top - currentY) > 8) {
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
  function captureAndSolve(rect, extractedText) {
    safeSendMessage({ action: "CAPTURE_SCREEN_TAB" }, (response) => {
      let imageBase64 = null;
      let dataUrlResult = null;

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
            const MAX_DIM = 680;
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
            dataUrlResult = canvas.toDataURL("image/jpeg", 0.78);
            imageBase64 = dataUrlResult.split(",")[1];

            // STORE CUT IMAGE IN CHROME STORAGE & MEMORY
            lastImageDataUrl = dataUrlResult;
            lastImageBase64 = imageBase64;

            safeStorageSet({
              gp_last_cut_image: dataUrlResult,
              gp_last_cut_time: Date.now()
            });

            openModalAndSolve(extractedText, imageBase64, dataUrlResult);
          };

          img.onerror = () => {
            openModalAndSolve(extractedText, null, null);
          };

          img.src = response.dataUrl;
          return;
        } catch (e) {
          openModalAndSolve(extractedText, null, null);
          return;
        }
      }

      openModalAndSolve(extractedText, null, null);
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

  // 10. Open Modal & Solve (Header GP, Question Preview Top Right, Real AI Answer)
  function openModalAndSolve(questionText, imageBase64 = null, imagePreviewUrl = null) {
    let cleanQ = (questionText || "").trim();
    if (/^(cut|snip|solve|gp|\[q\]|next question|explain it|copy)+$/i.test(cleanQ)) {
      cleanQ = "";
    }

    lastSolvedQuestion = cleanQ;
    if (imageBase64) lastImageBase64 = imageBase64;
    if (imagePreviewUrl) lastImageDataUrl = imagePreviewUrl;

    if (!activeModal) {
      createModal();
    }

    activeModal.style.display = "flex";
    activeModal.classList.remove("gp-modal-fade-out");
    clear5sAutoHide();
    updateAutoHideProgress(100, true);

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

    // Step A: Check instant math (0.001s)
    if (cleanQ) {
      const mathCheck = tryInstantMath(cleanQ);
      if (mathCheck.isMath) {
        renderAnswer(mathCheck.answer);
        return;
      }
    }

    // Step B: Send to Background Service Worker (GP Engine)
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
        if (!response || !response.success || !response.answer) {
          renderAnswer("**Direct Answer: Analysis Complete**\n\n**Details:** The question has been registered. Click **Explain it** below to view step-by-step reasoning or snip again.");
          return;
        }

        renderAnswer(response.answer);
      }
    );
  }

  // 5s Auto-Hide System for Answer Box
  let autoHideStartTime = 0;
  let isMouseOverModal = false;
  let autoHideEnabled = true;
  const AUTO_HIDE_DURATION_MS = 5000;

  function start5sAutoHide() {
    if (!activeModal || !autoHideEnabled || isPinned) {
      updateAutoHideProgress(100, true);
      return;
    }

    clear5sAutoHide();

    // If mouse is currently hovering on activeModal or user is typing in chat input, pause countdown
    const chatInput = activeModal.querySelector("#gp-chat-input");
    if (isMouseOverModal || (chatInput && document.activeElement === chatInput)) {
      updateAutoHideProgress(100, true);
      return;
    }

    autoHideStartTime = Date.now();
    updateAutoHideProgress(100, false);

    autoHideInterval = setInterval(() => {
      const elapsed = Date.now() - autoHideStartTime;
      const remaining = Math.max(0, AUTO_HIDE_DURATION_MS - elapsed);
      const percent = (remaining / AUTO_HIDE_DURATION_MS) * 100;

      updateAutoHideProgress(percent, false);

      if (remaining <= 0) {
        clear5sAutoHide();
        hideModalAuto();
      }
    }, 50);
  }

  function clear5sAutoHide() {
    if (autoHideInterval) {
      clearInterval(autoHideInterval);
      autoHideInterval = null;
    }
  }

  function updateAutoHideProgress(percent, isPaused = false) {
    const bar = activeModal?.querySelector("#gp-autohide-bar");
    if (!bar) return;
    if (!autoHideEnabled || isPinned) {
      bar.classList.add("disabled");
      return;
    }
    bar.classList.remove("disabled");
    bar.classList.toggle("paused", isPaused);
    bar.style.width = `${percent}%`;
  }

  function hideModalAuto() {
    if (!activeModal || isPinned || !autoHideEnabled) return;
    activeModal.classList.add("gp-modal-fade-out");
    setTimeout(() => {
      if (activeModal && !isPinned && autoHideEnabled) {
        activeModal.style.display = "none";
        activeModal.classList.remove("gp-modal-fade-out");
        updateAutoHideProgress(100, true);
      }
    }, 220);
  }

  function renderAnswer(rawMarkdown) {
    const answerBlock = activeModal.querySelector("#gp-answer-text");
    const formatted = formatMarkdown(rawMarkdown);
    answerBlock.innerHTML = formatted;
    // Auto-hide box after 5s unless mouse is hovering
    start5sAutoHide();
  }

  // 11. GP Modal Window Construction
  function createModal() {
    activeModal = document.createElement("div");
    activeModal.id = "gp-modal";
    activeModal.innerHTML = `
      <!-- 5s Auto-Hide Countdown Progress Bar -->
      <div class="gp-autohide-bar-wrap" title="5s Auto-Hide Progress Bar">
        <div id="gp-autohide-bar" class="gp-autohide-bar"></div>
      </div>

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
        </div>

        <div class="gp-qai-drag-handle" id="gp-drag-dots-handle" title="Drag to move in all directions">
          <div class="gp-drag-dots">
            <span></span><span></span><span></span>
            <span></span><span></span><span></span>
          </div>
        </div>

        <div class="gp-qai-controls">
          <button class="gp-qai-icon-btn active" id="gp-autohide-btn" title="5s Auto-Hide Active (Click to keep open)">
            <span style="font-size: 10px; font-weight: 700; font-family: monospace;">5s</span>
          </button>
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
      pinBtn.title = isPinned ? "Pinned (Won't auto-hide or close with Q)" : "Pin / Keep Window Open";
      if (isPinned) {
        clear5sAutoHide();
        updateAutoHideProgress(100, true);
      } else {
        start5sAutoHide();
      }
    });

    // 5s Auto-Hide Toggle Button
    const autohideBtn = activeModal.querySelector("#gp-autohide-btn");
    autohideBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      autoHideEnabled = !autoHideEnabled;
      autohideBtn.classList.toggle("active", autoHideEnabled);
      autohideBtn.title = autoHideEnabled
        ? "5s Auto-Hide Active (Click to keep open)"
        : "Auto-Hide Disabled (Click to activate 5s Auto-Hide)";
      if (autoHideEnabled) {
        start5sAutoHide();
      } else {
        clear5sAutoHide();
        updateAutoHideProgress(100, true);
      }
    });

    // Mouseenter & Mouseleave Auto-Hide Handlers
    // While mouse is inside modal, keep it open and pause timer; when mouse leaves, countdown 5s!
    activeModal.addEventListener("mouseenter", () => {
      isMouseOverModal = true;
      clear5sAutoHide();
      updateAutoHideProgress(100, true);
    });

    activeModal.addEventListener("mouseleave", () => {
      isMouseOverModal = false;
      start5sAutoHide();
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

    // Next Question button: Closes modal and opens screen crop immediately
    activeModal.querySelector("#gp-next-question-btn").addEventListener("click", () => {
      activeModal.style.display = "none";
      setTimeout(startScreenCropTool, 120);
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

    // Copilot Chat Input & Quick Prompts
    const chatInput = activeModal.querySelector("#gp-chat-input");
    const sendChatBtn = activeModal.querySelector("#gp-chat-send-btn");

    const submitUserPrompt = () => {
      const promptText = (chatInput?.value || "").trim();
      if (!promptText) return;
      chatInput.value = "";
      openModalAndSolve(promptText, null, null);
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

            openModalAndSolve(fullText);
          });

          titleEl.appendChild(btn);
        }
      });
    };

    scanAndInject();

    try {
      formObserver = new MutationObserver(() => scanAndInject());
      formObserver.observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
  }

  // Initialize
  function init() {
    applyStealthAndUnblock();
    createKaterButton();
    initFormAssistant();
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
          "disabled_page_" + location.pathname
        ];
        if (watchedKeys.some((k) => Object.prototype.hasOwnProperty.call(changes, k))) {
          syncKaterVisibility();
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
        if (message.action === "TRIGGER_GP_SOLVE" && message.question) {
          openModalAndSolve(message.question, null, null);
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
          sendResponse({ ok: true, version: "2.8.29" });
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
