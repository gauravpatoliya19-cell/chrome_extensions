export const maxDuration = 60;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-GP-Secret",
  "Cache-Control": "no-store"
};

let rrIdx = 0;
let ovhIdx = 0;
let cachedGroqModel = null;

async function pickGroqChatModel(apiKey, preferVision = false) {
  if (!preferVision && cachedGroqModel) return [cachedGroqModel];
  try {
    const res = await fetchWithTimeout(
      "https://api.groq.com/openai/v1/models",
      { headers: { Authorization: `Bearer ${apiKey}` } },
      8000
    );
    if (res.ok) {
      const data = await res.json();
      const ids = (data?.data || [])
        .map((m) => m.id)
        .filter((id) => id && !/whisper|guard|tts|audio|playai|orpheus|safeguard/i.test(id));
      if (preferVision) {
        const vis = ids.filter((id) => /scout|maverick|vision|llama-4|vl|qwen/i.test(id));
        if (vis.length > 0) return vis.slice(0, 3);
      } else if (ids.length > 0) {
        const preferred = ids.find((id) => /gpt-oss-120b|llama-4|qwen|gpt-oss-20b/i.test(id)) || ids[0];
        cachedGroqModel = preferred;
        return [preferred, ...ids.filter((id) => id !== preferred).slice(0, 2)];
      }
    }
  } catch (e) {}
  return preferVision
    ? ["meta-llama/llama-4-scout-17b-16e-instruct"]
    : ["openai/gpt-oss-120b", "meta-llama/llama-4-scout-17b-16e-instruct", "openai/gpt-oss-20b"];
}

function parseKeys(val) {
  return String(val || "")
    .split(/[\s,;]+/)
    .map((k) => k.trim())
    .filter((k) => k.length > 12);
}

async function fetchWithTimeout(url, options, timeoutMs = 15000) {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(tid);
    return res;
  } catch (err) {
    clearTimeout(tid);
    throw err;
  }
}

async function callOpenAICompat(url, model, messages, maxTokens = 900, apiKey = "", extraBody = {}, timeoutMs = 15000, statusOut = null) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          temperature: 0.1,
          ...extraBody,
          messages
        })
      },
      timeoutMs
    );
    if (!res.ok) {
      if (statusOut) statusOut.push(`${model.slice(0, 12)}:${res.status}`);
      return null;
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    return content && content.length > 1 ? content : null;
  } catch (err) {
    if (statusOut) statusOut.push(`${model.slice(0, 12)}:err`);
    console.error(`[gp-ai-backend] ${model} failed:`, err?.message || err);
    return null;
  }
}

function pickOrderedKeys(keys) {
  if (!Array.isArray(keys) || keys.length <= 1) return keys || [];
  const start = rrIdx++ % keys.length;
  return keys.map((_, idx) => keys[(start + idx) % keys.length]);
}

async function callOpenAI(keys, messages, isExplain, keyErrors = null) {
  const models = ["gpt-4o-mini", "gpt-4.1-mini"];
  const maxTokens = isExplain ? 1400 : 900;
  for (const key of pickOrderedKeys(keys)) {
    for (const model of models) {
      const ans = await callOpenAICompat(
        "https://api.openai.com/v1/chat/completions",
        model,
        messages,
        maxTokens,
        key,
        {},
        15000,
        keyErrors
      );
      if (ans) return { answer: ans, provider: `openai:${model}` };
    }
  }
  return null;
}

