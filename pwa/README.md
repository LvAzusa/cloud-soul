# CloudSoul PWA (Cloudflare Workers + R2)

Mobile & tablet Progressive Web App for **CloudSoul** (`per-persona-v2` vault), running as a single Cloudflare Worker with Static Assets + R2 Binding.

## Features

- **Zero S3 secrets in browser**: Worker reads your existing Cloudflare R2 bucket via native R2 Binding.
- **Password Lock**: `APP_PASSWORD` + HMAC-SHA256 signed `HttpOnly` session cookie (30 days).
- **Instant Asset Gallery**: Lazy-loads ~25KB `thumbs/*.webp` and fetches original blobs on tap.
- **Conflict-Free Two-Way Memories**: Reads all device JSONL shards and appends mobile writes exclusively to `events/mobile-pwa/<YYYY-MM>.jsonl`.
- **Universal OpenAI-Compatible Streaming Chat**: Works with Google Gemini (`/v1beta/openai`), DeepSeek, OpenRouter, SiliconFlow, or any OpenAI-compatible gateway.
- **iPhone & iPad Ready**: `apple-touch-icon` PNG, safe-area insets, responsive sidebar/bottom-tab layout, and standalone full-screen mode.

## Local Development

1. Copy `.dev.vars.example` to `.dev.vars` and fill in your password & model credentials (`.dev.vars` is gitignored):

   ```powershell
   Copy-Item .dev.vars.example .dev.vars
   ```

2. Install dependencies and connect to your remote R2 bucket:

   ```powershell
   npm install
   npx wrangler login
   npm run dev:remote
   ```

   Open `http://127.0.0.1:8787`.

## Production Deployment (Cloudflare Workers)

1. Confirm `bucket_name` and `VAULT_PREFIX` in `wrangler.jsonc`.
2. Set production secrets (never stored in code or git):

   ```powershell
   npx wrangler secret put APP_PASSWORD
   npx wrangler secret put LLM_BASE_URL
   npx wrangler secret put LLM_API_KEY
   npx wrangler secret put LLM_MODEL
   ```

3. Deploy:

   ```powershell
   npm run deploy
   ```

4. On iPhone / iPad Safari, open your `https://cloud-soul-pwa.<subdomain>.workers.dev` URL → tap **Share** → **Add to Home Screen**.
