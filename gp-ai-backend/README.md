# GP AI Backend (Free Vercel / Cloudflare Worker Proxy)

Free serverless AI proxy for the **GP Chrome Extension** so Chrome Web Store users never need to enter personal API keys in the browser extension.

## Option 1: 1-Click Deploy on Vercel (Recommended - 30 Seconds)
1. Click this pre-filled link: **[Deploy `gp-ai-backend` on Vercel](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fgauravpatoliya19-cell%2Fchrome_extensions&root-directory=gp-ai-backend&project-name=gp-ai-backend&env=GROQ_API_KEY,GEMINI_API_KEY)** (or open [vercel.com/new](https://vercel.com/new) -> import `chrome_extensions` -> set **Root Directory** = `gp-ai-backend`).
2. Add your free **`GROQ_API_KEY`** (14,400 req/day from `https://console.groq.com/keys`) and/or **`GEMINI_API_KEY`** (from `https://aistudio.google.com/app/apikey`) when prompted -> click **Deploy**.
3. Copy your deployed `https://...vercel.app` URL into **GP Settings -> Own Vercel / Cloudflare Worker Backend URL**, click **🩺 Test Backend** and **Save Settings**.

## Option 2: Deploy on Cloudflare Workers (Free Plan)
1. Open **Cloudflare Dashboard -> Workers & Pages -> Create -> Create Worker**.
2. Paste the contents of `cloudflare-worker.js` and click **Deploy**.
3. Add `GROQ_API_KEY` / `GEMINI_API_KEY` under **Settings -> Variables and Secrets**.
4. Paste your `https://your-worker.workers.dev` URL into **GP Extension -> Settings**.
