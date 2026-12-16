document.addEventListener("DOMContentLoaded", () => {
  const apiKeyInput = document.getElementById("apiKey");
  const backendUrlInput = document.getElementById("backendUrl");
  const backendSecretInput = document.getElementById("backendSecret");
  const testBackendBtn = document.getElementById("testBackendBtn");
  const backendStatusEl = document.getElementById("backendStatus");
  const modelSelect = document.getElementById("modelSelect");
  const autoSelectCheckbox = document.getElementById("autoSelectOption");
  const directNoCropCheckbox = document.getElementById("directNoCropOption");
  const saveBtn = document.getElementById("saveBtn");
  const useAutoApiBtn = document.getElementById("useAutoApiBtn");
  const activeEngineBadge = document.getElementById("activeEngineBadge");
  const statusEl = document.getElementById("status");

  const DEFAULT_BACKEND = "https://chromeextensions-seven.vercel.app/api/solve";

  const updateBadge = (keyStr, urlStr) => {
    if (!activeEngineBadge) return;
    const cleanedKey = (keyStr || "").trim();
    const cleanedUrl = (urlStr || DEFAULT_BACKEND).trim();
    if (cleanedKey.length > 16 && !/DEFAULT/i.test(cleanedKey)) {
      activeEngineBadge.style.background = "#eff6ff";
      activeEngineBadge.style.borderColor = "#bfdbfe";
      activeEngineBadge.style.color = "#1e40af";
      activeEngineBadge.textContent = "⚡ Active Engine: Personal Fast Key + Cloud/Auto-API Backup";
    } else if (/^https?:\/\//i.test(cleanedUrl)) {
      activeEngineBadge.style.background = "#f5f3ff";
      activeEngineBadge.style.borderColor = "#ddd6fe";
      activeEngineBadge.style.color = "#5b21b6";
      activeEngineBadge.textContent = "☁️ Active Engine: Vercel Cloud AI Backend + Auto-API Backup";
    } else {
      activeEngineBadge.style.background = "#ecfdf5";
      activeEngineBadge.style.borderColor = "#a7f3d0";
      activeEngineBadge.style.color = "#065f46";
      activeEngineBadge.textContent = "✓ Active Engine: Auto-API ON (OVHcloud + Kilo AI + Pollinations)";
    }
  };

  chrome.storage.sync.get(["gp_api_key", "gp_model", "gp_backend_url", "gp_backend_secret", "gp_auto_select_option", "gp_direct_no_crop"], (syncData) => {
    chrome.storage.local.get(["gp_api_key", "gp_model", "gp_gemini_key", "gp_backend_url", "gp_backend_secret", "gp_auto_select_option", "gp_direct_no_crop"], (localData) => {
      const merged = { ...syncData, ...localData };
      const storedKey = (merged.gp_api_key || merged.gp_gemini_key || "").trim();
      const validKey = storedKey && !/DEFAULT/i.test(storedKey) ? storedKey : "";
      const storedUrl = (merged.gp_backend_url || DEFAULT_BACKEND).trim();
      const storedSecret = (merged.gp_backend_secret || "").trim();

      apiKeyInput.value = validKey;
      if (backendUrlInput) backendUrlInput.value = storedUrl;
      if (backendSecretInput) backendSecretInput.value = storedSecret;
      updateBadge(validKey, storedUrl);
      if (autoSelectCheckbox) {
        autoSelectCheckbox.checked = merged.gp_auto_select_option !== false;
      }
      if (directNoCropCheckbox) {
        directNoCropCheckbox.checked = merged.gp_direct_no_crop !== false;
      }
      if (merged.gp_model && [...modelSelect.options].some((o) => o.value === merged.gp_model)) {
        modelSelect.value = merged.gp_model;
      }
    });
  });

  apiKeyInput.addEventListener("input", () => updateBadge(apiKeyInput.value, backendUrlInput?.value));
  backendUrlInput?.addEventListener("input", () => updateBadge(apiKeyInput.value, backendUrlInput.value));

  const saveSettings = (customKey) => {
    const key = typeof customKey === "string" ? customKey : apiKeyInput.value.trim();
    const backendUrl = (backendUrlInput?.value || "").trim();
    const backendSecret = (backendSecretInput?.value || "").trim();
    const model = modelSelect.value || "gemini-2.5-flash";
    const autoSelectOption = autoSelectCheckbox ? Boolean(autoSelectCheckbox.checked) : true;
    const directNoCropOption = directNoCropCheckbox ? Boolean(directNoCropCheckbox.checked) : true;
    updateBadge(key, backendUrl);

    const payload = {
      gp_api_key: key,
      gp_model: model,
      gp_backend_url: backendUrl,
      gp_backend_secret: backendSecret,
      gp_auto_select_option: autoSelectOption,
      gp_direct_no_crop: directNoCropOption
    };
    chrome.storage.sync.set(payload, () => {
      chrome.storage.local.set({ ...payload, gp_gemini_key: key }, () => {
        const msg = key
          ? "✓ Personal Fast Key Saved!"
          : /^https?:\/\//i.test(backendUrl)
            ? "✓ Cloud AI Backend URL Saved!"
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

  if (testBackendBtn) {
    testBackendBtn.addEventListener("click", async () => {
      let raw = (backendUrlInput?.value || "").trim().replace(/\/+$/, "");
      if (!/^https?:\/\//i.test(raw)) {
        backendStatusEl.textContent = "Enter a valid https:// URL first.";
        backendStatusEl.style.color = "#dc2626";
        return;
      }
      const healthUrl = raw.replace(/\/api\/solve$/i, "") + "/api/health";
      backendStatusEl.textContent = "Testing...";
      backendStatusEl.style.color = "#64748b";
      try {
        const r = await fetch(healthUrl);
        const d = await r.json();
        if (r.ok && d.ok) {
          const keys = Object.entries(d.configuredKeys || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k}:${v}`).join(", ");
          backendStatusEl.textContent = keys ? `✓ Connected (${keys})` : "✓ Connected (Auto-API active)";
          backendStatusEl.style.color = "#059669";
        } else {
          backendStatusEl.textContent = `HTTP ${r.status}`;
          backendStatusEl.style.color = "#dc2626";
        }
      } catch (e) {
        backendStatusEl.textContent = "Connection failed: " + (e?.message || "error");
        backendStatusEl.style.color = "#dc2626";
      }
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
