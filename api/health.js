const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-GP-Secret"
};

function parseKeys(val) {
  return String(val || "")
    .split(/[\s,;]+/)
    .map((k) => k.trim())
    .filter((k) => k.length > 12);
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET() {
  const groq = parseKeys(process.env.GROQ_API_KEYS || process.env.GROQ_API_KEY);
  const gemini = parseKeys(process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY);
  const openrouter = parseKeys(process.env.OPENROUTER_API_KEY);
  const kilo = parseKeys(process.env.KILO_API_KEY);

  return Response.json(
    {
      ok: true,
      service: "gp-ai-backend",
      configuredKeys: {
        groq: groq.length,
        groqPrefixOk: groq.some((k) => k.startsWith("gsk_")),
        gemini: gemini.length,
        geminiPrefixOk: gemini.some((k) => k.startsWith("AIza")),
        openrouter: openrouter.length,
        kilo: kilo.length
      },
      autoApiFallback: true,
      timestamp: new Date().toISOString()
    },
    { status: 200, headers: CORS_HEADERS }
  );
}
