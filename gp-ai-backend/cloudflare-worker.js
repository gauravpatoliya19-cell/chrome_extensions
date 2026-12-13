// Cloudflare Worker AI Proxy for GP Chrome Extension (Free Plan Ready)
// Deploy at https://dash.cloudflare.com -> Workers & Pages -> Create Worker -> Paste & Deploy
// Optional Secrets (Settings -> Variables and Secrets): GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY, GP_ACCESS_SECRET

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-GP-Secret"
};

function parseKeys(val) {
  return String(val || "")
    .split(/[\s,;]+/)
    .map((k) => k.trim())
    .filter((k) => k.length > 12);
}

async function callOpenAI(url, model, messages, maxTokens, apiKey = "", extra = {}) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0.1, ...extra, messages })
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    return text && text.length > 1 ? text : null;
  } catch (e) {
    return null;
  }
}

async function callGemini(apiKey, promptText, imageBase64, isExplain) {
  const parts = [{ text: promptText }];
  if (imageBase64 && imageBase64.length > 50) {
    const raw = imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64;
    parts.push({ inline_data: { mime_type: "image/jpeg", data: raw } });
  }
  for (const model of ["gemini-2.5-flash", "gemini-2.0-flash"]) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { maxOutputTokens: isExplain ? 900 : 450, temperature: 0.1 }
          })
        }
      );
      if (!res.ok) continue;
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (text && text.length > 1) return { answer: text, provider: `gemini:${model}` };
    } catch (e) {}
  }
  return null;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const groqKeys = parseKeys(env.GROQ_API_KEYS || env.GROQ_API_KEY);
    const geminiKeys = parseKeys(env.GEMINI_API_KEYS || env.GEMINI_API_KEY);
    const openrouterKeys = parseKeys(env.OPENROUTER_API_KEY);

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/api/health")) {
      return Response.json(
        {
          ok: true,
          service: "gp-cloudflare-worker",
          configuredKeys: {
            groq: groqKeys.length,
            gemini: geminiKeys.length,
            openrouter: openrouterKeys.length
          },
          autoApiFallback: true
        },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    if (request.method !== "POST") {
      return Response.json({ success: false, error: "Method not allowed" }, { status: 405, headers: CORS_HEADERS });
    }

    if (env.GP_ACCESS_SECRET && (request.headers.get("x-gp-secret") || "") !== String(env.GP_ACCESS_SECRET).trim()) {
      return Response.json({ success: false, error: "Unauthorized" }, { status: 401, headers: CORS_HEADERS });
    }

    const body = await request.json().catch(() => null);
    if (!body) {
      return Response.json({ success: false, error: "Invalid JSON" }, { status: 400, headers: CORS_HEADERS });
    }

    const cleanQ = String(body.question || "").trim();
    const imageBase64 = typeof body.imageBase64 === "string" ? body.imageBase64.trim() : "";
    const isExplain = Boolean(body.isExplain) || /explain step-by-step/i.test(cleanQ);
    const isMCQ = Boolean(body.isMCQ);
    const hasImage = imageBase64.length > 50;
    const needVisionFirst = hasImage && (/^explain the solution in step-by-step detail/i.test(cleanQ) || cleanQ.length < 10);

    const systemContent = isMCQ
      ? 'You are GP, an exact multilingual exam solver. Write "Fact: <1 concise sentence>" FIRST, then "Answer: **(Letter) Exact Option Text**" verbatim.'
      : "You are GP, a fast multilingual academic AI assistant. Output the **Direct Answer** in bold first, then a concise explanation.";
    const textPrompt = isMCQ
      ? `Analyze carefully in the question's original language and verify ALL options before choosing.\nWrite "Fact:" then "Answer: **(Letter) Exact Option Text**".\n\n${cleanQ}`
      : `${cleanQ}\n\nState the **Direct Answer** in bold first.`;

    if (needVisionFirst) {
      for (const k of geminiKeys) {
        const g = await callGemini(k, "Solve the question shown in the image accurately in its original language.", imageBase64, isExplain);
        if (g) return Response.json({ success: true, ...g }, { status: 200, headers: CORS_HEADERS });
      }
      const dataUrl = imageBase64.startsWith("data:") ? imageBase64 : `data:image/jpeg;base64,${imageBase64}`;
      const visMsgs = [{ role: "user", content: [{ type: "text", text: "Solve the question in this image accurately." }, { type: "image_url", image_url: { url: dataUrl } }] }];
      for (const k of groqKeys) {
        const a = await callOpenAI("https://api.groq.com/openai/v1/chat/completions", "meta-llama/llama-4-scout-17b-16e-instruct", visMsgs, 900, k);
        if (a) return Response.json({ success: true, answer: a, provider: "groq:vision" }, { status: 200, headers: CORS_HEADERS });
      }
      for (const m of ["Qwen2.5-VL-72B-Instruct", "Qwen3.8-27B", "nemotron3-omni-30b"]) {
        const a = await callOpenAI("https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions", m, visMsgs, 1200);
        if (a) return Response.json({ success: true, answer: a, provider: `ovh-vis:${m}` }, { status: 200, headers: CORS_HEADERS });
      }
    } else {
      const msgs = [{ role: "system", content: systemContent }, { role: "user", content: textPrompt }];
      for (const k of groqKeys) {
        for (const gm of ["openai/gpt-oss-120b", "meta-llama/llama-4-scout-17b-16e-instruct", "openai/gpt-oss-20b"]) {
          const a = await callOpenAI("https://api.groq.com/openai/v1/chat/completions", gm, msgs, 1500, k);
          if (a) return Response.json({ success: true, answer: a, provider: `groq:${gm}` }, { status: 200, headers: CORS_HEADERS });
        }
      }
      for (const k of geminiKeys) {
        const g = await callGemini(k, textPrompt, null, isExplain);
        if (g) return Response.json({ success: true, ...g }, { status: 200, headers: CORS_HEADERS });
      }
      for (const k of openrouterKeys) {
        const a = await callOpenAI("https://openrouter.ai/api/v1/chat/completions", "openrouter/free", msgs, 900, k);
        if (a) return Response.json({ success: true, answer: a, provider: "openrouter" }, { status: 200, headers: CORS_HEADERS });
      }
      for (const m of ["DeepSeek-V4.1-Flash-1017", "Qwen3.8-27B", "gpt-oss-120b"]) {
        const a = await callOpenAI("https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions", m, msgs, 1600);
        if (a) return Response.json({ success: true, answer: a, provider: `ovh:${m}` }, { status: 200, headers: CORS_HEADERS });
      }
      const k = await callOpenAI("https://ai-gateway.kilo.ai/api/v1/chat/completions", "nvidia/nemotron-3.5-lightning:free", msgs, 2200, "", { reasoning: { effort: "low" } });
      if (k) return Response.json({ success: true, answer: k, provider: "kilo" }, { status: 200, headers: CORS_HEADERS });
    }

    return Response.json({ success: false, error: "Backend providers busy" }, { status: 503, headers: CORS_HEADERS });
  }
};
