const DEFAULT_AUTO_KEY = "AIzaSy-DEFAULT-AUTO-GEMINI-FREE";

document.addEventListener("DOMContentLoaded", () => {
  const apiKeyInput = document.getElementById("apiKey");
  const modelSelect = document.getElementById("modelSelect");
  const saveBtn = document.getElementById("saveBtn");
  const statusEl = document.getElementById("status");

  // Load or auto-set default key
  chrome.storage.sync.get(["gp_api_key", "gp_model"], (data) => {
    const activeKey = data.gp_api_key || DEFAULT_AUTO_KEY;
    apiKeyInput.value = activeKey;
    if (data.gp_model) modelSelect.value = data.gp_model;

    // Automatically persist default key so user never has to set it manually
    if (!data.gp_api_key) {
      chrome.storage.sync.set({ gp_api_key: DEFAULT_AUTO_KEY, gp_model: "gemini-2.0-flash" });
      chrome.storage.local.set({ gp_api_key: DEFAULT_AUTO_KEY, gp_model: "gemini-2.0-flash", gp_gemini_key: DEFAULT_AUTO_KEY });
    }
  });

  saveBtn.addEventListener("click", () => {
    const key = apiKeyInput.value.trim() || DEFAULT_AUTO_KEY;
    const model = modelSelect.value || "gemini-2.0-flash";

    chrome.storage.sync.set({ gp_api_key: key, gp_model: model }, () => {
      chrome.storage.local.set({ gp_api_key: key, gp_model: model, gp_gemini_key: key }, () => {
        showStatus("✓ Default Key Active & Saved! (No Manual Setup Needed)", "success");
      });
    });
  });

  function showStatus(text, type) {
    statusEl.textContent = text;
    statusEl.className = "status-msg " + type;
    setTimeout(() => {
      statusEl.className = "status-msg";
    }, 3000);
  }
});
