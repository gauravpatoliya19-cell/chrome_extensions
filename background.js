// Background Service Worker - GP AI Exam Solver (v2.8.49)
// Default Vercel AI Backend + Multi-Provider Auto-API Fallback

const GP_SCRIPT_VERSION = "2.8.74";
const DEFAULT_GP_BACKEND_URL = "https://chromeextensions-seven.vercel.app/api/solve";

function isInjectableUrl(url) {
  if (!url) return false;
  if (!/^(https?|file):\/\//i.test(url)) return false;
  if (/^https?:\/\/chrome(?:webstore)?\.google\.com/i.test(url)) return false;
  return true;
}

async function getActiveNormalTab() {
  const normalTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const candidate = normalTabs?.[0];
  if (candidate?.id && !candidate.url?.startsWith("chrome-extension://")) {
    return candidate;
  }
  const allNormal = await chrome.tabs.query({ active: true, windowType: "normal" });
  return allNormal?.[0] || candidate || null;
}

async function injectContentIntoTab(tabId) {
  try {
    await chrome.scripting.insertCSS({
      target: { tabId, allFrames: true },
      files: ["content.css"]
    });
  } catch (e) {}
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ["content.js"]
    });
    return true;
  } catch (e) {
    return false;
  }
}

async function sendMessageToTabSafe(tabId, message, tabUrl = "") {
  if (!tabId) return false;
  const isUiTrigger = typeof message?.action === "string" && message.action.startsWith("TRIGGER_");
  const msgOpts = isUiTrigger ? { frameId: 0 } : undefined;
  try {
    const res = await (msgOpts
      ? chrome.tabs.sendMessage(tabId, message, msgOpts)
      : chrome.tabs.sendMessage(tabId, message));
    if (res && res.version === GP_SCRIPT_VERSION) {
      return true;
    }
    // Stale content script from before extension update: re-inject latest version
  } catch (e) {}

  if (tabUrl && !isInjectableUrl(tabUrl)) return false;
  const injected = await injectContentIntoTab(tabId);
  if (!injected) return false;
  try {
    const retryRes = await (msgOpts
      ? chrome.tabs.sendMessage(tabId, message, msgOpts)
      : chrome.tabs.sendMessage(tabId, message));
    return Boolean(retryRes?.ok || retryRes?.version === GP_SCRIPT_VERSION);
  } catch (err) {
    return false;
  }
}

async function injectAllOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id && !tab.discarded && isInjectableUrl(tab.url)) {
        await injectContentIntoTab(tab.id);
      }
    }
  } catch (e) {}
}

async function broadcastToAllTabs(message) {
  try {
    const tabs = await chrome.tabs.query({});
    await Promise.all(
      tabs
        .filter((t) => t.id && !t.discarded && isInjectableUrl(t.url))
        .map((t) => sendMessageToTabSafe(t.id, message, t.url))
    );
  } catch (e) {}
}

let contextMenuSetupInProgress = false;
function safeCreateContextMenu(props) {
  try {
    chrome.contextMenus.create(props, () => {
      void chrome.runtime.lastError;
    });
  } catch (e) {}
}

function setupContextMenus() {
  if (contextMenuSetupInProgress) return;
  contextMenuSetupInProgress = true;
  try {
    chrome.storage.local.get(["kater_always_hide"], (data) => {
      void chrome.runtime.lastError;
      const alwaysHide = Boolean(data?.kater_always_hide);
      try {
        chrome.contextMenus.removeAll(() => {
          void chrome.runtime.lastError;
          contextMenuSetupInProgress = false;
          safeCreateContextMenu({
            id: "gp-solve-selection",
            title: "✂️ Solve with GP [Q]",
            contexts: ["selection"]
          });

          safeCreateContextMenu({
            id: "gp-kater-menu",
            title: "✂️ GP Kater",
            contexts: ["all"]
          });

          safeCreateContextMenu({
            id: "gp-kater-crop",
            parentId: "gp-kater-menu",
            title: "✂️ Cut & Solve Question [G]",
            contexts: ["all"]
          });

          safeCreateContextMenu({
            id: "gp-kater-always-hide",
            parentId: "gp-kater-menu",
            type: "checkbox",
            checked: alwaysHide,
            title: "🙈 Always Hide Kater",
            contexts: ["all"]
          });

          safeCreateContextMenu({
            id: "gp-kater-show",
            parentId: "gp-kater-menu",
            title: "👁️ Show / Restore Kater Now",
            contexts: ["all"]
          });

          safeCreateContextMenu({
            id: "gp-kater-chat",
            parentId: "gp-kater-menu",
            title: "💬 Open GP AI Chat [Ctrl+K]",
            contexts: ["all"]
          });
        });
      } catch (e) {
        contextMenuSetupInProgress = false;
      }
    });
  } catch (e) {
    contextMenuSetupInProgress = false;
  }
}

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenus();
  injectAllOpenTabs();
});

chrome.runtime.onStartup.addListener(() => {
  setupContextMenus();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes.kater_always_hide) {
    try {
      chrome.contextMenus.update(
        "gp-kater-always-hide",
        { checked: Boolean(changes.kater_always_hide.newValue) },
        () => {
          void chrome.runtime.lastError;
        }
      );
    } catch (e) {}
  }
});

async function openPopupFallback(mode, question = "") {
  try {
    if (question) {
      await chrome.storage.local.set({ gp_pending_question: question });
    }
    const suffix = mode ? `?mode=${encodeURIComponent(mode)}` : "";
    await chrome.windows.create({
      url: chrome.runtime.getURL(`popup.html${suffix}`),
      type: "popup",
      width: 380,
      height: 540
    });
  } catch (e) {}
}

async function triggerTabOrFallback(tabId, message, tabUrl = "") {
  const sent = await sendMessageToTabSafe(tabId, message, tabUrl);
  if (sent) return true;

  if (message.action === "TRIGGER_GP_SOLVE" && message.question) {
    await openPopupFallback("autosolve", message.question);
  } else if (message.action === "TRIGGER_GP_CHAT") {
    await openPopupFallback("chat");
  } else if (message.action === "TRIGGER_GP_CROP") {
    await openPopupFallback("restricted");
  }
  return false;
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "gp-solve-selection" && info.selectionText && tab?.id) {
    await triggerTabOrFallback(
      tab.id,
      { action: "TRIGGER_GP_SOLVE", question: info.selectionText },
      tab.url
    );
    return;
  }

  if (info.menuItemId === "gp-kater-crop" && tab?.id) {
    await triggerTabOrFallback(tab.id, { action: "TRIGGER_GP_CROP" }, tab.url);
    return;
  }

  if (info.menuItemId === "gp-kater-chat" && tab?.id) {
    await triggerTabOrFallback(tab.id, { action: "TRIGGER_GP_CHAT" }, tab.url);
    return;
  }

  if (info.menuItemId === "gp-kater-always-hide") {
    const alwaysHide = Boolean(info.checked);
    const updatePayload = alwaysHide
      ? { kater_always_hide: true }
      : { kater_always_hide: false, disabled_globally: false };
    await chrome.storage.local.set(updatePayload);
    await broadcastToAllTabs({ action: "SYNC_KATER_VISIBILITY" });
    return;
  }

  if (info.menuItemId === "gp-kater-show") {
    const keysToRemove = [];
    try {
      if (tab?.url) {
        const u = new URL(tab.url);
        keysToRemove.push("disabled_host_" + u.hostname, "disabled_page_" + u.pathname);
      }
    } catch (e) {}
    if (keysToRemove.length > 0) {
      await chrome.storage.local.remove(keysToRemove);
    }
    await chrome.storage.local.set({ kater_always_hide: false, disabled_globally: false });
    await broadcastToAllTabs({ action: "RESTORE_KATER" });
  }
});

// Chrome Command Shortcuts (Ctrl+E / Ctrl+K)
if (chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener((command) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime.lastError || !tabs?.[0]?.id) return;
      if (command === "take_screenshot_solve") {
        triggerTabOrFallback(tabs[0].id, { action: "TRIGGER_GP_CROP" }, tabs[0].url).catch(() => {});
      } else if (command === "open_gp_chat") {
        triggerTabOrFallback(tabs[0].id, { action: "TRIGGER_GP_CHAT" }, tabs[0].url).catch(() => {});
      }
    });
  });
}

let LAST_WARMUP_AT = 0;

async function warmupBackend() {
  const now = Date.now();
  if (now - LAST_WARMUP_AT < 12000) return false;
  LAST_WARMUP_AT = now;
  try {
    const data = await new Promise((resolve) => {
      chrome.storage.sync.get(["gp_backend_url"], (syncData) => {
        chrome.storage.local.get(["gp_backend_url"], (localData) => {
          resolve({ ...syncData, ...localData });
        });
      });
    });
    const rawUrl = (data.gp_backend_url || DEFAULT_GP_BACKEND_URL || "").trim();
    if (!/^https?:\/\//i.test(rawUrl)) return false;
    const healthUrl = rawUrl.replace(/\/+$/, "").replace(/\/api\/solve$/i, "/api/health");
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 4500);
    await fetch(healthUrl, { method: "GET", cache: "no-store", signal: controller.signal });
    clearTimeout(tid);
    return true;
  } catch (e) {
    return false;
  }
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "WARMUP_BACKEND") {
    warmupBackend()
      .then((ok) => sendResponse({ success: ok }))
      .catch(() => sendResponse({ success: false }));
    return true;
  }

  if (request.action === "SYNC_KATER_ALL_TABS") {
    broadcastToAllTabs({ action: request.subAction || "SYNC_KATER_VISIBILITY" })
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === "TRIGGER_TOP_CROP") {
    const targetTabId = sender?.tab?.id;
    if (targetTabId) {
      sendMessageToTabSafe(targetTabId, { action: "TRIGGER_GP_FORCE_CROP" }, sender.tab.url || "")
        .then((ok) => sendResponse({ success: ok }))
        .catch(() => sendResponse({ success: false }));
      return true;
    }
    getActiveNormalTab()
      .then((activeTab) => {
        if (!activeTab?.id) return sendResponse({ success: false });
        return sendMessageToTabSafe(activeTab.id, { action: "TRIGGER_GP_FORCE_CROP" }, activeTab.url)
          .then((ok) => sendResponse({ success: ok }));
      })
      .catch(() => sendResponse({ success: false }));
    return true;
  }

  if (request.action === "TRIGGER_ACTIVE_TAB_ACTION") {
    const resolveTarget = request.tabId
      ? Promise.resolve({ id: request.tabId, url: request.tabUrl || "" })
      : getActiveNormalTab();
    resolveTarget
      .then((activeTab) => {
        if (!activeTab?.id) {
          sendResponse({ success: false, error: "No active browser tab found." });
          return;
        }
        return triggerTabOrFallback(activeTab.id, { action: request.subAction }, activeTab.url)
          .then((ok) => sendResponse({ success: ok }));
      })
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === "SOLVE_QUESTION") {
    handleSolveQuestion(request.question, request.imageBase64, request.pageContext)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ success: false, error: err.message || "Unknown error" }));
    return true;
  }

  if (request.action === "CAPTURE_SCREEN_TAB") {
    const windowId = (sender.tab && typeof sender.tab.windowId === "number") ? sender.tab.windowId : null;

    chrome.tabs.captureVisibleTab(windowId, { format: "png" }, (dataUrl) => {
      if (chrome.runtime.lastError || !dataUrl) {
        chrome.tabs.captureVisibleTab(null, { format: "png" }, (fallbackUrl) => {
          if (chrome.runtime.lastError || !fallbackUrl) {
            sendResponse({ success: false, error: chrome.runtime.lastError?.message || "Capture failed" });
          } else {
            sendResponse({ success: true, dataUrl: fallbackUrl });
          }
        });
      } else {
        sendResponse({ success: true, dataUrl });
      }
    });
    return true;
  }
});

