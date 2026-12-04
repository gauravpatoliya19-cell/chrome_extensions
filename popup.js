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

  const restoreKaterPopupBtn = document.getElementById("restoreKaterPopupBtn");
  if (restoreKaterPopupBtn) {
    restoreKaterPopupBtn.addEventListener("click", () => {
      chrome.storage.local.set({ disabled_globally: false });
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]?.id) {
          chrome.tabs.sendMessage(tabs[0].id, { action: "RESTORE_KATER" });
        }
      });
      restoreKaterPopupBtn.textContent = "✓ Restored!";
      setTimeout(() => {
        restoreKaterPopupBtn.textContent = "✂️ Restore Scissors Icon on Page";
      }, 1500);
    });
  }

  solveBtn.addEventListener("click", () => {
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
  });
});
