# GP AI Backend (Free Vercel / Cloudflare Worker Proxy)

Free serverless AI proxy for the **GP Chrome Extension** so Chrome Web Store users never need to enter personal API keys in the browser extension.

## Option 1: Deploy on Vercel (Recommended - 1 Minute)
1. Go to **[vercel.com/new](https://vercel.com/new)** and import `gauravpatoliya19-cell/chrome_extensions`.
2. Set **Root Directory** to `gp-ai-backend` and Framework Preset to **Other**.
3. Click **Deploy**.
4. *(For 0.4s zero-limit speed)* In Vercel **Project Settings -> Environment Variables**, add:
   - `GROQ_API_KEY` (Free 14,400 req/day from `https://console.groq.com/keys`)
   - `GEMINI_API_KEY` (Free from `https://aistudio.google.com/app/apikey`)
   - *(Optional)* `GP_ACCESS_SECRET`
5. Redeploy once, then copy your `https://your-project.vercel.app` URL into **GP Extension -> Settings -> Own Vercel / Cloudflare AI Backend URL**.

## Option 2: Deploy on Cloudflare Workers (Free Plan)
1. Open **Cloudflare Dashboard -> Workers & Pages -> Create -> Create Worker**.
2. Paste the contents of `cloudflare-worker.js` and click **Deploy**.
3. Add `GROQ_API_KEY` / `GEMINI_API_KEY` under **Settings -> Variables and Secrets**.
4. Paste your `https://your-worker.workers.dev` URL into **GP Extension -> Settings**.
