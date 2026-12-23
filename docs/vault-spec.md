# CloudSoul Vault Specification (S3 Scheme A — Per-Persona Physical Layout v2)

## 1. S3 Bucket Key Layout

All objects live under an optional user-defined `prefix` (default: `cloud-soul/`), strictly organized by persona:

```text
<prefix>/
├── vault.json                                                   # Vault metadata (vaultId, schemaVersion: 2, layout: "per-persona-v2")
└── personas/
    └── <personaId>/
        ├── profile.json                                         # Latest persona card (version, autoMemory policy)
        ├── snapshots/v<version>-<ts>.json                       # Point-in-time backups for rollback
        ├── handoff.json                                         # Latest cross-device continuation snapshot
        ├── events/<deviceId>/<YYYY-MM>.jsonl                    # Per-device append-only memory & asset event log (zero merge conflict)
        ├── blobs/<sha256[0..1]>/<sha256>                        # Immutable content-addressed original asset files (CAS)
        └── thumbs/<sha256[0..1]>/<sha256>.webp                  # Lightweight (~25KB) preview thumbnails for instant gallery load
```

## 2. Local Cache Layout

Stored in `$PLUGIN_DATA` (or `~/.cloud-soul/` when running standalone):

```text
<dataDir>/
├── config.json                               # Local deviceId, activePersonaId, workspaceBindings, theme, S3 config
├── sync-state.json                           # Per-remote-key ETag / byte cursor for incremental pull/push
├── exports/                                  # Exported readable files from asset_fetch
├── index.sqlite                              # Local derived SQLite + FTS5 index (never uploaded)
└── vault/
    └── personas/
        └── <personaId>/
            ├── profile.json
            ├── snapshots/
            ├── handoff.json
            ├── events/<deviceId>/<YYYY-MM>.jsonl
            ├── blobs/<sha256[0..1]>/<sha256>
            └── thumbs/<sha256[0..1]>/<sha256>.webp
```

## 3. Conflict-Free Sync Rules

1. **Per-Persona Events**: Each device writes strictly to `personas/<personaId>/events/<deviceId>/<YYYY-MM>.jsonl`.
   Every event carries a monotonic ULID (`id`), `ts`, `deviceId`, `personaId`, and `op`.
   On replay, events are sorted by `id` (time-ordered) to materialize current state.
2. **Per-Persona Assets & Thumbnails**: Content-addressed by SHA-256 inside `personas/<personaId>/blobs/` and `thumbs/`.
   Thumbnails sync eagerly (~25KB each) while original blobs stay lazy on demand.
3. **Personas (`profile.json`)**: Protected by monotonic `version`. Before overwriting, previous versions are archived under `snapshots/`. Concurrent edits preserve a conflict snapshot so no text is silently lost.
