document.addEventListener("DOMContentLoaded", () => {
  const statusBadge = document.getElementById("statusBadge");
  const openSettings = document.getElementById("openSettings");
  const questionInput = document.getElementById("questionInput");
  const solveBtn = document.getElementById("solveBtn");
  const answerBox = document.getElementById("answerBox");
  const lastCutBox = document.getElementById("lastCutBox");
  const lastCutImg = document.getElementById("lastCutImg");

  // Show status & last cut image if stored
  statusBadge.className = "status-indicator status-ok";
  statusBadge.innerHTML = `<span>✓</span><span>Default Auto-Key Active (Ready)</span>`;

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
  const cropNowPopupBtn = document.getElementById("cropNowPopupBtn");
  const restoreKaterPopupBtn = document.getElementById("restoreKaterPopupBtn");

  chrome.storage.local.get(["kater_always_hide"], (data) => {
    if (alwaysHideToggle) {
      alwaysHideToggle.checked = Boolean(data.kater_always_hide);
    }
  });

  if (alwaysHideToggle) {
    alwaysHideToggle.addEventListener("change", () => {
      const alwaysHide = alwaysHideToggle.checked;
      const updateObj = alwaysHide
        ? { kater_always_hide: true }
        : { kater_always_hide: false, disabled_globally: false };
      chrome.storage.local.set(updateObj, () => {
        chrome.runtime.sendMessage({
          action: "SYNC_KATER_ALL_TABS",
          subAction: "SYNC_KATER_VISIBILITY"
        });
      });
    });
  }

  if (cropNowPopupBtn) {
    cropNowPopupBtn.addEventListener("click", () => {
      chrome.runtime.sendMessage(
        { action: "TRIGGER_ACTIVE_TAB_ACTION", subAction: "TRIGGER_GP_CROP" },
        () => window.close()
      );
    });
  }

  if (restoreKaterPopupBtn) {
    restoreKaterPopupBtn.addEventListener("click", () => {
      if (alwaysHideToggle) alwaysHideToggle.checked = false;
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const keysToRemove = [];
        try {
          if (tabs[0]?.url) {
            const u = new URL(tabs[0].url);
            keysToRemove.push("disabled_host_" + u.hostname, "disabled_page_" + u.pathname);
          }
        } catch (e) {}

        const finishRestore = () => {
          chrome.storage.local.set({ kater_always_hide: false, disabled_globally: false }, () => {
            chrome.runtime.sendMessage({
              action: "SYNC_KATER_ALL_TABS",
              subAction: "RESTORE_KATER"
            });
          });
        };

        if (keysToRemove.length > 0) {
          chrome.storage.local.remove(keysToRemove, finishRestore);
        } else {
          finishRestore();
        }
      });

      restoreKaterPopupBtn.textContent = "✓ Shown!";
      setTimeout(() => {
        restoreKaterPopupBtn.textContent = "👁️ Show Kater";
      }, 1500);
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
