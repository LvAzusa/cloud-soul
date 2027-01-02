# CloudSoul PWA (Cloudflare Workers + R2)

Mobile & tablet Progressive Web App for **CloudSoul v0.5.2** (`per-persona-v2` vault), running as a single Cloudflare Worker with Static Assets, R2 Binding, and a Cron trigger (`*/30 * * * *`).

The PWA shares the same R2 bucket as the desktop Sidecar Console while keeping mobile permissions deliberately narrow: **all destructive or high-risk mutations must be confirmed on the desktop** through the R2 multi-stage CAS approval queue.

## Features

- **Encrypted runtime config (R2 hot update)**: decrypts `<VAULT_PREFIX>/pwa/runtime-config.enc.json` with WebCrypto AES-256-GCM using the shared desktop KDF. Caches decrypted config for 30s per isolate; `POST /api/config/refresh` forces a reload, and `POST /api/config/policies` lets authorized mobile clients update non-secret policy fields while preserving secrets and rejecting stale versions. Falls back to `.dev.vars` when `PWA_CONFIG_KEY` is unset, the object is missing, or decryption fails (`/api/health` reports `configSource: "r2" | "env"` and a secret-free `configError`).
- **Password auth + instant remote logout**: supports the desktop salted hash `SHA-256("cloud-soul-pwa-pw-v1:" + salt + ":" + password.trim())` and HMAC-signed `HttpOnly` session cookies (`cs_session`, 30 days) embedding `v: authVersion`. Raw-password Bearer auth is intentionally rejected so bumping `authVersion` (password change / 「一键全员下线」) revokes old sessions cleanly.
- **Resilient multi-endpoint LLM router**: primary → fallbacks, per-endpoint retry with exponential backoff on configurable status codes (default `[429, 502, 503, 504]`) and timeouts/network errors before any text delta, per-endpoint cooldown, and optional client endpoint switching when `allowClientModelSwitch` is enabled. Once a delta is visible, `partial_error` preserves streamed output and offers 「继续生成」 / 「换备用重试」.
- **Cloud sessions, dual-track persona & natural burst chat (v0.5.1–v0.5.2)**: prioritizes optional `persona.chatSystemPrompt` over full desktop `systemPrompt` for clean mobile companion tone; supports 4-level Chinese stage-direction control (default `none`) with view-only historical stage-direction and system-emoji drift guards plus deterministic streaming emoji stripping under `ban`, sticker first-item de-biasing, natural multi-bubble bursts (`<split/>` → SSE `bubble_break` + `bubbles[]`, avoiding forced splits on single sentences while allowing emotional bursts up to 6 bubbles), `styleHint: "brief_no_stage"` quick retry, multi-session R2 storage (`pwa/sessions/<personaId>/`, 30 active cap, ETag CAS, rolling summary), historical image stripping, `<cloud_soul_memory>`, `<sticker:id>` / `S#`, and cross-device handoff.
- **Nebula Message Hub & multi-persona group chat (PWA-only)**: multi-persona group chats (`pwa/groups/`) with public member description injection (preventing cross-persona identity mix-ups), role-paced speaker director (`lead` / `riff` / `react`), compact avatar + short-name `@` bar with glass action cluster, two-tier immutable avatar instant cache (Service Worker `cloud-soul-media-v1` + in-memory decoded `blob:` URLs, cleared on logout/401), monotonic `seq` and `historyEpoch`, two-stage message loading, rolling group summaries, custom group avatars, 3×2 bubble action sheet + brief-retry strip, directed per-persona relationship graph (`social-links.json` v2 with per-edge CAS), and auto-summarized memories & social links.
- **Voice & expression studio (TTS / STT)**: pure cloud API `POST /api/tts` (Gemini TTS, Alibaba DashScope Qwen3-TTS, and OpenAI-compatible TTS with failover, local/LLM emotion director, and PCM→WAV wrapping) and `POST /api/stt` transcription. Supports global defaults plus **per-persona voice, auto-playback, and expression overrides (v0.5.0)**.
- **Proactive Web Push**: pure WebCrypto RFC 8291 (`aes128gcm`) + RFC 8292 (`VAPID ES256`) delivery with Worker Cron (`*/30 * * * *`) scheduling. Supports explicit multi-persona device subscriptions (`personaIds`), global quiet hours and daily quotas, **per-persona proactive enablement / daily cap / cooldown / quiet-hours overrides (v0.5.0)**, and privacy modes (`private`, `persona_only`, `preview`).
- **Gallery v2 & companion atmosphere**: A+B categorized library (`wardrobe`, `stickers`, and custom categories via `/api/gallery/config`), sticker mood studio, multimodal AI classification (`/api/assets/classify`), outfit linkage (`/api/outfit`), cached daily status (`/api/daily-status`), ~25 KB WebP thumbnails with SHA-256 dedupe, and clickable memory↔asset links.
- **Lightweight projections & Liquid Glass UI**: fast 1-GET boot via `pwa/index/personas.json`, `pwa/projections/<personaId>/overview.json`, and `pwa/approvals/index.json`, with `POST /api/projections/rebuild` on demand. Ships the same 6 theme presets as the desktop console (`ethereal`, `studio`, `editorial`, `neon`, `hydrogen`, `carbon`), unified linear SVG icons, and iPhone/iPad standalone safe-area polish.

