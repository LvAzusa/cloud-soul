# CloudSoul PWA (Cloudflare Workers + R2)

Mobile & tablet Progressive Web App for **CloudSoul** (`per-persona-v2` vault), running as a single Cloudflare Worker with Static Assets + R2 Binding.

Phase 1B aligns the PWA with the desktop Sidecar Console while keeping the phone's permissions deliberately narrow: **all destructive / high-risk mutations must be confirmed on the desktop** through the R2 secondary-approval queue.

## Features

- **Encrypted runtime config (R2 hot update)**: decrypts `<VAULT_PREFIX>/pwa/runtime-config.enc.json` with WebCrypto AES-256-GCM using the shared desktop KDF. Caches decrypted config for 30s in the isolate; `POST /api/config/refresh` forces a reload. Falls back to `.dev.vars` when `PWA_CONFIG_KEY` is unset, the object is missing, or decryption fails (`/api/health` reports `configSource: "r2" | "env"` and a secret-free `configError`).
- **Password auth + instant remote logout**: supports the desktop salted hash `SHA-256("cloud-soul-pwa-pw-v1:" + salt + ":" + password.trim())`, HMAC-signed `HttpOnly` session cookies (30 days) that embed `v: authVersion`. When the desktop bumps `authVersion` (password change / 「一键全员下线」) old cookies are rejected after a forced config re-read.
- **Resilient multi-endpoint LLM router**: primary → fallbacks, per-endpoint retry with exponential backoff on configurable status codes (default `[429, 502, 503, 504]`) and timeouts/network errors before any text delta, per-endpoint cooldown, optional client endpoint switch when `allowClientModelSwitch` is true. SSE status events (`retrying` / `fallback` / `connected`) drive a live status strip.
- **Partial-output protection**: once a delta is visible, errors never erase text — the PWA emits `partial_error` and the chat offers 「继续生成」 / 「换备用重试」.
- **Rich chat**: multi-session manager per persona, model endpoint selector, safe Markdown (XSS-escaped, fenced code with copy), per-message copy / regenerate / edit & resend, multimodal vision attachments (canvas-resized ≤1280px JPEG/WebP; choose/camera or pick from Gallery), optional "同时存入资源库", AI 提炼手记 (`POST /api/chat/summarize-memory`), automatic `<cloud_soul_memory>` proposals stripped cleanly from the stream, and cross-device handoff.
- **Journal (手记)**: card / day-grouped timeline toggle, layer chips, 自主回忆 filter, show-archived toggle, realtime search, newest/oldest sort, create & edit modal with linked-asset picker, clickable linked thumbnails, and 「申请归档」 (approval only).
- **Gallery (资源库)**: grid / list toggle, search, tag chips, upload modal (browser generates a ~25KB WebP thumb; worker SHA-256 dedupes), lightbox with 下载原图 / 编辑摘要标签 / 申请设为头像 / 申请归档.
- **Status tab**: persona details & switcher, endpoint list, pending approval queue with 撤回申请, runtime config source/error, refresh config, refresh vault, lock/logout.
- **iPhone & iPad ready**: standalone meta, safe-area insets, responsive sidebar/bottom-tab layout.

## Permission boundaries (Phase 1B)

The PWA Worker intentionally has **no direct archive/delete endpoints** for memories, assets or personas.

| Mobile action | API | How it takes effect |
| --- | --- | --- |
| Create / edit memory | `POST /api/memories` | Appends `memory.upsert`; `archived` is never settable (`archived: true` → 400). |
| Upload asset | `POST /api/assets` (multipart; feature-gated) | Writes immutable blob / thumb + `asset.register`. Deduped by SHA-256. |
| Edit asset metadata | `PATCH /api/assets/:id` | Appends `asset.update`; rejects `archived`. |
| Handoff to desktop | `POST /api/handoff` (feature-gated) | Writes `personas/<id>/handoff.json`. |
| Archive memory / asset, set avatar, update/delete persona | `POST /api/approvals` | Creates pending `pwa/approvals/req-<ulid>.json` for the desktop to approve or reject. |
| Withdraw own pending request | `DELETE /api/approvals/:id` | Marks `status: "cancelled"` (never deletes the audit object). |

