document.addEventListener("DOMContentLoaded", () => {
  const statusBadge = document.getElementById("statusBadge");
  const openSettings = document.getElementById("openSettings");
  const questionInput = document.getElementById("questionInput");
  const solveBtn = document.getElementById("solveBtn");
  const answerBox = document.getElementById("answerBox");
  const lastCutBox = document.getElementById("lastCutBox");
  const lastCutImg = document.getElementById("lastCutImg");

  // Show active AI mode & last cut image if stored
  statusBadge.className = "status-indicator status-ok";
  statusBadge.innerHTML = `<span>☁️</span><span>Cloud AI Backend Active</span>`;
  chrome.storage.local.get(["gp_api_key", "gp_gemini_key", "gp_backend_url"], (kData) => {
    const k = (kData.gp_api_key || kData.gp_gemini_key || "").trim();
    const bUrl = (kData.gp_backend_url || "https://chromeextensions-seven.vercel.app/api/solve").trim();
    if (k.length > 16 && !/DEFAULT/i.test(k)) {
      statusBadge.innerHTML = `<span>⚡</span><span>Personal Fast Key Active</span>`;
    } else if (/^https?:\/\//i.test(bUrl)) {
      statusBadge.innerHTML = `<span>☁️</span><span>Cloud AI Backend Active</span>`;
    } else {
      statusBadge.innerHTML = `<span>✓</span><span>Auto-API Active (Multi-Provider)</span>`;
    }
  });

  chrome.storage.local.get(["gp_last_cut_image"], (localData) => {
    if (localData.gp_last_cut_image) {
      lastCutImg.src = localData.gp_last_cut_image;
      lastCutBox.style.display = "block";
    }
  });

  openSettings.addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });

  const alwaysHideToggle = document.getElementById("alwaysHideKaterToggle");
  const autoSelectToggle = document.getElementById("autoSelectOptionToggle");
  const directNoCropToggle = document.getElementById("directNoCropToggle");
  const directSolvePopupBtn = document.getElementById("directSolvePopupBtn");
  const cropNowPopupBtn = document.getElementById("cropNowPopupBtn");
  const restoreKaterPopupBtn = document.getElementById("restoreKaterPopupBtn");

  chrome.storage.local.get(["kater_always_hide", "gp_auto_select_option", "gp_direct_no_crop"], (data) => {
    if (alwaysHideToggle) {
      alwaysHideToggle.checked = Boolean(data.kater_always_hide);
    }
    if (autoSelectToggle) {
      autoSelectToggle.checked = data.gp_auto_select_option !== false;
    }
    if (directNoCropToggle) {
      directNoCropToggle.checked = data.gp_direct_no_crop !== false;
    }
  });

  const clearHostPageDisablesAndBroadcast = (subAction, done) => {
    chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
      const keysToRemove = [];
      try {
        if (tabs[0]?.url && !tabs[0].url.startsWith("chrome-extension://")) {
          const u = new URL(tabs[0].url);
          keysToRemove.push("disabled_host_" + u.hostname, "disabled_page_" + u.pathname);
        }
      } catch (e) {}

      const apply = () => {
        chrome.storage.local.set({ kater_always_hide: false, disabled_globally: false }, () => {
          chrome.runtime.sendMessage({ action: "SYNC_KATER_ALL_TABS", subAction }, () => {
            if (done) done();
          });
        });
      };

      if (keysToRemove.length > 0) {
        chrome.storage.local.remove(keysToRemove, apply);
      } else {
        apply();
      }
    });
  };

  if (autoSelectToggle) {
    autoSelectToggle.addEventListener("change", () => {
      const enabled = autoSelectToggle.checked;
      chrome.storage.sync.set({ gp_auto_select_option: enabled });
      chrome.storage.local.set({ gp_auto_select_option: enabled });
    });
  }

  if (directNoCropToggle) {
    directNoCropToggle.addEventListener("change", () => {
      const enabled = directNoCropToggle.checked;
      chrome.storage.sync.set({ gp_direct_no_crop: enabled });
      chrome.storage.local.set({ gp_direct_no_crop: enabled });
    });
  }

  if (alwaysHideToggle) {
    alwaysHideToggle.addEventListener("change", () => {
      const alwaysHide = alwaysHideToggle.checked;
      if (alwaysHide) {
        chrome.storage.local.set({ kater_always_hide: true }, () => {
          chrome.runtime.sendMessage({
            action: "SYNC_KATER_ALL_TABS",
            subAction: "SYNC_KATER_VISIBILITY"
          });
        });
      } else {
        clearHostPageDisablesAndBroadcast("RESTORE_KATER");
      }
    });
  }

  const triggerActiveTabAction = (subAction, onDone) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs?.[0];
      chrome.runtime.sendMessage(
        {
          action: "TRIGGER_ACTIVE_TAB_ACTION",
          subAction,
          tabId: tab?.id || null,
          tabUrl: tab?.url || ""
        },
        (res) => onDone(res, chrome.runtime.lastError)
      );
    });
  };

  if (directSolvePopupBtn) {
    directSolvePopupBtn.addEventListener("click", () => {
      directSolvePopupBtn.disabled = true;
      directSolvePopupBtn.textContent = "Solving...";
      triggerActiveTabAction("TRIGGER_GP_DIRECT_SOLVE", () => {
        directSolvePopupBtn.disabled = false;
        directSolvePopupBtn.textContent = "⚡ Direct Solve";
        setTimeout(() => window.close(), 60);
      });
    });
  }

  if (cropNowPopupBtn) {
    cropNowPopupBtn.addEventListener("click", () => {
      cropNowPopupBtn.disabled = true;
      cropNowPopupBtn.textContent = "Opening Crop...";
      triggerActiveTabAction("TRIGGER_GP_FORCE_CROP", (res, lastErr) => {
        cropNowPopupBtn.disabled = false;
        cropNowPopupBtn.textContent = "✂️ Cut [G]";
        if (lastErr) {
          answerBox.style.display = "block";
          answerBox.textContent = "Please reload extension in chrome://extensions/ and refresh the page (F5).";
          return;
        }
        if (res && res.success) {
          setTimeout(() => window.close(), 60);
        } else {
          answerBox.style.display = "block";
          answerBox.textContent = res?.error || "Press F5 on this page first, or press G key directly on the page to cut.";
        }
      });
    });
  }

  if (restoreKaterPopupBtn) {
    restoreKaterPopupBtn.addEventListener("click", () => {
      if (alwaysHideToggle) alwaysHideToggle.checked = false;
      clearHostPageDisablesAndBroadcast("RESTORE_KATER", () => {
        restoreKaterPopupBtn.textContent = "✓ Shown!";
        setTimeout(() => {
          restoreKaterPopupBtn.textContent = "👁️ Show Kater";
        }, 1500);
      });
    });
  }

  const solveQuestionNow = () => {
    const question = questionInput.value.trim();
    if (!question) return;

    solveBtn.disabled = true;
    solveBtn.textContent = "Solving accurately...";
    answerBox.style.display = "block";
    answerBox.textContent = "Analyzing question...";

    chrome.runtime.sendMessage(
      { action: "SOLVE_QUESTION", question },
      (response) => {
        solveBtn.disabled = false;
        solveBtn.textContent = "⚡ Solve Question";

        if (!response) {
          answerBox.textContent = "Error: No response from background service.";
          return;
        }

        if (!response.success) {
          answerBox.textContent = response.error || "Failed to solve.";
          return;
        }

        answerBox.textContent = response.answer;
      }
    );
  };

  solveBtn.addEventListener("click", solveQuestionNow);

  // Handle fallback modes when opened from Chrome Web Store / restricted pages
  const params = new URLSearchParams(window.location.search);
  const mode = params.get("mode");
  if (mode === "autosolve") {
    chrome.storage.local.get(["gp_pending_question"], (res) => {
      if (res.gp_pending_question) {
        questionInput.value = res.gp_pending_question;
        chrome.storage.local.remove(["gp_pending_question"]);
        solveQuestionNow();
      }
    });
  } else if (mode === "chat") {
    questionInput.focus();
  } else if (mode === "restricted") {
    answerBox.style.display = "block";
    answerBox.textContent =
      "Chrome restricts floating icons & screen-crop scripts on Chrome Web Store (chromewebstore.google.com) and chrome:// pages. You can type/paste any question above, or select text on the page and right-click '✂️ Solve with GP [Q]'.";
    questionInput.focus();
  }
});