// Comprehensive Exam & Curriculum Knowledge Base (RRB, SSC, Science, History, Polity, Geography)
const EXAM_KNOWLEDGE_BASE = [
  // Etymology & History
  {
    triggers: ["india", "name", "derives"],
    keywords: ["hind", "indus", "sindhu"],
    preferredOption: "The Hind",
    explanation: "The name 'India' is historically derived from the River Indus (Sanskrit: Sindhu). In ancient times, the Persians referred to the land east of the Indus as 'Hind', and the Greeks called it 'Indos', which ultimately evolved into 'India'."
  },
  {
    triggers: ["father", "constitution"],
    keywords: ["ambedkar", "b.r. ambedkar", "bhimrao"],
    preferredOption: "Dr. B.R. Ambedkar",
    explanation: "Dr. Bhimrao Ramji Ambedkar was the Chairman of the Drafting Committee and is celebrated as the chief architect and Father of the Constitution of India."
  },
  {
    triggers: ["father", "nation", "india"],
    keywords: ["gandhi", "mahatma gandhi", "bapu"],
    preferredOption: "Mahatma Gandhi",
    explanation: "Mahatma Gandhi is widely revered as the Father of the Nation (Rashtrapita) for leading India's non-violent freedom struggle."
  },
  {
    triggers: ["iron man", "india"],
    keywords: ["patel", "sardar patel", "vallabhbhai"],
    preferredOption: "Sardar Vallabhbhai Patel",
    explanation: "Sardar Vallabhbhai Patel is known as the Iron Man of India (Lauh Purush) for his decisive role in integrating over 560 princely states into the Indian Union."
  },
  {
    triggers: ["first president", "india"],
    keywords: ["rajendra prasad"],
    preferredOption: "Dr. Rajendra Prasad",
    explanation: "Dr. Rajendra Prasad was the first President of independent India, serving from 1950 to 1962."
  },
  {
    triggers: ["first prime minister", "india"],
    keywords: ["nehru", "jawaharlal"],
    preferredOption: "Pt. Jawaharlal Nehru",
    explanation: "Pandit Jawaharlal Nehru was the first Prime Minister of independent India, serving from 1947 to 1964."
  },
  {
    triggers: ["dandi march", "salt"],
    keywords: ["1930"],
    preferredOption: "1930",
    explanation: "Mahatma Gandhi launched the Dandi March (Salt Satyagraha) on March 12, 1930, from Sabarmati Ashram to Dandi, Gujarat."
  },
  {
    triggers: ["quit india"],
    keywords: ["1942"],
    preferredOption: "1942",
    explanation: "The Quit India Movement was launched by Mahatma Gandhi at the Bombay session of the All-India Congress Committee on August 8, 1942."
  },
  {
    triggers: ["first war", "independence", "1857"],
    keywords: ["1857", "sepoy mutiny"],
    preferredOption: "1857",
    explanation: "The Revolt of 1857 began in Meerut on May 10, 1857, and is regarded as the First War of Indian Independence."
  },

  // Physics Units & Constants
  {
    triggers: ["si unit", "force"],
    keywords: ["newton", " n "],
    preferredOption: "Newton",
    explanation: "The SI unit of force is the Newton (N), defined as the force required to accelerate 1 kilogram of mass at 1 m/s²."
  },
  {
    triggers: ["si unit", "power"],
    keywords: ["watt", " w "],
    preferredOption: "Watt",
    explanation: "The SI unit of power is the Watt (W), which measures energy transfer at the rate of one joule per second (1 W = 1 J/s)."
  },
  {
    triggers: ["si unit", "work"],
    keywords: ["joule", " j "],
    preferredOption: "Joule",
    explanation: "The SI unit of both work and energy is the Joule (J), defined as the work done by a force of one newton acting through a distance of one meter."
  },
  {
    triggers: ["si unit", "energy"],
    keywords: ["joule", " j "],
    preferredOption: "Joule",
    explanation: "The SI unit of energy is the Joule (J)."
  },
  {
    triggers: ["si unit", "pressure"],
    keywords: ["pascal", " pa "],
    preferredOption: "Pascal",
    explanation: "The SI unit of pressure is the Pascal (Pa), equivalent to one newton per square meter (1 Pa = 1 N/m²)."
  },
  {
    triggers: ["si unit", "electric current"],
    keywords: ["ampere", "amp"],
    preferredOption: "Ampere",
    explanation: "The SI unit of electric current is the Ampere (A)."
  },
  {
    triggers: ["si unit", "resistance"],
    keywords: ["ohm", "ω"],
    preferredOption: "Ohm",
    explanation: "The SI unit of electrical resistance is the Ohm (Ω), defined by Ohm's Law (V = IR)."
  },
  {
    triggers: ["si unit", "potential difference"],
    keywords: ["volt", " v "],
    preferredOption: "Volt",
    explanation: "The SI unit of electric potential and voltage is the Volt (V)."
  },
  {
    triggers: ["si unit", "voltage"],
    keywords: ["volt", " v "],
    preferredOption: "Volt",
    explanation: "The SI unit of voltage is the Volt (V)."
  },
  {
    triggers: ["si unit", "frequency"],
    keywords: ["hertz", "hz"],
    preferredOption: "Hertz",
    explanation: "The SI unit of frequency is the Hertz (Hz), representing one cycle per second."
  },
  {
    triggers: ["si unit", "charge"],
    keywords: ["coulomb"],
    preferredOption: "Coulomb",
    explanation: "The SI unit of electric charge is the Coulomb (C)."
  },
  {
    triggers: ["speed of light"],
    keywords: ["3 x 10^8", "3*10^8", "300,000 km", "3×10^8"],
    preferredOption: "3 × 10⁸ m/s",
    explanation: "The speed of light in a vacuum is approximately 299,792,458 meters per second (about 3 × 10⁸ m/s)."
  },
  {
    triggers: ["acceleration due to gravity"],
    keywords: ["9.8", "9.8 m/s"],
    preferredOption: "9.8 m/s²",
    explanation: "The standard acceleration due to Earth's gravity at sea level is approximately 9.8 m/s² (or 9.81 m/s²)."
  },

  // Biology
  {
    triggers: ["powerhouse", "cell"],
    keywords: ["mitochondria", "mitochondrion"],
    preferredOption: "Mitochondria",
    explanation: "Mitochondria are known as the 'powerhouse of the cell' because they generate adenosine triphosphate (ATP) through cellular respiration."
  },
  {
    triggers: ["kitchen", "cell"],
    keywords: ["chloroplast"],
    preferredOption: "Chloroplast",
    explanation: "Chloroplasts are known as the kitchen of plant cells because photosynthesis takes place within them to produce food/sugars."
  },
  {
    triggers: ["suicidal bag"],
    keywords: ["lysosome"],
    preferredOption: "Lysosome",
    explanation: "Lysosomes are called 'suicide bags' of the cell because they contain digestive hydrolytic enzymes that break down waste and damaged cellular structures."
  },
  {
    triggers: ["protein factory", "cell"],
    keywords: ["ribosome"],
    preferredOption: "Ribosome",
    explanation: "Ribosomes are known as the protein factories of the cell because they synthesize proteins by translating messenger RNA."
  },
  {
    triggers: ["universal", "donor"],
    keywords: ["o-", "o negative", "o"],
    preferredOption: "O-",
    explanation: "Blood group O-negative (O-) is the universal donor because its red blood cells carry neither A nor B antigens nor Rh factor, preventing immune rejection in recipients."
  },
  {
    triggers: ["universal", "recipient"],
    keywords: ["ab+", "ab positive", "ab"],
    preferredOption: "AB+",
    explanation: "Blood group AB-positive (AB+) is the universal recipient because individuals possess both A and B antigens as well as the Rh factor, with no opposing antibodies."
  },
  {
    triggers: ["master gland"],
    keywords: ["pituitary"],
    preferredOption: "Pituitary gland",
    explanation: "The pituitary gland is called the master gland because it produces hormones that regulate the activity of other endocrine glands."
  },
  {
    triggers: ["functional unit", "kidney"],
    keywords: ["nephron"],
    preferredOption: "Nephron",
    explanation: "The nephron is the basic structural and functional filtration unit of the kidney."
  },
  {
    triggers: ["functional unit", "nervous system"],
    keywords: ["neuron"],
    preferredOption: "Neuron",
    explanation: "The neuron (nerve cell) is the fundamental functional unit of the nervous system."
  },
  {
    triggers: ["lifespan", "rbc"],
    keywords: ["120"],
    preferredOption: "120 days",
    explanation: "The average lifespan of human red blood cells (erythrocytes) is approximately 120 days before being recycled in the spleen."
  },
  {
    triggers: ["vitamin", "night blindness"],
    keywords: ["vitamin a"],
    preferredOption: "Vitamin A",
    explanation: "Deficiency of Vitamin A (retinol) causes night blindness (nyctalopia) and xerophthalmia."
  },
  {
    triggers: ["vitamin", "scurvy"],
    keywords: ["vitamin c"],
    preferredOption: "Vitamin C",
    explanation: "Scurvy is caused by a severe deficiency of Vitamin C (ascorbic acid)."
  },
  {
    triggers: ["vitamin", "rickets"],
    keywords: ["vitamin d"],
    preferredOption: "Vitamin D",
    explanation: "Rickets in children is caused by a deficiency of Vitamin D and calcium."
  },
  {
    triggers: ["vitamin", "blood clotting"],
    keywords: ["vitamin k"],
    preferredOption: "Vitamin K",
    explanation: "Vitamin K is essential for the synthesis of prothrombin and factors needed for blood coagulation."
  },

  // Chemistry
  {
    triggers: ["ph", "pure water"],
    keywords: ["7", "seven", "neutral"],
    preferredOption: "7",
    explanation: "At 25°C, pure water has equal concentrations of hydrogen and hydroxide ions, resulting in a neutral pH of 7.0."
  },
  {
    triggers: ["chemical formula", "water"],
    keywords: ["h2o"],
    preferredOption: "H2O",
    explanation: "Water is composed of two hydrogen atoms covalently bonded to one oxygen atom (H2O)."
  },
  {
    triggers: ["common salt"],
    keywords: ["nacl", "sodium chloride"],
    preferredOption: "Sodium Chloride (NaCl)",
    explanation: "Common edible salt is primarily Sodium Chloride (NaCl)."
  },
  {
    triggers: ["baking soda"],
    keywords: ["nahco3", "sodium bicarbonate", "sodium hydrogen carbonate"],
    preferredOption: "Sodium Bicarbonate (NaHCO3)",
    explanation: "Baking soda is chemical compound Sodium Bicarbonate (NaHCO3)."
  },
  {
    triggers: ["washing soda"],
    keywords: ["na2co3", "sodium carbonate"],
    preferredOption: "Sodium Carbonate (Na2CO3)",
    explanation: "Washing soda is Sodium Carbonate decahydrate (Na2CO3·10H2O)."
  },
  {
    triggers: ["laughing gas"],
    keywords: ["n2o", "nitrous oxide"],
    preferredOption: "Nitrous Oxide (N2O)",
    explanation: "Nitrous oxide (N2O) is known as laughing gas due to its euphoric and anesthetic properties."
  },
  {
    triggers: ["liquid metal", "room temperature"],
    keywords: ["mercury", "hg"],
    preferredOption: "Mercury (Hg)",
    explanation: "Mercury (Hg) is the only metallic element that is liquid at standard room temperature."
  },
  {
    triggers: ["liquid non-metal"],
    keywords: ["bromine", "br"],
    preferredOption: "Bromine (Br)",
    explanation: "Bromine (Br) is the only non-metallic element that is in liquid form at room temperature."
  },

  // Indian Polity & Geography
  {
    triggers: ["heart and soul", "constitution"],
    keywords: ["article 32", "constitutional remedies"],
    preferredOption: "Article 32",
    explanation: "Dr. B.R. Ambedkar called Article 32 (Right to Constitutional Remedies) the 'heart and soul of the Constitution'."
  },
  {
    triggers: ["right to life", "personal liberty"],
    keywords: ["article 21"],
    preferredOption: "Article 21",
    explanation: "Article 21 guarantees the fundamental Right to Life and Personal Liberty."
  },
  {
    triggers: ["minimum age", "president of india"],
    keywords: ["35"],
    preferredOption: "35 years",
    explanation: "Under Article 58 of the Indian Constitution, a candidate must be at least 35 years old to qualify for election as President."
  },
  {
    triggers: ["longest river", "india"],
    keywords: ["ganga", "ganges"],
    preferredOption: "Ganga",
    explanation: "The Ganga is the longest river flowing entirely within India, with a total length of approximately 2,525 km."
  },
  {
    triggers: ["highest mountain peak", "india"],
    keywords: ["kanchenjunga", "k2", "godwin austen"],
    preferredOption: "Kanchenjunga",
    explanation: "Kanchenjunga (8,586 m) is the highest mountain peak located in Indian territory (Sikkim)."
  },
  {
    triggers: ["largest planet"],
    keywords: ["jupiter"],
    preferredOption: "Jupiter",
    explanation: "Jupiter is the largest planet in our solar system, with a mass more than twice that of all other planets combined."
  },
  {
    triggers: ["red planet"],
    keywords: ["mars"],
    preferredOption: "Mars",
    explanation: "Mars is called the Red Planet because iron minerals in its soil oxidize (rust), giving it a reddish appearance."
  },

  // Discoveries & Inventions
  {
    triggers: ["penicillin"],
    keywords: ["alexander fleming", "fleming"],
    preferredOption: "Alexander Fleming",
    explanation: "Sir Alexander Fleming discovered the antibiotic penicillin from the mould Penicillium notatum in 1928."
  },
  {
    triggers: ["discovered", "cell"],
    keywords: ["robert hooke", "hooke"],
    preferredOption: "Robert Hooke",
    explanation: "Robert Hooke discovered and coined the term 'cell' in 1665 while examining a thin slice of cork under a microscope."
  },
  {
    triggers: ["smallpox", "vaccine"],
    keywords: ["edward jenner", "jenner"],
    preferredOption: "Edward Jenner",
    explanation: "Edward Jenner created the world's first successful vaccine against smallpox in 1796."
  },
  {
    triggers: ["polio", "vaccine"],
    keywords: ["jonas salk", "salk", "albert sabin"],
    preferredOption: "Jonas Salk",
    explanation: "Dr. Jonas Salk developed the first safe and effective injectable polio vaccine in 1953."
  },
  {
    triggers: ["x-ray"],
    keywords: ["roentgen", "wilhelm roentgen"],
    preferredOption: "Wilhelm Roentgen",
    explanation: "Wilhelm Conrad Roentgen discovered X-rays in 1895, earning the first Nobel Prize in Physics."
  },

  // Chemical Symbols & Elements
  {
    triggers: ["symbol", "gold"],
    keywords: ["au"],
    preferredOption: "Au",
    explanation: "The chemical symbol for Gold is Au, derived from the Latin word 'aurum' (shining dawn)."
  },
  {
    triggers: ["symbol", "silver"],
    keywords: ["ag"],
    preferredOption: "Ag",
    explanation: "The chemical symbol for Silver is Ag, derived from the Latin word 'argentum'."
  },
  {
    triggers: ["symbol", "iron"],
    keywords: ["fe"],
    preferredOption: "Fe",
    explanation: "The chemical symbol for Iron is Fe, derived from the Latin word 'ferrum'."
  },
  {
    triggers: ["symbol", "lead"],
    keywords: ["pb"],
    preferredOption: "Pb",
    explanation: "The chemical symbol for Lead is Pb, derived from the Latin word 'plumbum'."
  },
  {
    triggers: ["symbol", "mercury"],
    keywords: ["hg"],
    preferredOption: "Hg",
    explanation: "The chemical symbol for Mercury is Hg, derived from the Greek name 'hydrargyrum'."
  },
  {
    triggers: ["symbol", "sodium"],
    keywords: ["na"],
    preferredOption: "Na",
    explanation: "The chemical symbol for Sodium is Na, derived from the Neo-Latin word 'natrium'."
  },
  {
    triggers: ["symbol", "potassium"],
    keywords: ["k"],
    preferredOption: "K",
    explanation: "The chemical symbol for Potassium is K, derived from the Neo-Latin word 'kalium'."
  },

  // Capitals & Geography
  {
    triggers: ["capital", "france"],
    keywords: ["paris"],
    preferredOption: "Paris",
    explanation: "Paris is the capital and largest city of France."
  },
  {
    triggers: ["capital", "australia"],
    keywords: ["canberra"],
    preferredOption: "Canberra",
    explanation: "Canberra is the federal capital of Australia, chosen as a compromise between Sydney and Melbourne."
  },
  {
    triggers: ["capital", "japan"],
    keywords: ["tokyo"],
    preferredOption: "Tokyo",
    explanation: "Tokyo is the official capital and economic hub of Japan."
  },
  {
    triggers: ["capital", "germany"],
    keywords: ["berlin"],
    preferredOption: "Berlin",
    explanation: "Berlin is the capital and largest metropolis of Germany."
  },
  {
    triggers: ["capital", "italy"],
    keywords: ["rome"],
    preferredOption: "Rome",
    explanation: "Rome is the historic and official capital city of Italy."
  },
  {
    triggers: ["capital", "united kingdom"],
    keywords: ["london"],
    preferredOption: "London",
    explanation: "London is the capital city of the United Kingdom."
  },
  {
    triggers: ["capital", "canada"],
    keywords: ["ottawa"],
    preferredOption: "Ottawa",
    explanation: "Ottawa is the capital city of Canada."
  },
  {
    triggers: ["largest ocean"],
    keywords: ["pacific ocean", "pacific"],
    preferredOption: "Pacific Ocean",
    explanation: "The Pacific Ocean is the largest and deepest of the Earth's oceanic divisions."
  },

  // Human Physiology & Biology
  {
    triggers: ["filter", "blood"],
    keywords: ["kidney", "kidneys"],
    preferredOption: "Kidney",
    explanation: "The kidneys filter metabolic waste products and excess fluid from blood to produce urine."
  },
  {
    triggers: ["pumps blood"],
    keywords: ["heart"],
    preferredOption: "Heart",
    explanation: "The heart acts as a muscular pump to circulate oxygenated and deoxygenated blood throughout the body."
  },
  {
    triggers: ["photosynthesis", "released"],
    keywords: ["oxygen", "o2"],
    preferredOption: "Oxygen",
    explanation: "During the light-dependent reactions of photosynthesis, water molecules are photolyzed, releasing Oxygen (O2) into the atmosphere."
  },
  {
    triggers: ["photosynthesis", "absorbed"],
    keywords: ["carbon dioxide", "co2"],
    preferredOption: "Carbon Dioxide",
    explanation: "Plants absorb Carbon Dioxide (CO2) from the air through their stomata to synthesize carbohydrates during photosynthesis."
  },
  {
    triggers: ["breathing", "gas"],
    keywords: ["oxygen", "o2"],
    preferredOption: "Oxygen",
    explanation: "Oxygen is the vital gas required by aerobic organisms for cellular respiration."
  },

  // Indian History & Famous Battles
  {
    triggers: ["battle of plassey"],
    keywords: ["1757"],
    preferredOption: "1757",
    explanation: "The Battle of Plassey was fought on June 23, 1757, between the British East India Company led by Robert Clive and Nawab Siraj-ud-Daulah."
  },
  {
    triggers: ["battle of buxar"],
    keywords: ["1764"],
    preferredOption: "1764",
    explanation: "The Battle of Buxar was fought on October 22, 1764, solidifying British administrative control over Bengal, Bihar, and Odisha."
  },
  {
    triggers: ["national anthem", "india"],
    keywords: ["tagore", "rabindranath tagore"],
    preferredOption: "Rabindranath Tagore",
    explanation: "Nobel laureate Rabindranath Tagore composed India's National Anthem, 'Jana Gana Mana'."
  },
  {
    triggers: ["national song", "india"],
    keywords: ["bankim chandra", "chattopadhyay", "chatterjee"],
    preferredOption: "Bankim Chandra Chattopadhyay",
    explanation: "Bankim Chandra Chattopadhyay wrote India's National Song, 'Vande Mataram', in his novel Anandamath."
  },
  {
    triggers: ["first train", "india"],
    keywords: ["1853", "mumbai to thane", "bombay to thanna"],
    preferredOption: "1853",
    explanation: "India's first passenger train ran on April 16, 1853, covering a distance of 34 kilometers between Bombay (Bori Bunder) and Thane."
  },
  {
    triggers: ["tropic of cancer", "states"],
    keywords: ["8", "eight"],
    preferredOption: "8 states",
    explanation: "The Tropic of Cancer passes through 8 Indian states: Gujarat, Rajasthan, Madhya Pradesh, Chhattisgarh, Jharkhand, West Bengal, Tripura, and Mizoram."
  },
  {
    triggers: ["longest coastline", "india"],
    keywords: ["gujarat"],
    preferredOption: "Gujarat",
    explanation: "Gujarat has the longest mainland coastline in India, extending approximately 1,600 kilometers along the Arabian Sea."
  },
  {
    triggers: ["fundamental rights", "article"],
    keywords: ["12 to 35", "part iii"],
    preferredOption: "Article 12 to 35",
    explanation: "Fundamental Rights are enshrined in Part III of the Constitution of India, covering Articles 12 through 35."
  },
  {
    triggers: ["directive principles", "article"],
    keywords: ["36 to 51", "part iv"],
    preferredOption: "Article 36 to 51",
    explanation: "Directive Principles of State Policy (DPSP) are contained in Part IV of the Constitution, Articles 36 to 51."
  },
  {
    triggers: ["fundamental duties", "article"],
    keywords: ["51a", "part iva", "part iv-a"],
    preferredOption: "Article 51A",
    explanation: "Fundamental Duties were added by the 42nd Constitutional Amendment Act, 1976, incorporated under Article 51A (Part IVA)."
  },
  {
    triggers: ["financial emergency"],
    keywords: ["360", "article 360"],
    preferredOption: "Article 360",
    explanation: "Article 360 empowers the President of India to proclaim a Financial Emergency."
  },
  {
    triggers: ["national emergency"],
    keywords: ["352", "article 352"],
    preferredOption: "Article 352",
    explanation: "Article 352 empowers the President of India to declare a National Emergency on grounds of war, external aggression, or armed rebellion."
  },
  {
    triggers: ["president's rule", "state emergency"],
    keywords: ["356", "article 356"],
    preferredOption: "Article 356",
    explanation: "Article 356 provides for the imposition of President's Rule in a state due to failure of constitutional machinery."
  },
  {
    triggers: ["election commission", "article"],
    keywords: ["324", "article 324"],
    preferredOption: "Article 324",
    explanation: "Article 324 provides for the superintendence, direction, and control of elections vested in an independent Election Commission."
  },
  {
    triggers: ["indian national congress", "founded"],
    keywords: ["1885", "a.o. hume", "hume"],
    preferredOption: "1885",
    explanation: "The Indian National Congress (INC) was founded on December 28, 1885, at Gokuldas Tejpal Sanskrit College in Bombay by retired British civil servant Allan Octavian Hume."
  },
  {
    triggers: ["harappa", "river"],
    keywords: ["ravi"],
    preferredOption: "Ravi River",
    explanation: "The ancient Indus Valley civilization site of Harappa is located on the bank of the Ravi River (in Punjab, Pakistan)."
  },
  {
    triggers: ["lothal", "river"],
    keywords: ["bhogavo"],
    preferredOption: "Bhogavo River",
    explanation: "Lothal, the major port city and dockyard of the Indus Valley Civilization in Gujarat, is situated along the Bhogavo River."
  },
  {
    triggers: ["kalibangan", "river"],
    keywords: ["ghaggar"],
    preferredOption: "Ghaggar River",
    explanation: "Kalibangan in Rajasthan is situated along the left bank of the dried-up Ghaggar River."
  },
  {
    triggers: ["mohenjo-daro", "river"],
    keywords: ["indus"],
    preferredOption: "Indus River",
    explanation: "Mohenjo-daro is located on the right bank of the Indus River in Sindh, Pakistan."
  },
  {
    triggers: ["largest gland", "human body"],
    keywords: ["liver"],
    preferredOption: "Liver",
    explanation: "The Liver is the largest gland and internal organ in the human body, performing vital metabolic and detoxification functions."
  },
  {
    triggers: ["largest organ", "human body"],
    keywords: ["skin"],
    preferredOption: "Skin",
    explanation: "The Skin is the largest organ of the human body, acting as a protective barrier."
  },
  {
    triggers: ["acid in lemon"],
    keywords: ["citric acid", "citric"],
    preferredOption: "Citric Acid",
    explanation: "Citrus fruits such as lemons and limes are rich in Citric Acid."
  },
  {
    triggers: ["acid in vinegar"],
    keywords: ["acetic acid", "ethanoic"],
    preferredOption: "Acetic Acid",
    explanation: "Vinegar is an aqueous solution consisting of 4% to 8% Acetic Acid (Ethanoic Acid)."
  },
  {
    triggers: ["acid in curd"],
    keywords: ["lactic acid", "lactic"],
    preferredOption: "Lactic Acid",
    explanation: "Curd and fermented milk products contain Lactic Acid produced by Lactobacillus bacteria."
  },
  {
    triggers: ["acid in ant sting"],
    keywords: ["formic acid", "methanoic acid"],
    preferredOption: "Formic Acid (Methanoic Acid)",
    explanation: "The burning sting of ants and nettle leaves contains Formic Acid (Methanoic Acid, HCOOH)."
  },
  {
    triggers: ["not", "greenhouse gas"],
    keywords: ["nitrogen", "n2", "oxygen", "o2"],
    preferredOption: "Nitrogen",
    explanation: "Nitrogen (N2) is a diatomic homonuclear gas that does not absorb infrared radiation, so it is NOT a greenhouse gas."
  },
  {
    triggers: ["ph", "human blood"],
    keywords: ["7.4", "7.35-7.45", "slightly alkaline"],
    preferredOption: "7.4",
    explanation: "Normal human arterial blood pH is tightly regulated at approximately 7.35 - 7.45 (averaging 7.4), which is slightly alkaline."
  },
  {
    triggers: ["normal body temperature"],
    keywords: ["37", "98.6", "37°c"],
    preferredOption: "37°C (98.6°F)",
    explanation: "The average normal human body temperature is generally accepted as 37°C (98.6°F)."
  },
  {
    triggers: ["longest dam", "india"],
    keywords: ["hirakud"],
    preferredOption: "Hirakud Dam",
    explanation: "Hirakud Dam on the Mahanadi River in Odisha is the longest earthen dam in India and one of the longest in the world."
  },
  {
    triggers: ["highest dam", "india"],
    keywords: ["tehri"],
    preferredOption: "Tehri Dam",
    explanation: "Tehri Dam on the Bhagirathi River in Uttarakhand is the highest dam in India (260.5 m)."
  },
  {
    triggers: ["capital", "gujarat"],
    keywords: ["gandhinagar"],
    preferredOption: "Gandhinagar",
    explanation: "Gandhinagar is the planned capital city of the Indian state of Gujarat."
  },
  {
    triggers: ["gir national park"],
    keywords: ["asiatic lion", "lion", "gujarat"],
    preferredOption: "Asiatic Lion",
    explanation: "Gir National Park in Gujarat is the only natural habitat and sanctuary of the Asiatic Lion (Panthera leo persica)."
  },
  {
    triggers: ["father", "computer"],
    keywords: ["charles babbage", "babbage"],
    preferredOption: "Charles Babbage",
    explanation: "Charles Babbage is considered the father of the computer for conceptualizing the Analytical Engine."
  },
  {
    triggers: ["gujarat", "establishment"],
    keywords: ["1 may 1960", "1960"],
    preferredOption: "1 May 1960",
    explanation: "The state of Gujarat was officially established on May 1, 1960, carved out of the bilingual Bombay State under the Bombay Reorganisation Act."
  },
  {
    triggers: ["currency", "japan"],
    keywords: ["yen"],
    preferredOption: "Japanese Yen (JPY)",
    explanation: "The official currency of Japan is the Japanese Yen (¥)."
  },
  {
    triggers: ["currency", "united states"],
    keywords: ["dollar"],
    preferredOption: "US Dollar (USD)",
    explanation: "The official currency of the United States is the US Dollar ($)."
  },
  {
    triggers: ["formula", "sulfuric acid"],
    keywords: ["h2so4"],
    preferredOption: "H₂SO₄",
    explanation: "The chemical formula for Sulfuric Acid is H₂SO₄, also historically known as oil of vitriol."
  },
  {
    triggers: ["formula", "glucose"],
    keywords: ["c6h12o6"],
    preferredOption: "C₆H₁₂O₆",
    explanation: "The chemical formula for Glucose is C₆H₁₂O₆."
  },
  {
    triggers: ["ohm's law", "formula"],
    keywords: ["v = ir", "v=ir"],
    preferredOption: "V = IR",
    explanation: "Ohm's Law states that electric current is directly proportional to voltage across two points: V = IR."
  }
];