## Permission boundaries

The PWA Worker intentionally has **no direct archive/delete endpoints** for memories, assets, or personas.

| Mobile action | API | How it takes effect |
| --- | --- | --- |
| Create / edit memory | `POST /api/memories` | Appends `memory.upsert`; `archived` is never settable (`archived: true` → 400). Automatic/core writes obey unified grant checks. |
| Upload asset | `POST /api/assets` (multipart; feature-gated) | Writes immutable blob / thumb + `asset.register`. Deduped by SHA-256; magic-byte sniffed. |
| Edit asset metadata / category | `PATCH /api/assets/:id` | Appends `asset.update`; rejects `archived`. |
| Update outfit / gallery config / social links | `PUT/DELETE /api/outfit`, `/api/gallery/config`, `/api/social-links` | Persists persona-scoped JSON state with validation and ETag CAS where applicable. |
| Handoff to desktop | `POST /api/handoff`, `POST /api/handoff/status` | Writes or completes/reactivates `personas/<id>/handoff.json`. |
| Archive memory / asset, set avatar, update/delete persona | `POST /api/approvals` | Creates pending `pwa/approvals/req-<ulid>.json` for desktop CAS resolution. |
| Withdraw own pending request | `DELETE /api/approvals/:id` | Marks `status: "cancelled"` (never deletes the audit object). |

Approval requests match desktop `PwaApprovalRequest` (`pending`, `applying`, `local_applied`, `sync_pending`, `approved`, `rejected`, `cancelled`, `needs_review`). Allowed actions: `memory.archive`, `asset.archive`, `asset.set_avatar`, `persona.update`, `persona.delete`. Duplicate pending requests for the same `(personaId, action, targetId)` are deduplicated.

### Secrets never leave the Worker

`/api/health` and `/api/vault` expose only redacted endpoint summaries, capability flags, and safe per-persona playback flags. They never return `apiKey`, `baseUrl`, `passwordHash`, `passwordSalt`, `vapidPrivateKeyJwk`, or `PWA_CONFIG_KEY`. Background tasks (`proactive`, `daily_status`, `rolling_summary`, `group_director`, `group_summary`, `social_evolution`, `dreaming`) enforce explicit endpoint allowlists, context consent flags, and a shared daily UTC call budget.

## API overview