async function callClaude(keys, systemText, promptText, imageBase64, isExplain, keyErrors = null) {
  const models = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-3-5-haiku-latest"];
  const contentParts = [];
  if (imageBase64 && imageBase64.length > 50) {
    const mimeMatch = imageBase64.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
    const mediaType = mimeMatch ? mimeMatch[1] : "image/jpeg";
    const rawB64 = imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64;
    contentParts.push({
      type: "image",
      source: { type: "base64", media_type: mediaType, data: rawB64 }
    });
  }
  contentParts.push({ type: "text", text: promptText });

  for (const key of pickOrderedKeys(keys)) {
    for (const model of models) {
      try {
        const res = await fetchWithTimeout(
          "https://api.anthropic.com/v1/messages",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": key,
              "anthropic-version": "2023-06-01"
            },
            body: JSON.stringify({
              model,
              max_tokens: isExplain ? 1400 : 900,
              temperature: 0.1,
              ...(systemText ? { system: systemText } : {}),
              messages: [{ role: "user", content: contentParts }]
            })
          },
          18000
        );
        if (!res.ok) {
          if (keyErrors) keyErrors.push(`${model.slice(0, 12)}:${res.status}`);
          continue;
        }
        const data = await res.json();
        const text = (data?.content || [])
          .filter((b) => b?.type === "text" && b.text)
          .map((b) => b.text)
          .join("\n")
          .trim();
        if (text && text.length > 1) return { answer: text, provider: `claude:${model}` };
      } catch (err) {
        if (keyErrors) keyErrors.push(`${model.slice(0, 12)}:err`);
        console.error(`[gp-ai-backend] Claude ${model} error:`, err?.message || err);
      }
    }
  }
  return null;
}

async function callGemini(apiKey, promptText, imageBase64, isExplain) {
  const parts = [{ text: promptText }];
  if (imageBase64 && imageBase64.length > 50) {
    const rawB64 = imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64;
    parts.push({ inline_data: { mime_type: "image/jpeg", data: rawB64 } });
  }
  for (const model of ["gemini-2.5-flash", "gemini-2.0-flash"]) {
    try {
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { maxOutputTokens: isExplain ? 1400 : 900, temperature: 0.1 }
          })
        },
        18000
      );
      if (!res.ok) continue;
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (text && text.length > 1) return { answer: text, provider: `gemini:${model}` };
    } catch (err) {
      console.error(`[gp-ai-backend] Gemini ${model} error:`, err?.message || err);
    }
  }
  return null;
}