const ANSWER_CACHE = new Map();
const MAX_CACHE_ENTRIES = 150;
const MODEL_COOLDOWN_UNTIL = new Map();
let KILO_PROMO_COOLDOWN_UNTIL = 0;
let POLLINATIONS_NEXT_READY_AT = 0;
let AUTO_API_RR_INDEX = 0;
let AUTO_API_OVH_IDX = 0;
let AUTO_API_OVH_VIS_IDX = 0;
let LAST_SOLVE_TRACE = [];
let cacheHydrated = false;

function recordTrace(entry) {
  if (!entry) return;
  LAST_SOLVE_TRACE.push(entry);
  if (LAST_SOLVE_TRACE.length > 8) LAST_SOLVE_TRACE.shift();
}

function isModelReady(key) {
  return Date.now() >= (MODEL_COOLDOWN_UNTIL.get(key) || 0);
}

function markModelCooldown(key, durationMs = 45000) {
  MODEL_COOLDOWN_UNTIL.set(key, Date.now() + durationMs);
}

function isKiloPromoReady() {
  return Date.now() >= KILO_PROMO_COOLDOWN_UNTIL;
}

function getCacheKey(cleanQ, imageBase64) {
  const qPart = (cleanQ || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 220);
  const imgPart = imageBase64 ? `${imageBase64.length}:${imageBase64.slice(0, 48)}` : "";
  return `v2.8.51::${qPart}__${imgPart}`;
}

