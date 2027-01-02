# CloudSoul Vault Specification (S3 Scheme A — Per-Persona Physical Layout v2)

This document reflects **CloudSoul v0.5.1**.

## 1. S3 Bucket Key Layout

All objects live under an optional user-defined `prefix` (default: `cloud-soul/`), strictly organized by persona for authoritative data and under `pwa/` for PWA runtime, approval, messaging, push, and derived projection objects:

```text
<prefix>/
├── vault.json                                                   # Vault metadata (vaultId, schemaVersion: 2, layout: "per-persona-v2")
├── personas/
│   └── <personaId>/
│       ├── profile.json                                         # Latest persona card (version, optional chatSystemPrompt, autoMemory/relationship policy)
│       ├── snapshots/v<version>-<ts>.json                       # Point-in-time backups for rollback & conflict preservation
│       ├── handoff.json                                         # Latest cross-device continuation snapshot (active/completed)
│       ├── gallery-categories.json                              # A+B custom gallery categories & sticker moods (schemaVersion: 1)
│       ├── social-links.json                                    # Directed relationship graph v2 (per-edge revision, lock, source)
│       ├── outfit.json                                          # PWA active outfit / wardrobe state
│       ├── daily-status.json                                    # PWA lazily generated & cached daily status
│       ├── events/<deviceId>/<YYYY-MM>.jsonl                    # Per-device append-only memory & asset event log (zero merge conflict)
│       ├── blobs/<sha256[0..1]>/<sha256>                        # Immutable content-addressed original asset files (CAS)
│       └── thumbs/<sha256[0..1]>/<sha256>.webp                  # Lightweight (~25 KB) preview thumbnails for instant gallery load
└── pwa/
    ├── runtime-config.enc.json                                  # AES-256-GCM encrypted runtime config (LLM, TTS/STT, Web Push, policies)
    ├── push-subscriptions.json                                  # Explicit multi-persona Web Push device subscriptions
    ├── push-state.json                                          # Daily proactive push counters, cooldowns & per-persona timestamps
    ├── approvals/
    │   ├── index.json                                           # Accelerated approval listing index
    │   └── req-<ulid>.json                                      # Mobile-to-desktop secondary approval request
    ├── index/
    │   └── personas.json                                        # Non-authoritative derived persona directory projection
    ├── projections/
    │   └── <personaId>/
    │       └── overview.json                                    # Non-authoritative derived per-persona overview projection
    ├── sessions/
    │   └── <personaId>/
    │       ├── index.json                                       # Cloud DM session index (up to 30 active sessions)
    │       └── <sessionId>.json                                 # Cloud DM session transcript & rolling summary
    └── groups/
        ├── index.json                                           # Multi-persona group chat index (PWA-only feature)
        ├── <groupId>/
        │   └── session.json                                     # Group session (monotonic seq, historyEpoch, messages, summary)
        └── avatars/<sha256>                                     # Content-addressed custom group avatars
```

### 1.1 PWA Runtime Config & Policy Objects

These keys are relative to the configured `prefix`; the desktop S3 adapter prepends `<prefix>/`.
The PWA Worker uses its `VAULT_PREFIX` and R2 binding to read the same objects.

- `pwa/runtime-config.enc.json` stores a `PwaEncryptedConfigEnvelope`:
  `{ v: 1, alg: "AES-256-GCM", kdf: "SHA-256", salt, iv, ct, updatedAt, updatedByDevice }`.
  `salt` is 16 random bytes encoded as base64url, `iv` is 12 random bytes encoded as base64url,
  and `ct` is base64url of `ciphertext || authTag(16 bytes)`. The encryption key is
  `SHA-256(utf8("cloud-soul-pwa-config-v1:" + masterKey.trim() + ":" + salt))` (32 bytes);
  the desktop keeps `masterKey` only in local config as `pwaConfigKey`. The Worker secret
  `PWA_CONFIG_KEY` must match. Since v0.5.0–v0.5.1, the encrypted payload also carries global defaults
  plus sparse per-persona overrides for voice (`tts.personaVoices`), expression & chat cadence/emoji/proactive limits
  (`expression.personas`), VAPID Web Push keys, and `BackgroundModelPolicy` allowances.
  Desktop and Worker status APIs only return redacted summaries.