Approval files match desktop `PwaApprovalRequest` (`id`, `personaId`, `action`, `targetId`, `targetTitle`, `targetMeta?`, `reason?`, `payload?`, `status`, `requestedByDevice`, `requestedAt`, resolved fields). Allowed actions: `memory.archive`, `asset.archive`, `asset.set_avatar`, `persona.update`, `persona.delete`. Duplicate pending requests for the same `(personaId, action, targetId)` are deduplicated.

### Secrets never leave the Worker

`/api/health` and `/api/vault` expose only redacted endpoint summaries `{ id, name, model, isPrimary, enabled }` plus feature flags. They never return `apiKey`, `baseUrl`, `passwordHash`, `passwordSalt` or `PWA_CONFIG_KEY`.

## API overview

| Method & path | Purpose |
| --- | --- |
| `GET /api/health` | Public status: config source, secret-free config error, redacted endpoints, auth state. |
| `POST /api/auth/login` / `POST /api/auth/logout` | Password session sign-in / cookie clear. |
| `POST /api/config/refresh` | Force re-read + decrypt runtime config (bypass 30s cache). |
| `GET /api/personas` | Persona summaries. |
| `GET /api/vault?personaId=&includeArchived=0\|1` | persona, memories, assets, handoff, approvals, endpoints, features, counts. |
| `POST /api/chat` | SSE chat: `status`, `reasoning`, `delta`, `memory_proposal`, `partial_error`, `done`, `error`. |
| `POST /api/chat/summarize-memory` | Non-streaming JSON memory proposal via the same router. |
| `POST /api/memories` | Create (no `id`) or edit (`id` present). |
| `POST /api/assets` | Multipart upload: `file`, optional `thumb`, `personaId`, `summary`, `tags`, `filename` (max 15MB). |
| `PATCH /api/assets/:id` | Edit `summary`, `tags`, `linkedMemoryIds`. |
| `GET /api/assets/:personaId/:sha256/thumb\|blob` | Asset media (thumbnail falls back to original blob). |
| `GET/POST /api/handoff?personaId=` | Read / write `SessionHandoff` JSON. |
| `GET/POST /api/approvals`, `DELETE /api/approvals/:id` | List (newest first) / create pending request / cancel own pending request. |

Chat request body: `{ personaId?, messages: [{ role, content, images?: [{ dataUrl }] }], endpointId?, localTime?, autoMemoryEnabled? }`. Vision accepts up to 4 images per message (png/jpeg/webp/gif base64 data URLs, bounded size); they are mapped to OpenAI-compatible `content: [{type:"text",text},{type:"image_url",image_url:{url}}]`.

SSE events emitted by the router:

```json
{"type":"status","stage":"retrying","endpointId":"primary","endpointName":"主模型","model":"...","attempt":1,"maxAttempts":3,"waitMs":2500,"reason":"HTTP 503 ..."}
{"type":"status","stage":"fallback","fromEndpoint":"primary","toEndpoint":"backup","model":"...","reason":"..."}
{"type":"status","stage":"connected","endpointId":"backup","endpointName":"备用","model":"..."}
{"type":"delta","content":"..."}
{"type":"memory_proposal","proposal":{"title":"YYYY-MM-DD HH:mm ...","mood":"...","tags":["..."],"importance":4,"content":"..."}}
{"type":"partial_error","error":"...","endpointId":"...","endpointName":"...","model":"..."}
{"type":"done","model":"...","endpointId":"...","endpointName":"..."}
```

## Local Development

1. Copy `.dev.vars.example` to `.dev.vars` and fill in your values (`.dev.vars` is gitignored):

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

3. Typecheck / verify / test:

   ```powershell
   npm run typecheck
   node --check public/app.js
   npm test
   ```

## Runtime configuration (desktop → R2)