async function hydratePersistentCache() {
  if (cacheHydrated) return;
  cacheHydrated = true;
  try {
    const res = await new Promise((resolve) => {
      chrome.storage.local.get(["gp_recent_cache"], (d) => resolve(d || {}));
    });
    if (Array.isArray(res.gp_recent_cache)) {
      for (const [k, v] of res.gp_recent_cache) {
        if (k && v && !ANSWER_CACHE.has(k)) {
          ANSWER_CACHE.set(k, v);
        }
      }
    }
  } catch (e) {}
}

function setAnswerCache(key, answer) {
  if (!key || !answer) return;
  if (ANSWER_CACHE.size >= MAX_CACHE_ENTRIES) {
    const firstKey = ANSWER_CACHE.keys().next().value;
    if (firstKey !== undefined) ANSWER_CACHE.delete(firstKey);
  }
  ANSWER_CACHE.set(key, answer);
  try {
    const recent = Array.from(ANSWER_CACHE.entries()).slice(-120);
    chrome.storage.local.set({ gp_recent_cache: recent });
  } catch (e) {}
}

async function handleSolveQuestion(question, imageBase64, pageContext = {}) {
  LAST_SOLVE_TRACE = [];
  // 1. Filter out button labels and accidental noise
  let cleanQ = (question || "").trim();
  if (/^(cut|snip|solve|gp|\[q\]|✂️|next question|explain it|copy)+$/i.test(cleanQ)) {
    cleanQ = "";
  }

  await hydratePersistentCache();
  const isExplainRequest = /explain step-by-step/i.test(cleanQ);
  const cacheKey = isExplainRequest ? "" : getCacheKey(cleanQ, imageBase64);
  if (cacheKey && ANSWER_CACHE.has(cacheKey)) {
    return { success: true, answer: ANSWER_CACHE.get(cacheKey) };
  }

  // 2. Offline-Only Instant Math Engine (when offline; online requests go to Vercel Backend)
  if (typeof navigator !== "undefined" && navigator.onLine === false && cleanQ && !isExplainRequest) {
    const mathRes = trySolveMath(cleanQ);
    if (mathRes) {
      if (cacheKey) setAnswerCache(cacheKey, mathRes);
      return { success: true, answer: mathRes };
    }
  }

  // 3. Prepare MCQ structure once, then try user-provided Personal Key(s) or Custom Backend if configured
  const data = await new Promise((resolve) => {
    chrome.storage.sync.get(["gp_api_key", "gp_model", "gp_backend_url", "gp_backend_secret"], (syncData) => {
      chrome.storage.local.get(["gp_api_key", "gp_model", "gp_gemini_key", "gp_backend_url", "gp_backend_secret"], (localData) => {
        resolve({ ...syncData, ...localData });
      });
    });
  });

  const parsedMCQ = extractMCQ(cleanQ);
  let queryToSolve = cleanQ;
  const isMCQ = parsedMCQ.options && parsedMCQ.options.length >= 2;

  if (isMCQ) {
    queryToSolve = `${parsedMCQ.question}\n${parsedMCQ.options.map((o) => `(${o.letter}) ${o.text}`).join("\n")}`;
  }

  const rawKeyStr = (data.gp_api_key || data.gp_gemini_key || "").trim();
  const model = data.gp_model || "gemini-2.0-flash";
  const personalKeys = rawKeyStr
    .split(/[\s,;]+/)
    .map((k) => k.trim())
    .filter((k) => k.length > 16 && !/DEFAULT/i.test(k));

  if (personalKeys.length > 0) {
    try {
      const res = await solveWithPersonalKeys(
        queryToSolve || cleanQ,
        imageBase64,
        personalKeys,
        model,
        isExplainRequest,
        isMCQ,
        parsedMCQ.options
      );
      if (res && res.success && res.answer) {
        if (cacheKey) setAnswerCache(cacheKey, res.answer);
        return res;
      }
    } catch (e) {
      console.warn("Personal API key attempt error:", e);
    }
  }

  // 4. All online requests route strictly through Vercel Backend (no local KB / browser-side OVH fallback)
  const isGenericExplain = /^explain the solution in step-by-step detail/i.test(cleanQ);
  const backendUrl = (data.gp_backend_url || DEFAULT_GP_BACKEND_URL || "").trim();
  const backendSecret = (data.gp_backend_secret || "").trim();
  if (/^https?:\/\//i.test(backendUrl)) {
    try {
      const textQuery = (queryToSolve || cleanQ || "").trim();
      const referencesVisual = /\b(figure|diagram|graph|chart|table|circuit|map|image|picture|shown|above|below|given|shaded|triangle|circle|angle|pattern|matrix|mirror|water image|paper folding|dice|cube)\b/i.test(textQuery);
      const canSkipHeavyImage = Boolean(imageBase64) && !isGenericExplain && textQuery.length >= 10 && !referencesVisual;
      const bRes = await solveViaCustomBackend(
        backendUrl,
        backendSecret,
        queryToSolve || cleanQ,
        canSkipHeavyImage ? "" : imageBase64,
        isExplainRequest,
        isMCQ,
        parsedMCQ.options,
        pageContext
      );
      if (bRes && bRes.success && bRes.answer) {
        if (cacheKey) setAnswerCache(cacheKey, bRes.answer);
        return bRes;
      }
      if (canSkipHeavyImage && imageBase64) {
        const bVisRes = await solveViaCustomBackend(
          backendUrl,
          backendSecret,
          queryToSolve || cleanQ,
          imageBase64,
          isExplainRequest,
          isMCQ,
          parsedMCQ.options,
          pageContext
        );
        if (bVisRes && bVisRes.success && bVisRes.answer) {
          if (cacheKey) setAnswerCache(cacheKey, bVisRes.answer);
          return bVisRes;
        }
      }
    } catch (e) {
      recordTrace(`backend-err:${e?.message || e}`);
    }

    // Strict Vercel-backend mode: if offline/unreachable, fall back only to math if pure math, else ask to retry
    if (cleanQ && !isExplainRequest) {
      const mathFallback = trySolveMath(cleanQ);
      if (mathFallback) {
        if (cacheKey) setAnswerCache(cacheKey, mathFallback);
        return { success: true, answer: mathFallback };
      }
    }
    return {
      success: true,
      answer: "**Live AI Busy — Retrying Vercel Backend**\n\nYour internet connection or the Vercel AI backend was temporarily unreachable. Please click **Explain it** to retry."
    };
  }

  // 5. Fallback only if user explicitly cleared Vercel Backend URL in Options
  let triedVision = false;
  const effectiveHint = isGenericExplain ? "" : cleanQ;

  if (imageBase64 && (isGenericExplain || !queryToSolve || queryToSolve.length < 10)) {
    triedVision = true;
    try {
      const visionAns = await solveWithVisionOrOCR(imageBase64, effectiveHint, pageContext, isExplainRequest, isMCQ ? parsedMCQ.options : []);
      if (visionAns && visionAns.length > 3 && !visionAns.includes("Please upload") && !visionAns.includes("paste the screenshot")) {
        if (cacheKey) setAnswerCache(cacheKey, visionAns);
        return { success: true, answer: visionAns };
      }
    } catch (e) {
      recordTrace(`vis-err:${e?.message || e}`);
    }
  }

  if (!isGenericExplain && queryToSolve && queryToSolve.length > 2) {
    try {
      const aiAnswer = await solveWithFreeAI(queryToSolve, isMCQ, isExplainRequest, parsedMCQ.options);
      if (aiAnswer && aiAnswer.length > 3 && !aiAnswer.includes("Free limit reached") && !aiAnswer.includes("Payment Required") && !aiAnswer.includes("Please upload") && !aiAnswer.includes("paste the screenshot")) {
        if (cacheKey) setAnswerCache(cacheKey, aiAnswer);
        return { success: true, answer: aiAnswer };
      }
    } catch (e) {
      recordTrace(`text-err:${e?.message || e}`);
    }
  }

  if (imageBase64 && !triedVision) {
    try {
      const visionFallback = await solveWithVisionOrOCR(imageBase64, effectiveHint, pageContext, isExplainRequest, isMCQ ? parsedMCQ.options : []);
      if (visionFallback && visionFallback.length > 3 && !visionFallback.includes("Please upload") && !visionFallback.includes("paste the screenshot")) {
        if (cacheKey) setAnswerCache(cacheKey, visionFallback);
        return { success: true, answer: visionFallback };
      }
    } catch (e) {
      recordTrace(`vis2-err:${e?.message || e}`);
    }
  }

  // 6. Instant Built-in Exam NLP Solver (< 1ms fallback)
  const finalAnswer = solveWithThinkingNLP(queryToSolve, cleanQ, pageContext);
  return {
    success: true,
    answer: finalAnswer
  };
}