async function callPollinations(systemContent, promptText) {
  try {
    const res = await fetchWithTimeout(
      "https://text.pollinations.ai/",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [
            { role: "system", content: systemContent },
            { role: "user", content: promptText }
          ],
          seed: 42
        })
      },
      18000
    );
    if (!res.ok) return null;
    const text = (await res.text()).trim();
    if (text && !text.includes("Payment Required") && !text.includes("Free limit reached")) {
      return text;
    }
  } catch (err) {
    console.error("[gp-ai-backend] Pollinations error:", err?.message || err);
  }
  return null;
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request) {
  const requiredSecret = (process.env.GP_ACCESS_SECRET || "").trim();
  if (requiredSecret) {
    const supplied = request.headers.get("x-gp-secret") || "";
    if (supplied !== requiredSecret) {
      return Response.json({ success: false, error: "Unauthorized" }, { status: 401, headers: CORS_HEADERS });
    }
  }

  let body;
  try {
    body = await request.json();
  } catch (err) {
    return Response.json({ success: false, error: "Invalid JSON body" }, { status: 400, headers: CORS_HEADERS });
  }

  const cleanQ = String(body?.question || "").trim();
  const imageBase64 = typeof body?.imageBase64 === "string" ? body.imageBase64.trim() : "";
  const isExplain = Boolean(body?.isExplain) || /explain step-by-step/i.test(cleanQ);
  const isMCQ = Boolean(body?.isMCQ);
  const isGenericExplain = /^explain the solution in step-by-step detail/i.test(cleanQ);
  const hasImage = imageBase64.length > 50;
  const referencesVisual = /\b(figure|diagram|graph|chart|table|circuit|map|image|picture|shown|above|below|given|shaded|triangle|circle|angle|pattern|matrix|mirror|water image|paper folding|dice|cube)\b/i.test(cleanQ);
  const needVisionFirst = hasImage && (isGenericExplain || cleanQ.length < 10 || referencesVisual);

  if (!cleanQ && !hasImage) {
    return Response.json({ success: false, error: "Missing question or imageBase64" }, { status: 400, headers: CORS_HEADERS });
  }

  const systemContent = isMCQ
    ? 'You are GP, an exact multilingual exam solver (Gujarati, Hindi, English, and all world languages). Write "Fact: <1 concise sentence>" FIRST, then "Answer: **(Letter) Exact Option Text**" verbatim.'
    : "You are GP, a fast multilingual academic AI assistant. Output the **Direct Answer** in bold first, then a concise explanation. NEVER invent (A)/(B)/(C)/(D) option letters if no MCQ options are given.";

  const textPrompt = isMCQ
    ? `Analyze carefully in the question's original language and verify ALL options word-for-word before choosing.\nWrite "Fact:" with ONE brief sentence verifying the answer, then "Answer: **(Letter) Exact Option Text**" verbatim.\n\n${cleanQ}`
    : `${cleanQ}\n\nState the **Direct Answer** in bold first, followed by a concise ${isExplain ? "step-by-step " : ""}explanation. Do NOT output (A)/(B)/(C)/(D) option letters if none exist in the input.`;

  const openaiKeys = parseKeys(process.env.OPENAI_API_KEYS || process.env.OPENAI_API_KEY);
  const claudeKeys = parseKeys(
    process.env.ANTHROPIC_API_KEYS ||
      process.env.ANTHROPIC_API_KEY ||
      process.env.CLAUDE_API_KEYS ||
      process.env.CLAUDE_API_KEY
  );
  const geminiKeys = parseKeys(process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY);
  const groqKeys = parseKeys(process.env.GROQ_API_KEYS || process.env.GROQ_API_KEY);
  const openrouterKeys = parseKeys(process.env.OPENROUTER_API_KEYS || process.env.OPENROUTER_API_KEY);
  const kiloKeys = parseKeys(process.env.KILO_API_KEYS || process.env.KILO_API_KEY);
  const keyErrors = [];

  // Server-Managed Keys Priority: 1. OpenAI -> 2. Claude -> 3. Gemini -> 4. Groq -> 5. Other (OpenRouter / Kilo)
  const orderedGeminiKeys = pickOrderedKeys(geminiKeys);

  if (needVisionFirst) {
    const visionInstruction = `Read everything in this image accurately in its original language.
- ONLY if actual multiple-choice options (A, B, C, D or 1, 2, 3, 4) visibly exist in the image, write "Fact:" (1 concise sentence) then "Answer: **(Letter) Exact Option Text**".
- If there are NO A/B/C/D MCQ options in the image (e.g. a chat message, job/internship post, notice, article, or open question), do NOT invent or mention any (A)/(B)/(C)/(D) option letters — simply give the **Direct Answer** or clear summary in bold first.`;
    const dataUrl = imageBase64.startsWith("data:") ? imageBase64 : `data:image/jpeg;base64,${imageBase64}`;
    const visMessages = [
      {
        role: "user",
        content: [
          { type: "text", text: visionInstruction },
          { type: "image_url", image_url: { url: dataUrl } }
        ]
      }
    ];

    // 1. OpenAI Vision
    if (openaiKeys.length > 0) {
      const oRes = await callOpenAI(openaiKeys, visMessages, isExplain, keyErrors);
      if (oRes) return Response.json({ success: true, ...oRes }, { status: 200, headers: CORS_HEADERS });
    }
    // 2. Claude Vision
    if (claudeKeys.length > 0) {
      const cRes = await callClaude(claudeKeys, "", visionInstruction, imageBase64, isExplain, keyErrors);
      if (cRes) return Response.json({ success: true, ...cRes }, { status: 200, headers: CORS_HEADERS });
    }
    // 3. Gemini Vision
    for (const key of orderedGeminiKeys) {
      const gRes = await callGemini(key, visionInstruction, imageBase64, isExplain);
      if (gRes) return Response.json({ success: true, ...gRes }, { status: 200, headers: CORS_HEADERS });
    }
    // 4. Groq Vision
    for (const key of pickOrderedKeys(groqKeys)) {
      const visModels = await pickGroqChatModel(key, true);
      for (const gm of visModels) {
        const ans = await callOpenAICompat(
          "https://api.groq.com/openai/v1/chat/completions",
          gm,
          visMessages,
          1400,
          key,
          {},
          15000,
          keyErrors
        );
        if (ans) return Response.json({ success: true, answer: ans, provider: `groq-vis:${gm}` }, { status: 200, headers: CORS_HEADERS });
      }
    }
    // 5. Other Keys (OpenRouter / Kilo Vision)
    for (const key of pickOrderedKeys(openrouterKeys)) {
      const ans = await callOpenAICompat("https://openrouter.ai/api/v1/chat/completions", "openrouter/free", visMessages, 900, key);
      if (ans) return Response.json({ success: true, answer: ans, provider: "openrouter-vis:free" }, { status: 200, headers: CORS_HEADERS });
    }
    for (const key of pickOrderedKeys(kiloKeys)) {
      const ans = await callOpenAICompat("https://ai-gateway.kilo.ai/api/v1/chat/completions", "nvidia/nemotron-3.5-super-vl:free", visMessages, 900, key, { reasoning: { enabled: false } });
      if (ans) return Response.json({ success: true, answer: ans, provider: "kilo-vis:key" }, { status: 200, headers: CORS_HEADERS });
    }
  } else {
    const textMessages = [
      { role: "system", content: systemContent },
      { role: "user", content: textPrompt }
    ];
    // 1. OpenAI Text
    if (openaiKeys.length > 0) {
      const oRes = await callOpenAI(openaiKeys, textMessages, isExplain, keyErrors);
      if (oRes) return Response.json({ success: true, ...oRes }, { status: 200, headers: CORS_HEADERS });
    }
    // 2. Claude Text
    if (claudeKeys.length > 0) {
      const cRes = await callClaude(claudeKeys, systemContent, textPrompt, null, isExplain, keyErrors);
      if (cRes) return Response.json({ success: true, ...cRes }, { status: 200, headers: CORS_HEADERS });
    }
    // 3. Gemini Text
    const geminiTextPrompt = `${systemContent}\n\n${textPrompt}`;
    for (const key of orderedGeminiKeys) {
      const gRes = await callGemini(key, geminiTextPrompt, null, isExplain);
      if (gRes) return Response.json({ success: true, ...gRes }, { status: 200, headers: CORS_HEADERS });
    }
    // 4. Groq Text
    for (const key of pickOrderedKeys(groqKeys)) {
      const textModels = ["openai/gpt-oss-120b", "meta-llama/llama-4-scout-17b-16e-instruct", "openai/gpt-oss-20b"];
      for (const gm of textModels) {
        const ans = await callOpenAICompat(
          "https://api.groq.com/openai/v1/chat/completions",
          gm,
          textMessages,
          isExplain ? 1800 : 1400,
          key,
          {},
          15000,
          keyErrors
        );
        if (ans) return Response.json({ success: true, answer: ans, provider: `groq:${gm}` }, { status: 200, headers: CORS_HEADERS });
      }
      const discovered = await pickGroqChatModel(key, false);
      for (const gm of discovered) {
        if (textModels.includes(gm)) continue;
        const ans = await callOpenAICompat(
          "https://api.groq.com/openai/v1/chat/completions",
          gm,
          textMessages,
          1400,
          key,
          {},
          15000,
          keyErrors
        );
        if (ans) return Response.json({ success: true, answer: ans, provider: `groq:${gm}` }, { status: 200, headers: CORS_HEADERS });
      }
    }
    // 5. Other Keys (OpenRouter / Kilo)
    for (const key of pickOrderedKeys(openrouterKeys)) {
      const ans = await callOpenAICompat("https://openrouter.ai/api/v1/chat/completions", "openrouter/free", textMessages, 900, key);
      if (ans) return Response.json({ success: true, answer: ans, provider: "openrouter:free" }, { status: 200, headers: CORS_HEADERS });
    }
    for (const key of pickOrderedKeys(kiloKeys)) {
      const ans = await callOpenAICompat("https://ai-gateway.kilo.ai/api/v1/chat/completions", "nvidia/nemotron-3.5-lightning:free", textMessages, 1800, key, { reasoning: { effort: "low" } });
      if (ans) return Response.json({ success: true, answer: ans, provider: "kilo:key" }, { status: 200, headers: CORS_HEADERS });
    }
  }

  // 2. Cloud Auto-API Fallback (runs from Vercel datacenter IP, independent of user browser IP)
  if (needVisionFirst || (hasImage && isGenericExplain)) {
    const dataUrl = imageBase64.startsWith("data:") ? imageBase64 : `data:image/jpeg;base64,${imageBase64}`;
    const visPrompt = `You are GP, an accurate multilingual AI reader and exam solver (English, Gujarati, Hindi, etc.).
Look closely at the image and read every word accurately in its original language.
- ONLY if actual MCQ options (A, B, C, D or 1, 2, 3, 4) visibly exist in the image: write "Fact:" (1 concise sentence), then "Answer: **(Letter) Exact Option Text**".
- If NO MCQ options exist (e.g., chat message, notice, job/internship details, poster, paragraph, or open question): do NOT invent or guess (A)/(B)/(C)/(D) options — write **Direct Answer** (or key answer/summary) in bold first, followed by brief details.`;
    const visMessages = [
      { role: "user", content: [{ type: "text", text: visPrompt }, { type: "image_url", image_url: { url: dataUrl } }] }
    ];
    const ovhVisModels = [
      ["Qwen2.5-VL-72B-Instruct", 900],
      ["Qwen3.8-27B", 1600],
      ["nemotron3-omni-30b", 1400],
      ["Qwen3.6-27B", 1600],
      ["gemma-4-26b-a4b", 1400],
      ["Mistral-Small-3.2-24B-Instruct-2506", 900]
    ];
    const start = ovhIdx++ % ovhVisModels.length;
    for (let i = 0; i < 3; i++) {
      const [m, tok] = ovhVisModels[(start + i) % ovhVisModels.length];
      const ans = await callOpenAICompat("https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions", m, visMessages, tok, "", {}, 14000);
      if (ans) return Response.json({ success: true, answer: ans, provider: `ovh-vis:${m}` }, { status: 200, headers: CORS_HEADERS });
    }
    const kiloVis = await callOpenAICompat(
      "https://ai-gateway.kilo.ai/api/v1/chat/completions",
      "nvidia/nemotron-3.5-super-vl:free",
      visMessages,
      700,
      "",
      { reasoning: { enabled: false } },
      12000
    );
    if (kiloVis) return Response.json({ success: true, answer: kiloVis, provider: "kilo-vis:super-vl" }, { status: 200, headers: CORS_HEADERS });
  } else {
    const textMessages = [
      { role: "system", content: systemContent },
      { role: "user", content: textPrompt }
    ];
    const ovhTextModels = [
      ["DeepSeek-V4.1-Flash-1017", 1600],
      ["Qwen3.8-27B", 1800],
      ["Qwen2.5-VL-72B-Instruct", 800],
      ["Mistral-Small-3.2-24B-Instruct-2506", 800],
      ["gpt-oss-120b", 1600],
      ["Meta-Llama-3_3-70B-Instruct", 800]
    ];
    const preferOvh = (rrIdx++ % 2 === 0);
    if (!preferOvh) {
      const kiloAns = await callOpenAICompat(
        "https://ai-gateway.kilo.ai/api/v1/chat/completions",
        "nvidia/nemotron-3.5-lightning:free",
        textMessages,
        2400,
        "",
        { reasoning: { effort: "low" } },
        15000
      );
      if (kiloAns) return Response.json({ success: true, answer: kiloAns, provider: "kilo:lightning" }, { status: 200, headers: CORS_HEADERS });
    }
    const start = ovhIdx++ % ovhTextModels.length;
    for (let i = 0; i < 3; i++) {
      const [m, tok] = ovhTextModels[(start + i) % ovhTextModels.length];
      const ans = await callOpenAICompat("https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions", m, textMessages, tok, "", {}, 12000);
      if (ans) return Response.json({ success: true, answer: ans, provider: `ovh:${m}`, keyErrors }, { status: 200, headers: CORS_HEADERS });
    }
    if (preferOvh) {
      const kiloAns = await callOpenAICompat(
        "https://ai-gateway.kilo.ai/api/v1/chat/completions",
        "nvidia/nemotron-3.5-lightning:free",
        textMessages,
        2400,
        "",
        { reasoning: { effort: "low" } },
        15000
      );
      if (kiloAns) return Response.json({ success: true, answer: kiloAns, provider: "kilo:lightning" }, { status: 200, headers: CORS_HEADERS });
    }
    const pollAns = await callPollinations(systemContent, textPrompt);
    if (pollAns) return Response.json({ success: true, answer: pollAns, provider: "pollinations" }, { status: 200, headers: CORS_HEADERS });
  }

  return Response.json({ success: false, error: "Backend providers busy" }, { status: 503, headers: CORS_HEADERS });
}
