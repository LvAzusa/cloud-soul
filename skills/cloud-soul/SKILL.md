---
name: cloud-soul
description: Manage multi-device persona cards with strictly isolated per-persona memory & asset vaults, autonomous persona-driven memory journaling, content-addressed files, cross-device handoff snapshots, and S3-compatible sync (R2/OSS/COS/MinIO/S3) via CloudSoul MCP tools and Sidecar console.
---

# CloudSoul Workflow Guide

Every persona card owns a **strictly isolated memory vault and asset vault**. All search/list/save operations default to the active persona for the current workspace unless `allPersonas: true` is explicitly requested.

1. **Manage Personas & Autonomous Memory Policy**
   - `persona_list` / `persona_get` to inspect cards, workspace bindings, and `autoMemory` settings.
   - `persona_save` to create or update a persona card (including `autoMemory: { enabled, sensitivity, customCriteria }`).
   - `persona_switch` to set the global default persona, or `persona_bind_workspace` to override or disable for a workspace.
   - `persona_snapshots` to inspect or roll back to a previous version.

2. **Autonomous Persona Journaling (`memory_auto_record`)**
   - When the active persona's `autoMemory.enabled` is true and a genuinely meaningful moment happens (matching her persona prompt, interests, or `customCriteria`), proactively call `memory_auto_record(title, content, tags, mood, layer?, importance?)`.
   - Write `content` naturally from her own perspective and attach fitting `tags` + optional `mood`. Built-in deduplication prevents duplicate clutter.

3. **Store & Recall Layered Memories**
   - `memory_save(layer="core" | "topic" | "journal")` for explicit saves.
   - `memory_search` / `memory_list` query the active persona's isolated vault via FTS5 + substring search.

4. **Store & Retrieve Important Assets**
   - `asset_save_file(filePath, summary, tags)` hashes the file (SHA-256), deduplicates it, and syncs it to S3 inside the active persona's vault.
   - `asset_search(query)` finds assets by natural-language meaning without downloading blobs.
   - `asset_fetch(assetId, destinationPath?)` pulls the blob on demand and exports it to a readable path.

5. **Sync & Multi-Computer Pairing**
   - `sync_now` triggers incremental two-way sync across all devices.
   - `handoff_save` / `handoff_get` transfers active work context between computers.
   - Direct users to open `[CloudSoul 控制台](sidecar://cloud-soul/console/)` for managing personas, per-persona memory/asset vaults, theme studio, S3 credentials, and pairing codes visually.