// Robust MCQ Parser: Handles multi-line questions, 2x2 grid layouts, statements lists, and all option formats
function extractMCQ(rawText) {
  if (!rawText) return { question: "", options: [] };

  const isPureNoise = (l) => {
    if (/^(q(?:uestion)?\.?\s*\d+[\.\:\-]?\s*)$/i.test(l)) return true;
    if (/\b(clear\s*response|clear\s*answer|save\s*&\s*next|mark\s*for\s*review|submit\s*test)\b/i.test(l)) return true;
    if (/^[ⓘℹ️×✕✓✔\s]*(this\s+is\s+correct\s+answer|your\s+answer\s+is\s+wrong|correct\s+answer|wrong\s+answer)\b/i.test(l)) return true;
    if (/^(time\s*(left|remaining)?[:\s0-9]*|rrb|ssc|demo|mock|test\s*series|section[:\s\w]*)$/i.test(l)) return true;
    if (/^(?:max\s*mark|pass|duration|attempted|unattempted|bookmarked)\s*:.*$/i.test(l)) return true;
    if (/^\d+\s*\(\d+%\)$/i.test(l)) return true;
    if (/^\(?\d+\s*mark[s]?(\s+negative[:\s0-9\.]*)?\)?$/i.test(l)) return true;
    if (/^negative[:\s0-9\.]*$/i.test(l)) return true;
    return false;
  };

  const rawLines = rawText.split("\n").map((l) => l.trim()).filter((l) => Boolean(l) && !isPureNoise(l));
  if (rawLines.length === 0) return { question: "", options: [] };

  // Merge standalone option markers ("a", "(b)", "૧", "અ", "क") with the following option text (never merge onto a question line)
  const optCharGroup = "[A-Da-d1-4અબકડકખગઘ૧૨૩૪अआइईबसदकखगघ१२३४]";
  const standaloneMarkerRe = new RegExp(`^[\\(\\[]?(${optCharGroup})[\\)\\]\\.\\:\\-]?$`);

  const isQuestionLine = (s) =>
    s.includes("?") ||
    s.includes("？") ||
    /^(q(?:uestion)?\.?\s*\d+\b|પ્રશ્ન\s*\d+|प्रश्न\s*\d+|which\b|what\b|who\b|where\b|when\b|why\b|how\b|find\b|calculate\b|identify\b|select\b|choose\b|consider\b)/i.test(s) ||
    /(?:કયું|કયા|કયો|કઈ|કોણ|કોણે|શું|કેટલા|કેમ|निम्नलिखित|कौन|क्या|कब|कहाँ|क्यों|कितने)/.test(s);

  const lines = [];
  for (let i = 0; i < rawLines.length; i++) {
    const markerMatch = rawLines[i].match(standaloneMarkerRe);
    if (
      markerMatch &&
      i + 1 < rawLines.length &&
      !standaloneMarkerRe.test(rawLines[i + 1]) &&
      !isQuestionLine(rawLines[i + 1])
    ) {
      lines.push(`(${markerMatch[1]}) ${rawLines[i + 1]}`);
      i++;
    } else {
      lines.push(rawLines[i]);
    }
  }

  function matchLineOptions(line) {
    if (!line || line.includes("?") || line.includes("？")) return null;
    // 1. Grid line with 2 or more options: e.g. "(A) 120 m  (B) 180 m" or "(અ) ... (બ) ..."
    const gridRe = new RegExp(`(?:\\(|\\[|\\b)(${optCharGroup})(?:\\)|\\]|\\.|\\:)\\s*([^\\(\\)\\[\\]\\n\\r]+?)(?=(?:\\s*(?:\\(|\\[|\\b)${optCharGroup}[\\)\\.\\]\\:]|$))`, "gi");
    const gridMatches = [...line.matchAll(gridRe)];
    if (gridMatches.length >= 2) {
      return gridMatches.map((m) => ({ rawLetter: m[1].trim(), text: m[2].trim() }));
    }

    // 2. (A), (1), (a), (i), (અ), (૧), (अ), (क)
    let m = line.match(new RegExp(`^\\((${optCharGroup}|[ivxIVX]{1,4})\\)\\s*(.+)$`));
    if (m) return [{ rawLetter: m[1], text: m[2] }];

    // 3. [A], [1], [a], [અ]
    m = line.match(new RegExp(`^\\[(${optCharGroup}|[ivxIVX]{1,4})\\]\\s*(.+)$`));
    if (m) return [{ rawLetter: m[1], text: m[2] }];

    // 4. A., 1., a), 1), I., II., અ., ૧.
    m = line.match(new RegExp(`^(${optCharGroup}|[ivxIVX]{1,4})[\\.\\:\\-\\)]\\s*(.+)$`));
    if (m) return [{ rawLetter: m[1], text: m[2] }];

    // 5. Option A: / Choice 1:
    m = line.match(/^(?:option|choice|opt)\s*([A-Da-d1-4]|[ivxIVX]{1,4})\b[\.\:\-\s]*(.+)$/i);
    if (m) return [{ rawLetter: m[1], text: m[2] }];

    // 6. Radio circle glyphs only (never treat plain dashes or general bullet lists as MCQ options)
    m = line.match(/^([○⚪●])\s*(.+)$/);
    if (m) return [{ rawLetter: "", text: m[2] }];

    // 7. Bare single letter prefix (e.g. "a The Hind", "અ ગુજરાત", "૧ 100")
    m = line.match(new RegExp(`^(${optCharGroup})\\s+(.+)$`));
    if (m) {
      const letUpper = m[1].toUpperCase();
      const rest = m[2].trim();
      if (letUpper === "A") {
        if (!/^(train|particle|body|car|force|ball|man|woman|person|block|wire|ray|current|light|solid|liquid|gas|sample|solution|substance|circle|triangle|square|polygon|line|number|clock|pipe|boat|fraction|sum|difference|ratio|percentage|tank|certain|simple|uniform|given|constant|magnetic|electric|point|set|group|system)\b/i.test(rest)) {
          return [{ rawLetter: m[1], text: rest }];
        }
      } else {
        return [{ rawLetter: m[1], text: rest }];
      }
    }

    return null;
  }

  // Scan backwards from bottom to accurately find the contiguous options block
  let optionBlockStart = -1;
  let collectedOptionsReversed = [];

  for (let i = lines.length - 1; i >= 0; i--) {
    const optsOnLine = matchLineOptions(lines[i]);
    if (optsOnLine && optsOnLine.length > 0) {
      optionBlockStart = i;
      collectedOptionsReversed.unshift(...optsOnLine);
    } else {
      if (collectedOptionsReversed.length >= 2) {
        break;
      } else {
        collectedOptionsReversed = [];
        optionBlockStart = -1;
      }
    }
  }

  let finalQuestion = "";
  let finalOptions = [];

  if (collectedOptionsReversed.length >= 2 && optionBlockStart > 0) {
    finalQuestion = lines.slice(0, optionBlockStart).join(" ").trim();
    finalOptions = collectedOptionsReversed;
  } else {
    // Forward scan fallback
    let qLines = [];
    let inOpts = false;
    for (const l of lines) {
      const match = matchLineOptions(l);
      if (match && match.length > 0) {
        inOpts = true;
        finalOptions.push(...match);
      } else if (!inOpts) {
        qLines.push(l);
      } else {
        if (finalOptions.length > 0 && !isQuestionLine(l)) {
          finalOptions[finalOptions.length - 1].text += " " + l;
        } else {
          qLines.push(l);
        }
      }
    }
    finalQuestion = qLines.join(" ").trim();
  }

  finalQuestion = finalQuestion.replace(/^(q(?:uestion)?\.?\s*\d+[\.\:\-]?\s*)/i, "").trim();
  finalQuestion = finalQuestion.replace(/\b\d+\s*mark[s]?\b/gi, "").replace(/\bnegative[:\s0-9\.]*\b/gi, "").trim();

  // Normalize option letters to (A), (B), (C), (D) across Latin, Gujarati, and Devanagari markers
  const hasAnyExplicitMarker = finalOptions.some((o) => Boolean((o.rawLetter || "").trim()));
  if (!hasAnyExplicitMarker && !isQuestionLine(finalQuestion)) {
    return { question: "", options: [] };
  }

  const rawLettersSet = new Set(finalOptions.map((o) => (o.rawLetter || "").trim()));
  const isGujKhaSet = rawLettersSet.has("ખ") || rawLettersSet.has("ઘ");
  const isDevKhaSet = rawLettersSet.has("ख") || rawLettersSet.has("घ");

  const normalizedOptions = finalOptions.slice(0, 6).map((opt, idx) => {
    let letter = String.fromCharCode(65 + idx);
    const r = (opt.rawLetter || "").trim().toUpperCase();

    if (["A", "B", "C", "D"].includes(r)) letter = r;
    else if (["1", "I", "અ", "૧", "अ", "१"].includes(r)) letter = "A";
    else if (["2", "II", "બ", "ખ", "૨", "आ", "ब", "ख", "२"].includes(r)) letter = "B";
    else if (["3", "III", "ગ", "૩", "इ", "स", "३"].includes(r)) letter = "C";
    else if (["4", "IV", "ડ", "ઘ", "૪", "ई", "द", "घ", "४"].includes(r)) letter = "D";
    else if (r === "ક") letter = isGujKhaSet ? "A" : "C";
    else if (r === "क") letter = isDevKhaSet ? "A" : "C";

    return { letter, text: opt.text };
  });

  if (normalizedOptions.length < 2 || !finalQuestion) {
    return { question: "", options: [] };
  }
  const letters = normalizedOptions.map((o) => o.letter);
  if (!letters.includes("A") || !letters.includes("B")) {
    return { question: "", options: [] };
  }

  return { question: finalQuestion || lines[0] || "", options: normalizedOptions };
}

// Solve MCQ intelligently using Knowledge Base + Semantic Scoring + Distractor Elimination
function solveMCQIntelligently(qText, options) {
  const normQ = (qText || "").toLowerCase();

  // 1. Direct Knowledge Base Match
  for (const entry of EXAM_KNOWLEDGE_BASE) {
    const matchedTriggers = entry.triggers.filter((t) => normQ.includes(t));
    if (matchedTriggers.length >= 2 || (entry.triggers.length === 1 && matchedTriggers.length === 1)) {
      for (const opt of options) {
        const normOpt = opt.text.toLowerCase();
        if (entry.keywords.some((kw) => normOpt.includes(kw))) {
          return {
            letter: opt.letter,
            text: opt.text,
            explanation: entry.explanation
          };
        }
      }
    }
  }

  // 1B. Math Expression & Numeric Resolution
  const mathCalc = trySolveMath(qText);
  if (mathCalc) {
    const numMatch = mathCalc.match(/\*\*([0-9\.\-]+)\*\*/);
    if (numMatch) {
      const calcVal = parseFloat(numMatch[1]);
      for (const opt of options) {
        const optNum = parseFloat(opt.text.replace(/[^0-9\.\-]/g, ""));
        if (!isNaN(optNum) && Math.abs(optNum - calcVal) < 0.001) {
          return {
            letter: opt.letter,
            text: opt.text,
            explanation: `Solving the mathematical expression gives **${calcVal}**, which corresponds to option **(${opt.letter})**.`
          };
        }
      }
    }
  }

  return null;
}

// Intelligent Built-in Thinking NLP Engine (Real local matches only — never guesses fake options)
function solveWithThinkingNLP(queryToSolve, cleanQ, pageContext = {}) {
  const combined = ((cleanQ || "") + " " + (queryToSolve || "") + " " + (pageContext.title || "") + " " + (pageContext.url || "")).toLowerCase();

  // A. Google Drive / Storage Controls
  if (combined.includes("drive.google.com") || combined.includes("storage") || combined.includes("quota") || (combined.includes("type") && combined.includes("modified") && combined.includes("source"))) {
    return `The symbols and labels represent Google Drive cloud storage controls and search filter options:

- **Type**: Filters items in Drive by file format (e.g. Google Docs, Spreadsheets, PDFs, Presentations, Images).
- **Modified**: Filters files by last date or time modified (e.g. Today, Last 7 days, Custom range).
- **Source**: Filters files by origin or ownership (e.g. Shared with me, Owned by me).
- **Storage**: Indicates current cloud quota allocation across Google Drive, Gmail, and Google Photos.`;
  }

  // B. MCQ Option Extraction & Exact Knowledge-Base / Math Solution
  const parsedMCQ = extractMCQ(cleanQ || queryToSolve);
  if (parsedMCQ.options && parsedMCQ.options.length >= 2) {
    const solved = solveMCQIntelligently(parsedMCQ.question, parsedMCQ.options);
    if (solved) {
      return `**Direct Answer: (${solved.letter}) ${solved.text}**\n\n**Explanation:** ${solved.explanation}`;
    }
  }

  // C. Direct Factual Query (Non-MCQ)
  const normQ = (cleanQ || queryToSolve || "").toLowerCase();
  for (const entry of EXAM_KNOWLEDGE_BASE) {
    const matchedTriggers = entry.triggers.filter((t) => normQ.includes(t));
    if (matchedTriggers.length >= 2 || (entry.triggers.length === 1 && matchedTriggers.length === 1)) {
      return `**Direct Answer: ${entry.preferredOption}**\n\n**Explanation:** ${entry.explanation}`;
    }
  }

  // D. General Deduction & Analysis (NEVER echoes question back)
  const mathAttempt = trySolveMath(cleanQ || queryToSolve);
  if (mathAttempt) {
    return mathAttempt;
  }

  const waitLeftSec = Math.max(
    isKiloPromoReady() ? 0 : Math.ceil((KILO_PROMO_COOLDOWN_UNTIL - Date.now()) / 1000),
    Date.now() < POLLINATIONS_NEXT_READY_AT ? Math.ceil((POLLINATIONS_NEXT_READY_AT - Date.now()) / 1000) : 0
  );
  const waitHint = waitLeftSec > 0 ? ` (~${waitLeftSec}s)` : "";
  return `**Live AI Busy${waitHint}**\n\nPlease click **Explain it** to retry, or add a free **Groq (14,400/day)** key in **GP Options** for instant zero-wait answers.`;
}