| Method & path | Purpose |
| --- | --- |
| `GET /api/health` | Public status: config source, secret-free config error, redacted endpoints, auth state. |
| `POST /api/auth/login` / `POST /api/auth/logout` | Password session sign-in / cookie clear. |
| `POST /api/config/refresh` | Force re-read + decrypt runtime config (bypass 30s cache). |
| `POST /api/config/policies` | Update non-secret policy settings in encrypted R2 config (version-checked). |
| `GET /api/personas` | Persona summaries (reads directory projection when available). |
| `POST /api/projections/rebuild` | Rebuild derived `pwa/index/personas.json` & overview projections. |
| `GET /api/vault?personaId=&includeArchived=0\|1` | Persona, memories, assets, handoff, approvals, endpoints, playback flags, features, counts. |
| `GET /api/social-hub` | Lightweight multi-persona Message Hub overview (directory + groups + projections). |
| `GET/POST /api/social-links`, `POST /api/social-links/auto-summarize` | Read/mutate directed `social-links.json` v2 edges or AI-summarize relationship updates. |
| `GET/POST /api/groups`, `GET/PATCH/DELETE /api/groups/:id` | Multi-persona group CRUD & metadata management. |
| `POST /api/groups/:id/chat`, `POST /api/groups/:id/summarize-memory` | Group chat SSE relay and memory proposal extraction. |
| `GET /api/groups/avatars/:sha256`, `POST/DELETE /api/groups/:id/avatar` | Read or manage custom group avatars. |
| `GET /api/sessions`, `GET/PUT/DELETE /api/sessions/:id`, `POST /api/sessions/:id/summarize` | Cloud session CRUD & rolling summary generation. |
| `POST /api/chat` | SSE chat: `status`, `reasoning`, `delta`, `memory_proposal`, `partial_error`, `done`, `error`. |
| `POST /api/chat/summarize-memory`, `POST /api/chat/summarize-handoff` | Non-streaming journal or cross-device handoff proposals via the LLM router. |
| `POST /api/tts`, `POST /api/stt` | Cloud TTS synthesis (with emotion director & failover) and STT transcription. |
| `POST /api/memories` | Create (no `id`) or edit (`id` present) a memory item. |
| `GET/PUT /api/gallery/config`, `POST /api/assets/classify` | Gallery custom categories / sticker moods CRUD and AI asset classification. |
| `POST /api/assets`, `PATCH /api/assets/:id` | Multipart upload (max 15 MB, SHA-256 dedupe) and metadata/category edits. |
| `GET /api/assets/:personaId/:sha256/thumb\|blob` | Asset media (thumbnail falls back to original blob). |
| `GET/PUT/DELETE /api/outfit`, `GET /api/daily-status` | Persona outfit state and cached daily status schedule. |
| `GET/POST /api/handoff`, `POST /api/handoff/status` | Read/write `SessionHandoff` and update active/completed status. |
| `GET/POST /api/approvals`, `DELETE /api/approvals/:id` | List (newest first, index-accelerated), create pending request, or cancel own pending request. |
| `GET /api/push/status`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe`, `POST /api/push/test` | Web Push status, multi-persona subscription management, and quick/AI test delivery. |

Chat request body: `{ personaId?, messages: [{ role, content, images?: [{ dataUrl }] }], endpointId?, localTime?, autoMemoryEnabled?, handoffContext?, styleHint?: "brief_no_stage" }`. Vision accepts up to 4 images per message (png/jpeg/webp/gif base64 data URLs, bounded size); they are mapped to OpenAI-compatible `content: [{type:"text",text},{type:"image_url",image_url:{url}}]`.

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

In the desktop Sidecar Console, configure the PWA runtime config (password, primary + fallback LLM endpoints, retry policy, TTS/STT, expression, per-persona voice/expression/push overrides, Web Push VAPID keys, background model policies, and feature flags) with a `pwaConfigKey`. The desktop writes the AES-256-GCM envelope to `<VAULT_PREFIX>/pwa/runtime-config.enc.json`.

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
4. Open the Worker URL in the desktop console's **移动端 PWA** tab, run **线上体检**, save and push the encrypted runtime config, then scan the QR code on your phone.

To update later, re-run the deploy flow from the same repository or connect the repository to Cloudflare Workers Builds for automatic deploys.

### Option 2: Deploy with Wrangler CLI

1. Confirm `bucket_name`, `VAULT_PREFIX`, and `triggers.crons` (`["*/30 * * * *"]`) in `wrangler.jsonc`.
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
- Image uploads are capped at 15 MB; thumbs at 2 MB; chat attachments are canvas-resized to ≤1280px on the client before sending.
- Cloud sessions retain up to 30 active sessions per persona and strip historical base64 images beyond the last 3 user turns.
- `POST /api/memories` with `id` preserves `createdAt`; editing archived memories is rejected.
- `npm test` uses Node ≥ 22.18 / 24 native TypeScript type stripping (no build step) and native WebCrypto to verify the encrypted config envelope, salted password/authVersion revocation, failover SSE router, cloud sessions, gallery v2, TTS/STT, Web Push RFC 8291/VAPID, multi-persona group chat, social graph v2 CAS, v0.5.0 per-persona policies, and v0.5.1 burst bubbles / drift guard / role-paced director.