- `pwa/approvals/req-<ulid>.json` stores one `PwaApprovalRequest` per request. Supported actions
  are `memory.archive`, `asset.archive`, `asset.set_avatar`, `persona.update`, and `persona.delete`.
  The desktop resolves requests via a multi-stage CAS state machine:
  `pending`, `applying`, `local_applied`, `sync_pending`, `approved`, `rejected`, `cancelled`, `needs_review`.
  `pwa/approvals/index.json` accelerates listing without scanning every object.
- `pwa/index/personas.json` and `pwa/projections/<personaId>/overview.json` are **derived views only**
  and never replace authoritative truth sources (`profile.json`, `events/`, `social-links.json`,
  `outfit.json`, `daily-status.json`, `pwa/sessions/`).

### 1.2 Social Graph v2 & Group Chats

- `personas/<personaId>/social-links.json` uses `schemaVersion: 2` with a graph `revision` and
  per-edge metadata (`revision`, `locked`, `source: "manual" | "group-ai" | "import"`,
  `updatedByDevice`, `deleted?`, `lastMutationId?`). Concurrent edits reconcile per edge rather
  than overwriting the whole graph.
- `pwa/groups/` is maintained by the PWA Nebula Message Hub with monotonic `seq` and
  `historyEpoch` fields for conflict-safe incremental loading and rolling summaries.

## 2. Local Cache Layout

Stored in `$PLUGIN_DATA` (e.g. `~/.gemini/antigravity/plugin_data/cloud-soul`, or `~/.cloud-soul/` when running standalone):

```text
<dataDir>/
├── config.json                               # Local deviceId, activePersonaId, workspaceBindings, devicePersonaSettings, theme, S3 config, contextMode, pwaConfigKey/pwaUrl
├── sync-state.json                           # Per-remote-key ETag / byte cursor, social graph bases/conflicts & pending projection flags
├── exports/                                  # Exported readable files from asset_fetch
├── index.sqlite                              # Rebuildable derived SQLite + FTS5 search index (never uploaded)
├── operations.sqlite                         # Persistent operational receipt store (kept separate from rebuildable index.sqlite)
└── vault/
    └── personas/
        └── <personaId>/
            ├── profile.json
            ├── snapshots/
            ├── handoff.json
            ├── gallery-categories.json
            ├── social-links.json
            ├── events/<deviceId>/<YYYY-MM>.jsonl
            ├── blobs/<sha256[0..1]>/<sha256>
            └── thumbs/<sha256[0..1]>/<sha256>.webp
```

`devicePersonaSettings` (local tone/address overrides), `workspaceBindings`, and `theme` stay strictly local and are never uploaded.

## 3. Conflict-Free Sync & Consistency Rules

1. **Per-Persona Events**: Each device writes strictly to `personas/<personaId>/events/<deviceId>/<YYYY-MM>.jsonl`.
   Every event carries a monotonic ULID (`id`), `ts`, `deviceId`, `personaId`, `op`, and optional `operationId`.
   On replay, events are sorted by `id` (time-ordered) to materialize current state.
2. **Per-Persona Assets & Thumbnails**: Content-addressed by SHA-256 inside `personas/<personaId>/blobs/` and `thumbs/`.
   Thumbnails sync eagerly (~25 KB each) while original blobs stay lazy on demand.
3. **Personas (`profile.json`)**: Protected by monotonic `version`. Before overwriting, previous versions are archived under `snapshots/`. Concurrent edits preserve a conflict snapshot so no text is silently lost.
4. **Gallery Categories & Handoff**: `gallery-categories.json` and `handoff.json` sync via ETag-tracked remote reads/writes alongside the single `ListObjects` sync pass.
5. **Social Graph v2 (`social-links.json`)**: Reconciles per directed edge using `revision`, `locked`, and stored three-way bases in `sync-state.json`, recording conflicts in `socialConflicts` instead of silently clobbering manual locks.
6. **Approval Receipts & Idempotency**: Desktop approval resolution records phase transitions in `operations.sqlite`, keeping operational history intact even if `index.sqlite` is rebuilt.
7. **Derived Projections**: `pwa/index/personas.json` and `pwa/projections/<personaId>/overview.json` are refreshed asynchronously / on rebuild and may always be reconstructed from truth sources.