// Official Keyless OVHcloud Vision Model
async function callOVHVisionModel(modelName, b64Data, promptText, timeoutMs = 15000, maxTokens = 900) {
  const cdKey = `ovh:${modelName}`;
  if (!isModelReady(cdKey)) return null;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: modelName,
        max_tokens: maxTokens,
        temperature: 0.1,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: promptText },
              { type: "image_url", image_url: { url: b64Data } }
            ]
          }
        ]
      })
    });
    clearTimeout(timeoutId);
    if (res.status === 429 || res.status === 402) {
      recordTrace(`ovhVis(${modelName.slice(0, 8)})=${res.status}`);
      markModelCooldown(cdKey, 28000);
      return null;
    }
    if (res.status === 404 || res.status === 422 || res.status === 400) {
      recordTrace(`ovhVis(${modelName.slice(0, 8)})=${res.status}`);
      markModelCooldown(cdKey, 60000);
      return null;
    }
    if (res.ok) {
      const data = await res.json();
      const ans = data.choices?.[0]?.message?.content?.trim();
      if (ans && ans.length > 3) return ans;
      recordTrace(`ovhVis(${modelName.slice(0, 8)})=empty`);
    } else if (res.status >= 500) {
      recordTrace(`ovhVis(${modelName.slice(0, 8)})=${res.status}`);
      markModelCooldown(cdKey, 15000);
    }
  } catch (e) {
    clearTimeout(timeoutId);
    recordTrace(`ovhVis(${modelName.slice(0, 8)})=${e?.name === "AbortError" ? "timeout" : (e?.message || "err")}`);
    if (e?.name !== "AbortError") markModelCooldown(cdKey, 15000);
  }
  return null;
}

// Multi-Provider Auto-API Vision + OCR (OVH Qwen2.5-VL + Kilo Super-VL + Nano-Omni + OCR)
async function solveWithVisionOrOCR(imageBase64, textHint = "", pageContext = {}, isExplain = false, parsedOptions = []) {
  if (!imageBase64 || imageBase64.length < 50) return null;

  const b64Data = imageBase64.startsWith("data:") ? imageBase64 : `data:image/jpeg;base64,${imageBase64}`;
  const maxTokens = isExplain ? 1100 : 650;
  const hasNonAsciiHint = /[^\x00-\x7F]/.test(textHint || "");
  const hintBlock = textHint && textHint.trim().length > 2 ? `\nExtracted page text hint (verify against image):\n${textHint.trim().slice(0, 800)}` : "";

  const promptText = `You are GP, an accurate multilingual exam solver (supports English, Gujarati, Hindi, Marathi, Bengali, Tamil, Telugu, etc.).
Look closely at the image and read every word accurately in its original language.
- If MCQ options exist: first write "Fact:" (1 concise sentence verifying the answer), then write "Answer: **(Letter) Exact Option Text**".
- If no options exist: output the **Direct Answer** in bold first in the SAME language as the question, followed by a brief step-by-step solution (do NOT invent option letters).${hintBlock}`;

  const finalizeVis = (ans) => (parsedOptions.length >= 2 ? formatAndVerifyMCQAnswer(ans, parsedOptions) : ans);

  const callKiloVisionModel = async (modelName, timeoutMs = 25000, extraBody = {}, customMaxTokens = null) => {
    if (!isKiloPromoReady() || !isModelReady(modelName)) return null;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch("https://ai-gateway.kilo.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelName,
          max_tokens: customMaxTokens || maxTokens,
          temperature: 0.1,
          ...extraBody,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: promptText },
                { type: "image_url", image_url: { url: b64Data } }
              ]
            }
          ]
        })
      });
      clearTimeout(timeoutId);
      if (res.status === 429 || res.status === 402) {
        const errBody = await res.text().catch(() => "");
        recordTrace(`kiloVis=${res.status}`);
        if (/PROMOTION_MODEL_LIMIT_REACHED/i.test(errBody) || res.status === 429) {
          KILO_PROMO_COOLDOWN_UNTIL = Date.now() + 20000;
        }
        markModelCooldown(modelName, 25000);
        return null;
      }
      if (res.status === 404 || res.status === 422) {
        recordTrace(`kiloVis=${res.status}`);
        markModelCooldown(modelName, 30000);
        return null;
      }
      if (res.ok) {
        const data = await res.json();
        const ans = data.choices?.[0]?.message?.content?.trim();
        if (ans && ans.length > 3 && !ans.includes("Please upload") && !ans.includes("Please share") && !ans.includes("paste the screenshot")) {
          return ans;
        }
        recordTrace("kiloVis=empty");
      } else if (res.status >= 500) {
        recordTrace(`kiloVis=${res.status}`);
        markModelCooldown(modelName, 15000);
      }
    } catch (e) {
      clearTimeout(timeoutId);
      recordTrace(`kiloVis=${e?.name === "AbortError" ? "timeout" : (e?.message || "err")}`);
      markModelCooldown(modelName, e?.name === "AbortError" ? 20000 : 15000);
    }
    return null;
  };

  // Round-robin across 7 verified OVH Vision models + 2 fast-timeout Kilo Vision models
  const ovhVisCatalog = [
    ["Qwen2.5-VL-72B-Instruct", 14000, maxTokens],
    ["Qwen3.8-27B", 14000, 1600],
    ["nemotron3-omni-30b", 15000, 1400],
    ["Qwen3.6-27B", 14000, 1600],
    ["gemma-4-26b-a4b", 15000, 1400],
    ["qwen3.6-35b-a3b", 15000, 1600],
    ["Mistral-Small-3.2-24B-Instruct-2506", 15000, maxTokens]
  ];
  const visStart = AUTO_API_OVH_VIS_IDX++ % ovhVisCatalog.length;
  const ovhVisPool = ovhVisCatalog.map((_, offset) => {
    const [mName, tMs, mTok] = ovhVisCatalog[(visStart + offset) % ovhVisCatalog.length];
    return () => callOVHVisionModel(mName, b64Data, promptText, tMs, mTok);
  });
  const kiloVis1 = () => callKiloVisionModel("nvidia/nemotron-3.5-super-vl:free", 11000, { reasoning: { enabled: false } });
  const kiloVis2 = () => callKiloVisionModel("nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", 12000, {}, 1400);

  // Try 2 OVH Vision -> Kilo Super-VL (11s max) -> remaining 5 OVH Vision -> Kilo Nano-Omni (12s max)
  const steps = [
    ovhVisPool[0], ovhVisPool[1], kiloVis1,
    ovhVisPool[2], ovhVisPool[3], ovhVisPool[4], ovhVisPool[5], ovhVisPool[6], kiloVis2
  ];

  for (const runStep of steps) {
    const ans = await runStep();
    if (ans) return finalizeVis(ans);
  }

  // OCR -> Text Auto-API fallback for Latin/English crops when Vision models are cooling down
  if (!hasNonAsciiHint && isModelReady("ocr-space")) {
    const ocrText = await runFreeOCR(b64Data, 6000);
    if (ocrText && ocrText.length > 8) {
      const letterCount = (ocrText.match(/\p{L}/gu) || []).length;
      if (letterCount >= ocrText.length * 0.4) {
        const parsed = extractMCQ(ocrText);
        const isMCQ = parsed.options && parsed.options.length >= 2;
        const qToSolve = isMCQ
          ? `${parsed.question}\n${parsed.options.map((o) => `(${o.letter}) ${o.text}`).join("\n")}`
          : ocrText;
        const aiAns = await solveWithFreeAI(qToSolve, isMCQ, isExplain, parsed.options);
        if (aiAns && aiAns.length > 3 && !aiAns.includes("Please upload") && !aiAns.includes("paste the screenshot")) {
          return aiAns;
        }
      }
    }
  }

  // Silent 7s -> 12s -> 20s Vision Cooldown Recovery (retries Kilo + oldest 2 OVH models per pass, avoiding 429 storms!)
  for (const waitMs of [7000, 12000, 20000]) {
    await new Promise((r) => setTimeout(r, waitMs));
    KILO_PROMO_COOLDOWN_UNTIL = 0;
    MODEL_COOLDOWN_UNTIL.delete("nvidia/nemotron-3.5-super-vl:free");
    const kiloRetry = await callKiloVisionModel("nvidia/nemotron-3.5-super-vl:free", 12000, { reasoning: { enabled: false } });
    if (kiloRetry) return finalizeVis(kiloRetry);

    const sortedOvh = [...ovhVisCatalog].sort(
      (a, b) => (MODEL_COOLDOWN_UNTIL.get(`ovh:${a[0]}`) || 0) - (MODEL_COOLDOWN_UNTIL.get(`ovh:${b[0]}`) || 0)
    );
    for (const [mName, tMs, mTok] of sortedOvh.slice(0, 2)) {
      MODEL_COOLDOWN_UNTIL.delete(`ovh:${mName}`);
      const retryAns = await callOVHVisionModel(mName, b64Data, promptText, tMs, mTok);
      if (retryAns) return finalizeVis(retryAns);
    }
  }

  return null;
}

// Free Cloud OCR Engine with Rate-Limit & Network Cooldown
async function runFreeOCR(b64DataUrl, timeoutMs = 5000) {
  if (!isModelReady("ocr-space")) return null;
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    const formData = new URLSearchParams();
    formData.append("base64Image", b64DataUrl);
    formData.append("apikey", "helloworld");
    formData.append("OCREngine", "2");

    const res = await fetch("https://api.ocr.space/parse/image", {
      method: "POST",
      signal: controller.signal,
      body: formData
    });

    clearTimeout(timeoutId);
    if (res.status === 403 || res.status === 429) {
      markModelCooldown("ocr-space", 300000);
      return null;
    }
    if (res.ok) {
      const data = await res.json();
      if (data.IsErroredOnProcessing && /limit|quota|maximum/i.test(String(data.ErrorMessage || ""))) {
        markModelCooldown("ocr-space", 300000);
        return null;
      }
      const txt = data.ParsedResults?.[0]?.ParsedText?.trim();
      if (txt && txt.length > 5) {
        return txt;
      }
    }
  } catch (e) {
    // If OCR endpoint is unreachable/blocked on this network, skip it for 10 min
    markModelCooldown("ocr-space", 600000);
    console.warn("OCR.Space fetch error:", e.message || e);
  }
  return null;
}

// Helper to call a single Kilo AI model with automatic 429 promo-burst detection
async function callKiloTextModel(modelName, systemContent, promptText, timeoutMs = 25000, maxTokens = 450, extraBody = {}) {
  if (!isKiloPromoReady() || !isModelReady(modelName)) return null;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("https://ai-gateway.kilo.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: modelName,
        max_tokens: maxTokens,
        temperature: 0.1,
        ...extraBody,
        messages: [
          { role: "system", content: systemContent },
          { role: "user", content: promptText }
        ]
      })
    });
    clearTimeout(timeoutId);
    if (res.status === 429 || res.status === 402) {
      const raHeader = res.headers.get("retry-after");
      const raMs = raHeader && !isNaN(raHeader) ? Math.min(45000, Math.max(5000, Number(raHeader) * 1000)) : 20000;
      const errBody = await res.text().catch(() => "");
      recordTrace(`kilo=${res.status}`);
      if (/PROMOTION_MODEL_LIMIT_REACHED/i.test(errBody) || res.status === 429) {
        KILO_PROMO_COOLDOWN_UNTIL = Date.now() + raMs;
      }
      markModelCooldown(modelName, raMs);
      return null;
    }
    if (res.status === 404 || res.status === 400) {
      recordTrace(`kilo=${res.status}`);
      markModelCooldown(modelName, res.status === 404 ? 300000 : 30000);
      return null;
    }
    if (res.ok) {
      const data = await res.json();
      const answer = data.choices?.[0]?.message?.content?.trim();
      if (answer && answer.length > 1 && !answer.includes("Payment Required") && !answer.includes("Free limit reached")) {
        return answer;
      }
      recordTrace("kilo=empty");
    } else if (res.status >= 500) {
      recordTrace(`kilo=${res.status}`);
      markModelCooldown(modelName, 10000);
    }
  } catch (e) {
    clearTimeout(timeoutId);
    recordTrace(`kilo=${e?.name === "AbortError" ? "timeout" : (e?.message || "err")}`);
    if (e?.name !== "AbortError" && !modelName.includes("lightning")) {
      markModelCooldown(modelName, 15000);
    }
  }
  return null;
}

// Pollinations Fallback with 45s bucket tracking & smart auto-wait
async function callPollinationsText(systemContent, promptText, timeoutMs = 16000, isRetry = false, maxWaitSec = 14) {
  const now = Date.now();
  if (now < POLLINATIONS_NEXT_READY_AT) {
    const waitMs = POLLINATIONS_NEXT_READY_AT - now;
    if (waitMs <= maxWaitSec * 1000) {
      await new Promise((r) => setTimeout(r, waitMs));
    } else {
      return null;
    }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("https://text.pollinations.ai/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        messages: [
          { role: "system", content: systemContent },
          { role: "user", content: promptText }
        ],
        seed: 42
      })
    });
    clearTimeout(timeoutId);
    if (res.status === 402 || res.status === 429) {
      const errText = await res.text().catch(() => "");
      recordTrace(`poll=${res.status}`);
      const m = errText.match(/(?:wait|retry after)\s+(\d+)\s*s/i);
      const waitSec = m ? parseInt(m[1], 10) : 20;
      POLLINATIONS_NEXT_READY_AT = Date.now() + (waitSec + 1) * 1000;
      if (!isRetry && waitSec >= 1 && waitSec <= maxWaitSec) {
        await new Promise((r) => setTimeout(r, (waitSec + 1) * 1000));
        return await callPollinationsText(systemContent, promptText, timeoutMs, true, maxWaitSec);
      }
      return null;
    }
    if (res.ok) {
      const text = await res.text();
      POLLINATIONS_NEXT_READY_AT = Date.now() + 46000;
      if (text && text.trim().length > 0 && !text.includes("Payment Required") && !text.includes("Free limit reached") && !text.includes("budget")) {
        return text.trim();
      }
      recordTrace("poll=blocked-txt");
    }
  } catch (e) {
    clearTimeout(timeoutId);
    recordTrace(`poll=${e?.name === "AbortError" ? "timeout" : (e?.message || "err")}`);
    if (e?.name !== "AbortError") {
      markModelCooldown("pollinations", 15000);
    }
  }
  return null;
}

