document.addEventListener("DOMContentLoaded", () => {
  const apiKeyInput = document.getElementById("apiKey");
  const modelSelect = document.getElementById("modelSelect");
  const saveBtn = document.getElementById("saveBtn");
  const statusEl = document.getElementById("status");

  chrome.storage.sync.get(["gp_api_key", "gp_model"], (syncData) => {
    chrome.storage.local.get(["gp_api_key", "gp_model", "gp_gemini_key"], (localData) => {
      const merged = { ...syncData, ...localData };
      const storedKey = (merged.gp_api_key || merged.gp_gemini_key || "").trim();
      apiKeyInput.value = storedKey && !/DEFAULT/i.test(storedKey) ? storedKey : "";
      if (merged.gp_model && [...modelSelect.options].some((o) => o.value === merged.gp_model)) {
        modelSelect.value = merged.gp_model;
      }
    });
  });

  saveBtn.addEventListener("click", () => {
    const key = apiKeyInput.value.trim();
    const model = modelSelect.value || "gemini-2.5-flash";

    chrome.storage.sync.set({ gp_api_key: key, gp_model: model }, () => {
      chrome.storage.local.set({ gp_api_key: key, gp_model: model, gp_gemini_key: key }, () => {
        const msg = key
          ? "✓ Personal Fast Key Saved! Unlimited fast mode active."
          : "✓ Saved! Built-in Free AI (Zero-Key Auto) active.";
        showStatus(msg, "success");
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
