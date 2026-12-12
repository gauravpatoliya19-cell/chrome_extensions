document.addEventListener("DOMContentLoaded", () => {
  const apiKeyInput = document.getElementById("apiKey");
  const modelSelect = document.getElementById("modelSelect");
  const saveBtn = document.getElementById("saveBtn");
  const useAutoApiBtn = document.getElementById("useAutoApiBtn");
  const activeEngineBadge = document.getElementById("activeEngineBadge");
  const statusEl = document.getElementById("status");

  const updateBadge = (keyStr) => {
    if (!activeEngineBadge) return;
    const cleaned = (keyStr || "").trim();
    if (cleaned.length > 16 && !/DEFAULT/i.test(cleaned)) {
      activeEngineBadge.style.background = "#eff6ff";
      activeEngineBadge.style.borderColor = "#bfdbfe";
      activeEngineBadge.style.color = "#1e40af";
      activeEngineBadge.textContent = "⚡ Active Engine: Personal Fast Key + Auto-API Backup";
    } else {
      activeEngineBadge.style.background = "#ecfdf5";
      activeEngineBadge.style.borderColor = "#a7f3d0";
      activeEngineBadge.style.color = "#065f46";
      activeEngineBadge.textContent = "✓ Active Engine: Auto-API ON (OVHcloud + Kilo AI + Pollinations)";
    }
  };

  chrome.storage.sync.get(["gp_api_key", "gp_model"], (syncData) => {
    chrome.storage.local.get(["gp_api_key", "gp_model", "gp_gemini_key"], (localData) => {
      const merged = { ...syncData, ...localData };
      const storedKey = (merged.gp_api_key || merged.gp_gemini_key || "").trim();
      const validKey = storedKey && !/DEFAULT/i.test(storedKey) ? storedKey : "";
      apiKeyInput.value = validKey;
      updateBadge(validKey);
      if (merged.gp_model && [...modelSelect.options].some((o) => o.value === merged.gp_model)) {
        modelSelect.value = merged.gp_model;
      }
    });
  });

  apiKeyInput.addEventListener("input", () => updateBadge(apiKeyInput.value));

  const saveSettings = (customKey) => {
    const key = typeof customKey === "string" ? customKey : apiKeyInput.value.trim();
    const model = modelSelect.value || "gemini-2.5-flash";
    updateBadge(key);

    chrome.storage.sync.set({ gp_api_key: key, gp_model: model }, () => {
      chrome.storage.local.set({ gp_api_key: key, gp_model: model, gp_gemini_key: key }, () => {
        const msg = key
          ? "✓ Personal Fast Key Saved! Unlimited fast mode active."
          : "✓ Auto-API ON! Multi-provider free AI is active (no key needed).";
        showStatus(msg, "success");
      });
    });
  };

  saveBtn.addEventListener("click", () => saveSettings());
  if (useAutoApiBtn) {
    useAutoApiBtn.addEventListener("click", () => {
      apiKeyInput.value = "";
      saveSettings("");
    });
  }

  function showStatus(text, type) {
    statusEl.textContent = text;
    statusEl.className = "status-msg " + type;
    setTimeout(() => {
      statusEl.className = "status-msg";
    }, 3000);
  }
});