function needsLogicalReasoning(question, isMCQ = false) {
  if (isMCQ) return true;
  if (/[^\x00-\x7F]/.test(question || "")) return true;
  return /\b(taller|shorter|older|younger|heavier|lighter|faster|slower|greater|smaller|least|most|shortest|tallest|can't be determined|cannot be determined|not enough|data inadequate|none of these|neither|both|all of|blood|father|mother|sister|brother|uncle|aunt|north|south|east|west|ratio|percent|profit|loss|speed|distance|train|boat|pipe|clock|calendar|series|missing|odd one out|except|incorrect|false|not true|calculate|find the value|how many)\b/i.test(question || "");
}

function formatAndVerifyMCQAnswer(rawAnswer, parsedOptions = []) {
  if (!rawAnswer) return rawAnswer;
  const trimmed = rawAnswer.trim();

  const ansMatch = trimmed.match(/(?:^|\n)\s*\*{0,2}(?:Final\s+|Correct\s+)?(?:Answer|જવાબ|उत्तर)\*{0,2}\s*:\s*(.+?)(?:\n|$)/i);
  const factMatch = trimmed.match(/(?:^|\n)\s*\*{0,2}(?:Fact|Explanation|Analysis|Reasoning|સમજૂતી|स्पष्टीकरण)\*{0,2}\s*:\s*([\s\S]*?)(?=(?:\n\s*\*{0,2}(?:Final\s+|Correct\s+)?(?:Answer|જવાબ|उत्तर)\*{0,2}\s*:)|$)/i);

  let answerLine = ansMatch ? ansMatch[1].trim() : "";
  let explanation = factMatch ? factMatch[1].trim() : "";
  let matchedSpanToRemove = ansMatch ? ansMatch[0] : "";

  // Fallback: if model omitted "Answer:" and put **(B) ...** on the final line, extract it
  if (!answerLine) {
    const lines = trimmed.split("\n").map((l) => l.trim()).filter(Boolean);
    const lastLine = lines[lines.length - 1] || "";
    const lastClean = lastLine.replace(/\*\*/g, "").replace(/^(?:option|choice|correct answer|answer|જવાબ|उत्तर)\s*[:\-]?\s*/i, "").trim();
    if (/^\(?[A-Fa-f1-4અબકડ૧૨૩૪अआइईबसदकखगघ१२३४]\)?[\.\:\)]?\s+/.test(lastClean) || /^\([A-Fa-f1-4અબકડ૧૨૩૪]\)$/.test(lastClean)) {
      answerLine = lastLine;
      matchedSpanToRemove = lastLine;
      if (lines.length > 1) {
        explanation = lines.slice(0, -1).join("\n").trim();
      }
    }
  }

  if (!answerLine) {
    return trimmed;
  }

  const cleanAns = answerLine
    .replace(/\*\*/g, "")
    .replace(/^(?:the\s+correct\s+answer\s+is|correct\s+answer|option|choice|જવાબ|उत्तर)\s*[:\-]?\s*/i, "")
    .trim();
  const letterTextMatch = cleanAns.match(/^[\(\[]?([A-Fa-f1-4અબકડ૧૨૩૪अआइईबसदकखगघ१२३४])[\)\]\.\:\-]?\s*(.*)$/);
  const mapAnyMarkerToLetter = (raw) => {
    const u = (raw || "").trim().toUpperCase();
    if (["A", "B", "C", "D", "E", "F"].includes(u)) return u;
    if (["1", "અ", "૧", "अ", "१"].includes(u)) return "A";
    if (["2", "બ", "ખ", "૨", "आ", "ब", "ख", "२"].includes(u)) return "B";
    if (["3", "ક", "ગ", "૩", "इ", "स", "ग", "३"].includes(u)) return "C";
    if (["4", "ડ", "ઘ", "૪", "ई", "द", "घ", "४"].includes(u)) return "D";
    return u;
  };
  let chosenLetter = letterTextMatch ? mapAnyMarkerToLetter(letterTextMatch[1]) : "";
  let chosenText = letterTextMatch ? letterTextMatch[2].trim() : cleanAns;

  if (Array.isArray(parsedOptions) && parsedOptions.length >= 2) {
    const normStr = (s) => (s || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
    const normChosen = normStr(chosenText);
    let bestOpt = null;
    let bestScore = 0;

    if (normChosen.length > 0) {
      for (const opt of parsedOptions) {
        const normOpt = normStr(opt.text);
        if (!normOpt) continue;
        if (normOpt === normChosen) {
          bestOpt = opt;
          bestScore = 1000;
          break;
        }
        const chosenWords = new Set(normChosen.split(" ").filter(Boolean));
        const optWords = normOpt.split(" ").filter(Boolean);
        const overlap = optWords.filter((w) => chosenWords.has(w)).length;
        const score = overlap / Math.max(1, Math.max(optWords.length, chosenWords.size));
        if (score > bestScore) {
          bestScore = score;
          bestOpt = opt;
        }
      }
    }

    if (bestOpt && bestScore >= 0.7) {
      chosenLetter = bestOpt.letter;
      chosenText = bestOpt.text;
    } else if (chosenLetter) {
      const byLetter = parsedOptions.find((o) => o.letter === chosenLetter);
      if (byLetter) {
        chosenText = byLetter.text;
      }
    }
  }

  const header = chosenLetter
    ? `**(${chosenLetter}) ${chosenText}**`
    : `**${chosenText}**`;

  if (!explanation && matchedSpanToRemove) {
    explanation = trimmed.replace(matchedSpanToRemove, "").trim();
  }
  explanation = explanation.replace(/(?:^|\n)\s*\*{0,2}(?:Fact|Explanation|Analysis|Reasoning|સમજૂતી|स्पष्टीकरण)\*{0,2}\s*:\s*\*{0,2}\s*/gi, "\n").trim();

  return explanation ? `${header}\n\n${explanation}` : header;
}

// Official Keyless OVHcloud Text Model (rotates per-model 2-RPM limits cleanly across 5 models)
async function callOVHTextModel(modelName, systemContent, promptText, timeoutMs = 15000, maxTokens = 900) {
  const cdKey = `ovh:${modelName}`;
  if (!isModelReady(cdKey)) return null;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: modelName,
        max_tokens: maxTokens,
        temperature: 0.1,
        messages: [
          { role: "system", content: systemContent },
          { role: "user", content: promptText }
        ]
      })
    });
    clearTimeout(timeoutId);
    if (res.status === 429 || res.status === 402) {
      recordTrace(`ovh(${modelName.slice(0, 7)})=${res.status}`);
      markModelCooldown(cdKey, 28000);
      return null;
    }
    if (res.status === 404 || res.status === 400) {
      recordTrace(`ovh(${modelName.slice(0, 7)})=${res.status}`);
      markModelCooldown(cdKey, 120000);
      return null;
    }
    if (res.ok) {
      const data = await res.json();
      const answer = data.choices?.[0]?.message?.content?.trim();
      if (answer && answer.length > 1) return answer;
      recordTrace(`ovh(${modelName.slice(0, 7)})=empty`);
    } else if (res.status >= 500) {
      recordTrace(`ovh(${modelName.slice(0, 7)})=${res.status}`);
      markModelCooldown(cdKey, 15000);
    }
  } catch (e) {
    clearTimeout(timeoutId);
    recordTrace(`ovh(${modelName.slice(0, 7)})=${e?.name === "AbortError" ? "timeout" : (e?.message || "err")}`);
    if (e?.name !== "AbortError") markModelCooldown(cdKey, 15000);
  }
  return null;
}

// Optional On-Device Chrome Built-in AI (Gemini Nano, zero network & zero quota limit if enabled)
async function callChromeBuiltInAI(systemContent, promptText) {
  try {
    const lmApi = globalThis.LanguageModel || globalThis.ai?.languageModel;
    if (!lmApi) return null;
    const avail = lmApi.availability ? await lmApi.availability() : (await lmApi.capabilities?.())?.available;
    if (avail && avail !== "no" && avail !== "unavailable") {
      const session = await lmApi.create({ systemPrompt: systemContent });
      const res = await session.prompt(promptText);
      try { session.destroy?.(); } catch (e) {}
      if (res && res.trim().length > 1) return res.trim();
    }
  } catch (e) {}
  return null;
}

// Multi-Provider Auto-API Rotation (OVHcloud + Kilo AI + Pollinations + Chrome AI)
// Splits load across independent providers & per-model buckets so rapid usage stays seamless!
async function solveWithFreeAI(question, isMCQ = false, isExplain = false, parsedOptions = []) {
  const useReasoning = needsLogicalReasoning(question, isMCQ);

  const deepThinkingPrompt = isMCQ
    ? `Analyze carefully in the question's original language and verify ALL options word-for-word before choosing.
RULES:
1. Understand the exact meaning in the question's language (Gujarati, Hindi, Marathi, Bengali, Tamil, English, etc.). Watch negative words (નથી, નહીં, સિવાય, NOT, EXCEPT, नहीं, सिवाय).
2. NEVER assume any unstated comparison (if A > B and A > C, B vs C is unknown — choose "Can't be determined" / "નક્કી કરી શકાય નહીં" if listed).
3. Write "Fact:" with ONE brief sentence (concise English or native script) verifying the answer.
4. Write "Answer: **(Letter) Exact Option Text**" copying the exact matching option letter and exact text verbatim.

${question}`
    : `Solve directly and accurately (understands Gujarati, Hindi, English, and all languages). State the **Direct Answer** in bold first (do NOT invent option letters A/B/C/D), followed by a concise explanation${isExplain ? " with clear steps" : ""}.

${question}`;

  const systemContent = isMCQ
    ? 'You are GP, an exact multilingual exam solver (Gujarati, Hindi, English, and all world languages). Write "Fact: <1 concise sentence>" FIRST, then "Answer: **(Letter) Exact Option Text**" verbatim.'
    : "You are GP, a fast multilingual academic AI assistant. Output the **Direct Answer** in bold first, then a concise explanation.";

  const primaryExtra = useReasoning ? { reasoning: { effort: "low" } } : { reasoning: { enabled: false } };
  const primaryMaxTokens = useReasoning ? 2600 : (isExplain ? 900 : 500);
  const finalize = (raw) => (isMCQ ? formatAndVerifyMCQAnswer(raw, parsedOptions) : raw);

  const ovhCatalog = [
    ["DeepSeek-V4.1-Flash-1017", 13000, 1600],
    ["Qwen3.8-27B", 12000, 1800],
    ["Qwen2.5-VL-72B-Instruct", 12000, 800],
    ["Mistral-Small-3.2-24B-Instruct-2506", 12000, 800],
    ["nemotron3-omni-30b", 13000, 1800],
    ["gpt-oss-120b", 14000, 1600],
    ["Meta-Llama-3_3-70B-Instruct", 12000, 800],
    ["gpt-oss-20b", 13000, 1600],
    ["nemotron3-nano-30b", 13000, 1800],
    ["gemma-4-26b-a4b", 13000, 1800],
    ["qwen3.6-35b-a3b", 14000, 1800],
    ["Qwen3.6-27B", 14000, 1800]
  ];
  const ovhStart = AUTO_API_OVH_IDX++ % ovhCatalog.length;
  const tryOvhModels = ovhCatalog.map((_, offset) => {
    const [mName, tMs, maxTok] = ovhCatalog[(ovhStart + offset) % ovhCatalog.length];
    return () => callOVHTextModel(mName, systemContent, deepThinkingPrompt, tMs, maxTok);
  });

  const tryKiloFast = () =>
    callKiloTextModel("nvidia/nemotron-3.5-lightning:free", systemContent, deepThinkingPrompt, 22000, primaryMaxTokens, primaryExtra);

  const tryKiloBackup = async () => {
    const s = await callKiloTextModel("nvidia/nemotron-3.5-super-vl:free", systemContent, deepThinkingPrompt, 9000, 700, { reasoning: { enabled: false } });
    if (s) return s;
    return await callKiloTextModel("nvidia/nemotron-3-ultra-550b-a55b:free", systemContent, deepThinkingPrompt, 15000, 2400, { reasoning: { effort: "low" } });
  };

  // Alternate primary provider every request (OVHcloud 12-model pool <-> Kilo) so neither hits RPM limits!
  const startWithOVH = (AUTO_API_RR_INDEX++ % 2 === 0) || !isKiloPromoReady();

  if (startWithOVH) {
    for (let i = 0; i < 3; i++) {
      const r = await tryOvhModels[i]();
      if (r) return finalize(r);
    }
    if (isKiloPromoReady()) {
      const kr = await tryKiloFast();
      if (kr) return finalize(kr);
    }
    for (let i = 3; i < tryOvhModels.length; i++) {
      const r = await tryOvhModels[i]();
      if (r) return finalize(r);
    }
    if (isKiloPromoReady()) {
      const kb = await tryKiloBackup();
      if (kb) return finalize(kb);
    }
  } else {
    if (isKiloPromoReady()) {
      const kr = await tryKiloFast();
      if (kr) return finalize(kr);
    }
    for (let i = 0; i < 5; i++) {
      const r = await tryOvhModels[i]();
      if (r) return finalize(r);
    }
    if (isKiloPromoReady()) {
      const kb = await tryKiloBackup();
      if (kb) return finalize(kb);
    }
    for (let i = 5; i < tryOvhModels.length; i++) {
      const r = await tryOvhModels[i]();
      if (r) return finalize(r);
    }
  }

  // Dedicated Pollinations fallback (full 46s wait ceiling & 25s fetch timeout guarantees 1 live reply per 45s)
  const pollRes = await callPollinationsText(systemContent, deepThinkingPrompt, 25000, false, 46);
  if (pollRes) return finalize(pollRes);

  // On-device Chrome Built-in AI if enabled
  const nanoRes = await callChromeBuiltInAI(systemContent, deepThinkingPrompt);
  if (nanoRes) return finalize(nanoRes);

  // Final cooldown-recovery wait on whichever resets soonest (OVH or Kilo)
  const ovhTextWaits = ovhCatalog.map(([m]) => Math.max(0, (MODEL_COOLDOWN_UNTIL.get(`ovh:${m}`) || 0) - Date.now())).filter((w) => w > 0);
  const minOvhWait = ovhTextWaits.length > 0 ? Math.min(...ovhTextWaits) : 28000;
  const kiloWait = Math.max(0, KILO_PROMO_COOLDOWN_UNTIL - Date.now());
  const bestWait = Math.min(28000, Math.min(minOvhWait, kiloWait > 0 ? kiloWait : 28000));
  if (bestWait > 0) {
    await new Promise((r) => setTimeout(r, bestWait + 400));
  } else {
    await new Promise((r) => setTimeout(r, 8000));
  }

  KILO_PROMO_COOLDOWN_UNTIL = 0;
  MODEL_COOLDOWN_UNTIL.delete("nvidia/nemotron-3.5-lightning:free");
  const kiloRetry = await tryKiloFast();
  if (kiloRetry) return finalize(kiloRetry);

  for (const [mName, tMs, maxTok] of ovhCatalog.slice(0, 3)) {
    MODEL_COOLDOWN_UNTIL.delete(`ovh:${mName}`);
    const ovhRetry = await callOVHTextModel(mName, systemContent, deepThinkingPrompt, tMs, maxTok);
    if (ovhRetry) return finalize(ovhRetry);
  }

  return null;
}