In the desktop Sidecar Console, configure the PWA runtime config (password, primary + fallback LLM endpoints, retry policy, feature flags) with a `pwaConfigKey`. The desktop writes the AES-256-GCM envelope to `<VAULT_PREFIX>/pwa/runtime-config.enc.json`.

Set the same master key in the Worker:

```powershell
npx wrangler secret put PWA_CONFIG_KEY
```

Envelope / KDF contract (must match desktop `src/sync/pwa-config.ts`):

- `key = SHA-256(utf8("cloud-soul-pwa-config-v1:" + PWA_CONFIG_KEY.trim() + ":" + envelope.salt))`
- envelope `{ v:1, alg:"AES-256-GCM", kdf:"SHA-256", salt (16B base64url), iv (12B base64url), ct (base64url ciphertext || 16B tag), updatedAt, updatedByDevice }`
- password hash `SHA-256(utf8("cloud-soul-pwa-pw-v1:" + passwordSalt + ":" + password.trim()))` hex

### Backward-compatible `.dev.vars` fallback

When `PWA_CONFIG_KEY` is unset, the R2 object is missing, or decryption fails, the Worker falls back to:

- `APP_PASSWORD` — legacy login password (`authVersion = 1`)
- `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` — single endpoint
- default retry policy: `{ requestTimeoutMs: 25000, retryCount: 2, retryDelayMs: 2500, backoffMultiplier: 1.5, retryStatusCodes: [429,502,503,504], cooldownMs: 45000 }`

> Revocation propagation: decrypted config (including `authVersion`) is cached for 30s. An old cookie is checked against the effective config; a version mismatch forces one R2 re-read. To apply a desktop 「一键全员下线」 immediately, call `POST /api/config/refresh` (or wait at most the 30s cache TTL).

## Production Deployment (Cloudflare Workers)

### Option 1: One-click web deploy (Recommended, no CLI)

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/LvAzusa/cloud-soul/tree/main/pwa)

1. Click **Deploy to Cloudflare Workers**, then sign in and authorize GitHub / Cloudflare.
2. Follow the wizard to create or bind an R2 bucket as `VAULT_BUCKET` (check `bucket_name` and `VAULT_PREFIX` in `wrangler.jsonc` if you use an existing bucket).
3. Open the deployed Worker in the Cloudflare dashboard → **Settings → Variables and Secrets**, and add the secret `PWA_CONFIG_KEY` with the same value as the local key generated by the desktop console.
4. Open the Worker URL in the desktop console's **PWA** tab, run **线上体检**, save and push the encrypted runtime config, then scan the QR code on your phone.

To update later, re-run the deploy flow from the same repository or connect the repository to Cloudflare Workers Builds for automatic deploys.

### Option 2: Deploy with Wrangler CLI

1. Confirm `bucket_name` and `VAULT_PREFIX` in `wrangler.jsonc`.
2. Set production secrets (never stored in code or git):

   ```powershell
   npx wrangler secret put PWA_CONFIG_KEY
   # legacy fallback only:
   npx wrangler secret put APP_PASSWORD
   npx wrangler secret put LLM_BASE_URL
   npx wrangler secret put LLM_API_KEY
   npx wrangler secret put LLM_MODEL
   ```

3. Deploy: `npm run deploy`.
4. On iPhone / iPad Safari, open your `https://cloud-soul-pwa.<subdomain>.workers.dev` URL → **Share** → **Add to Home Screen**.

## Notes / limits

- Worker-side retry safety clamp: `retryCount ≤ 10`, per-wait ≤ 10s, cooldown ≤ 10min, timeout ≤ 120s.
- Image uploads are capped at 15MB; thumbs at 2MB; chat attachments are canvas-resized to ≤1280px on the client before sending.
- `POST /api/memories` with `id` preserves `createdAt`; editing archived memories is rejected.
- `npm test` uses Node ≥ 22.18 / 24 native TypeScript type stripping (no build step) and native WebCrypto to verify the Node-encrypted envelope decrypts through `pwa/src/config.ts`, salted password verification, `authVersion` session invalidation, and the 503→fallback SSE router.