// Multi-Provider Personal Key Router (100% Unlimited Speed: Gemini AIza..., Groq gsk_..., OpenRouter sk-or-..., Kilo)
async function solveWithPersonalKeys(question, imageBase64, keys, preferredModel, isExplain = false, isMCQ = false, parsedOptions = []) {
  const finalize = (raw) => (isMCQ ? formatAndVerifyMCQAnswer(raw, parsedOptions) : raw);
  const systemContent = isMCQ
    ? 'You are GP, an exact multilingual exam solver (Gujarati, Hindi, English, and all world languages). Write "Fact: <1 concise sentence>" FIRST, then "Answer: **(Letter) Exact Option Text**" verbatim.'
    : "You are GP, a fast multilingual academic AI assistant. Output the **Direct Answer** in bold first, then a concise explanation.";
  const userPrompt = isMCQ
    ? `Verify ALL options word-for-word in the question's original language (watch negative words like NOT/નથી/સિવાય). First write "Fact: <1 concise sentence>", then "Answer: **(Letter) Exact Option Text**" verbatim.\n\n${question}`
    : `${question && question.trim().length > 0 ? question : "Solve the question shown in the attached image."}\nState the **Direct Answer** in bold first, followed by a concise ${isExplain ? "step-by-step" : "1-2 sentence"} explanation.`;

  const callOpenAICompatKey = async (url, key, modelName, extraHeaders = {}) => {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 25000);
    try {
      const userContent = imageBase64 && imageBase64.length > 50
        ? [
            { type: "text", text: userPrompt },
            {
              type: "image_url",
              image_url: { url: imageBase64.startsWith("data:") ? imageBase64 : `data:image/jpeg;base64,${imageBase64}` }
            }
          ]
        : userPrompt;

      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
          ...extraHeaders
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelName,
          max_tokens: isExplain ? 1600 : 1200,
          temperature: 0.1,
          messages: [
            { role: "system", content: systemContent },
            { role: "user", content: userContent }
          ]
        })
      });
      clearTimeout(tid);
      if (!res.ok) return null;
      const data = await res.json();
      const ans = data.choices?.[0]?.message?.content?.trim();
      return ans || null;
    } catch (e) {
      clearTimeout(tid);
      return null;
    }
  };

  for (const key of keys) {
    if (key.startsWith("gsk_")) {
      const groqCandidates = imageBase64 && imageBase64.length > 50
        ? ["meta-llama/llama-4-scout-17b-16e-instruct", "meta-llama/llama-4-maverick-17b-128e-instruct"]
        : ["openai/gpt-oss-120b", "meta-llama/llama-4-scout-17b-16e-instruct", "openai/gpt-oss-20b"];
      for (const gm of groqCandidates) {
        const ans = await callOpenAICompatKey("https://api.groq.com/openai/v1/chat/completions", key, gm);
        if (ans) return { success: true, answer: finalize(ans) };
      }
    } else if (key.startsWith("sk-or-")) {
      const ans = await callOpenAICompatKey("https://openrouter.ai/api/v1/chat/completions", key, "openrouter/free");
      if (ans) return { success: true, answer: finalize(ans) };
    } else if (key.startsWith("AIza")) {
      for (const gm of [...new Set([preferredModel || "gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.0-flash"])]) {
        const res = await solveWithGeminiAPI(userPrompt, imageBase64, key, gm, isExplain);
        if (res && res.success && res.answer) {
          return { success: true, answer: finalize(res.answer) };
        }
      }
    } else {
      const kiloModel = imageBase64 && imageBase64.length > 50
        ? "nvidia/nemotron-3.5-super-vl:free"
        : "nvidia/nemotron-3.5-lightning:free";
      const ans = await callOpenAICompatKey("https://ai-gateway.kilo.ai/api/v1/chat/completions", key, kiloModel);
      if (ans) return { success: true, answer: finalize(ans) };
    }
  }
  return { success: false, error: "Personal API keys failed or exceeded quota." };
}

// Own Vercel / Cloudflare Worker AI Backend Proxy
async function solveViaCustomBackend(rawUrl, secret, question, imageBase64, isExplain = false, isMCQ = false, parsedOptions = [], pageContext = {}) {
  let targetUrl = rawUrl.trim().replace(/\/+$/, "");
  if (!/\/api\/solve$/i.test(targetUrl) && /^https?:\/\/[^/]+$/i.test(targetUrl)) {
    targetUrl += "/api/solve";
  }

  const headers = { "Content-Type": "application/json" };
  if (secret) headers["X-GP-Secret"] = secret;

  const payloadBody = JSON.stringify({
    question: question || "",
    imageBase64: imageBase64 || "",
    isExplain,
    isMCQ,
    options: parsedOptions,
    pageContext
  });

  // Adaptive timeouts for slow/medium connections + automatic retries on transient drops
  const timeoutMs = imageBase64 ? 36000 : 25000;
  const retryDelays = [600, 1400];
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(targetUrl, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: payloadBody
      });
      clearTimeout(timeoutId);
      if (!res.ok) {
        recordTrace(`backend=${res.status}`);
        if (attempt < 2 && res.status >= 500) {
          await new Promise((r) => setTimeout(r, retryDelays[attempt]));
          continue;
        }
        return null;
      }
      const data = await res.json();
      const rawAns = data?.answer?.trim();
      if (data?.success && rawAns && rawAns.length > 2) {
        const formatted = isMCQ ? formatAndVerifyMCQAnswer(rawAns, parsedOptions) : rawAns;
        return { success: true, answer: formatted };
      }
      return null;
    } catch (e) {
      clearTimeout(timeoutId);
      const isAbort = e?.name === "AbortError";
      recordTrace(`backend=${isAbort ? "timeout" : (e?.message || "err")}`);
      if (attempt < 2 && !isAbort) {
        await new Promise((r) => setTimeout(r, retryDelays[attempt]));
        continue;
      }
      return null;
    }
  }
  return null;
}

// Optional Cloud Gemini (Vision + Text) with fast timeout
async function solveWithGeminiAPI(question, imageBase64, apiKey, model, isExplain = false) {
  const parts = [];

  const promptText = question && question.trim().length > 0
    ? question
    : `State the DIRECT ACCURATE FINAL ANSWER first in bold (e.g. **(b) Option Text** or **42**). Follow with a concise ${isExplain ? "step-by-step" : "1-2 sentence"} explanation for the question in the image.`;

  parts.push({ text: promptText });

  if (imageBase64 && imageBase64.length > 50) {
    parts.push({
      inline_data: {
        mime_type: "image/jpeg",
        data: imageBase64
      }
    });
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          maxOutputTokens: isExplain ? 650 : 350,
          temperature: 0.1
        }
      })
    });
    clearTimeout(timeoutId);

    const result = await response.json();
    if (!response.ok) {
      return { success: false, error: result.error?.message || "Gemini API error" };
    }

    const answerText = result.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!answerText) {
      return { success: false, error: "Empty response from Gemini." };
    }

    return { success: true, answer: answerText };
  } catch (e) {
    clearTimeout(timeoutId);
    return { success: false, error: e.message || "Gemini API timeout" };
  }
}

// Instant Offline Math & Algebra Resolver (0ms, Unlimited)
function trySolveMath(text) {
  if (!text) return null;
  const trimmed = text.trim();

  // 1. Pure arithmetic expression
  const clean = trimmed.replace(/×/g, "*").replace(/÷/g, "/").replace(/=/g, " ").trim();
  const mathPattern = /^[0-9\s\+\-\*\/\(\)\.\^%]+$/;
  if (mathPattern.test(clean) && /[0-9]/.test(clean) && /[\+\-\*\/\^%]/.test(clean)) {
    try {
      const sanitized = clean.replace(/\^/g, "**");
      const result = Function('"use strict";return (' + sanitized + ')')();
      if (typeof result === "number" && !isNaN(result) && isFinite(result)) {
        const rounded = Number.isInteger(result) ? result : Number(result.toFixed(6));
        return `**Direct Answer:** **${rounded}**\n\n**Calculation:** \`${clean.trim()} = ${rounded}\``;
      }
    } catch (e) {}
  }

  // 2. Percentage: "15% of 200"
  const pctMatch = trimmed.match(/^(?:what\s+is\s+)?([0-9]+(?:\.[0-9]+)?)\s*%\s+of\s+([0-9]+(?:\.[0-9]+)?)\s*\??$/i);
  if (pctMatch) {
    const pct = parseFloat(pctMatch[1]);
    const base = parseFloat(pctMatch[2]);
    const val = Number(((pct / 100) * base).toFixed(6));
    return `**Direct Answer:** **${val}**\n\n**Calculation:** \`(${pct} / 100) × ${base} = ${val}\``;
  }

  // 3. Square root: "sqrt(144)" or "√144"
  const sqrtMatch = trimmed.match(/^(?:what\s+is\s+)?(?:sqrt\s*\(|√\s*)([0-9]+(?:\.[0-9]+)?)\)?\s*\??$/i);
  if (sqrtMatch) {
    const num = parseFloat(sqrtMatch[1]);
    const val = Number(Math.sqrt(num).toFixed(6));
    return `**Direct Answer:** **${val}**\n\n**Calculation:** \`√${num} = ${val}\``;
  }

  // 4. Simple 1-variable linear equation: "3x + 7 = 22"
  const eqMatch = trimmed.match(/^(?:solve(?:\s+for\s+x)?[:\s]+)?([\-+]?\d*(?:\.\d+)?)\s*x\s*(?:([+\-])\s*(\d+(?:\.\d+)?))?\s*=\s*([\-+]?\d+(?:\.\d+)?)\s*$/i);
  if (eqMatch) {
    const rawA = eqMatch[1];
    const a = rawA === "" || rawA === "+" ? 1 : rawA === "-" ? -1 : parseFloat(rawA);
    const op = eqMatch[2] || "+";
    const bVal = eqMatch[3] ? parseFloat(eqMatch[3]) : 0;
    const b = op === "-" ? -bVal : bVal;
    const c = parseFloat(eqMatch[4]);
    if (!isNaN(a) && a !== 0 && !isNaN(b) && !isNaN(c)) {
      const x = Number(((c - b) / a).toFixed(6));
      return `**Direct Answer:** **x = ${x}**\n\n**Calculation:** \`${trimmed} → ${a}x = ${c - b} → x = ${x}\``;
    }
  }

  return null;
}
