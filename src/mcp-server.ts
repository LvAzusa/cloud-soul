import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { VaultStore } from "./storage/vault-store.js";
import { CloudSyncEngine } from "./sync/sync-engine.js";

const store = new VaultStore();

function okJson(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }]
  };
}

function errText(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: `Error: ${message}` }]
  };
}

function resolveScopedPersonaId(explicitId?: string, workspacePath?: string, allPersonas = false): string | undefined {
  if (allPersonas) return undefined;
  if (explicitId) return explicitId;
  return store.resolvePersona(workspacePath)?.id;
}

function requirePersonaId(explicitId?: string, workspacePath?: string): string {
  if (explicitId) return explicitId;
  const resolved = store.resolvePersona(workspacePath);
  if (!resolved) {
    throw new Error("No active persona set. Pass personaId or create/switch a persona first.");
  }
  return resolved.id;
}

async function tryBackgroundSync(): Promise<{ synced: boolean; error?: string }> {
  if (!store.getConfig().s3) return { synced: false };
  try {
    await CloudSyncEngine.fromStore(store).syncAll();
    return { synced: true };
  } catch (err) {
    return { synced: false, error: err instanceof Error ? err.message : String(err) };
  }
}

const server = new McpServer({
  name: "cloud-soul",
  version: "0.5.2"
});

// ---- Persona Tools ----

server.tool(
  "persona_list",
  "List all persona cards and show active global/workspace bindings.",
  {
    workspacePath: z.string().optional().describe("Optional workspace path to resolve effective persona")
  },
  async ({ workspacePath }) => {
    try {
      const cfg = store.getConfig();
      const effective = store.resolvePersona(workspacePath);
      return okJson({
        activePersonaId: cfg.activePersonaId,
        effectivePersonaId: effective?.id ?? null,
        workspaceBindings: cfg.workspaceBindings,
        personas: store.listPersonas().map((p) => ({
          id: p.id,
          name: p.name,
          displayName: p.displayName,
          description: p.description,
          version: p.version,
          tags: p.tags,
          updatedAt: p.updatedAt
        }))
      });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "persona_get",
  "Read full details of a persona card (defaults to active persona).",
  {
    personaId: z.string().optional(),
    workspacePath: z.string().optional()
  },
  async ({ personaId, workspacePath }) => {
    try {
      const card = personaId ? store.getPersona(personaId) : store.resolvePersona(workspacePath);
      if (!card) return errText("Persona not found.");
      return okJson(card);
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "persona_save",
  "Create or update a persona card (automatically archives previous snapshot for rollback).",
  {
    id: z.string().optional().describe("Optional slug ID; omit to derive from name"),
    name: z.string().min(1),
    displayName: z.string().optional(),
    description: z.string().optional(),
    systemPrompt: z.string().min(1),
    chatSystemPrompt: z.string().optional().describe("Optional streamlined persona prompt used by mobile PWA chats; falls back to systemPrompt"),
    anchorSummary: z.string().optional(),
    tags: z.array(z.string()).optional(),
    autoMemory: z
      .object({
        enabled: z.boolean(),
        sensitivity: z.enum(["low", "balanced", "high"]).default("balanced"),
        customCriteria: z.string().optional()
      })
      .optional(),
    sync: z.boolean().optional().default(true)
  },
  async ({ sync, ...input }) => {
    try {
      const card = store.savePersona(input, { allowAutoMemoryGrant: false });
      const syncResult = sync ? await tryBackgroundSync() : { synced: false };
      return okJson({ persona: card, sync: syncResult });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "persona_switch",
  "Switch the global default persona card (pass null to disable global persona).",
  {
    personaId: z.string().nullable()
  },
  async ({ personaId }) => {
    try {
      const cfg = store.setActivePersona(personaId);
      return okJson({ activePersonaId: cfg.activePersonaId });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "persona_bind_workspace",
  "Bind a specific workspace to a persona card, null (disable persona), or unbind to inherit global.",
  {
    workspacePath: z.string().min(1),
    personaId: z.string().nullable().optional(),
    unbind: z.boolean().optional().default(false)
  },
  async ({ workspacePath, personaId, unbind }) => {
    try {
      const cfg = unbind
        ? store.unbindWorkspacePersona(workspacePath)
        : store.bindWorkspacePersona(workspacePath, personaId ?? null);
      return okJson({ workspaceBindings: cfg.workspaceBindings });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "persona_relationship_update",
  "Gently update the active persona's intimacy score, perceived relationship label, mood, or impression toward the user (synced across devices).",
  {
    personaId: z.string().optional().describe("Defaults to active persona"),
    workspacePath: z.string().optional(),
    intimacy: z.number().min(0).max(100).optional().describe("Absolute intimacy score 0-100, clamped to a 5 point change"),
    intimacyDelta: z.number().min(-5).max(5).optional().describe("Requires independent consent. Maximum change is 5 points."),
    stage: z.string().optional().describe("Optional stage label (auto-derived from intimacy if omitted)"),
    relationshipLabel: z.string().optional().describe("How the persona perceives the current relationship"),
    userCallsign: z.string().optional().describe("Default callsign the persona uses for the user"),
    mood: z.string().optional().describe("Current emotional state or mood"),
    impression: z.string().optional().describe("One-sentence note on how the persona feels about the user right now"),
    sync: z.boolean().optional().default(true)
  },
  async ({ personaId, workspacePath, sync, ...patch }) => {
    try {
      const pid = requirePersonaId(personaId, workspacePath);
      const card = store.updatePersonaRelationship(pid, { ...patch, updatedBy: "persona" });
      const syncResult = sync ? await tryBackgroundSync() : { synced: false };
      return okJson({ personaId: card.id, relationship: card.relationship, sync: syncResult });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "persona_snapshots",
  "List available historical snapshots for a persona card, or restore one.",
  {
    personaId: z.string(),
    restoreSnapshot: z.string().optional().describe("Optional snapshot filename to restore")
  },
  async ({ personaId, restoreSnapshot }) => {
    try {
      if (restoreSnapshot) {
        const restored = store.restorePersonaSnapshot(personaId, restoreSnapshot);
        return okJson({ restored });
      }
      return okJson({ personaId, snapshots: store.listPersonaSnapshots(personaId) });
    } catch (err) {
      return errText(err);
    }
  }
);

// ---- Layered Memory Tools ----

server.tool(
  "memory_save",
  "Save or update a layered memory item (core = always injected, topic = indexed note, journal = episodic log).",
  {
    id: z.string().optional(),
    personaId: z.string().optional(),
    workspacePath: z.string().optional(),
    layer: z.enum(["core", "topic", "journal"]).default("topic"),
    topic: z.string().optional(),
    title: z.string().min(1),
    content: z.string().min(1),
    tags: z.array(z.string()).optional(),
    linkedAssetIds: z.array(z.string()).optional(),
    importance: z.number().int().min(1).max(5).optional().default(3),
    mood: z.string().optional(),
    sync: z.boolean().optional().default(true)
  },
  async ({ sync, workspacePath, personaId, ...rest }) => {
    try {
      const targetPersonaId = requirePersonaId(personaId, workspacePath);
      const item = store.upsertMemory({ ...rest, personaId: targetPersonaId, source: "user" });
      const syncResult = sync ? await tryBackgroundSync() : { synced: false };
      return okJson({ memory: item, sync: syncResult });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "memory_auto_record",
  "Autonomously record a meaningful memory from the active persona's own perspective and tag it according to her persona prompt (strictly scoped to the persona's isolated vault; respects her autoMemory toggle and deduplicates automatically).",
  {
    personaId: z.string().optional(),
    workspacePath: z.string().optional(),
    autoMemoryEnabled: z.boolean().optional(),
    layer: z.enum(["topic", "journal"]).optional().default("journal"),
    topic: z.string().optional(),
    title: z.string().min(1).describe("Concise memory title; for journal entries prefer 'YYYY-MM-DD HH:mm <summary>' (local time HH:mm is auto-filled if only today's date is supplied)"),
    content: z.string().min(1).describe("Memory content written naturally from the persona's perspective"),
    tags: z.array(z.string()).min(1).describe("Meaningful tags matching the persona's themes, mood, or event"),
    mood: z.string().optional().describe("Optional short emotional/mood note such as 心动, 得意, 心疼, 专注"),
    importance: z.number().int().min(1).max(5).optional().default(4),
    linkedAssetIds: z.array(z.string()).optional(),
    sync: z.boolean().optional().default(true)
  },
  async ({ sync, workspacePath, personaId, ...rest }) => {
    try {
      const targetPersonaId = requirePersonaId(personaId, workspacePath);
      const result = store.recordAutonomousMemory({ ...rest, personaId: targetPersonaId });
      const syncResult = result.recorded && sync ? await tryBackgroundSync() : { synced: false };
      return okJson({ ...result, sync: syncResult });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "memory_search",
  "Full-text search across the active persona's isolated cloud memory vault (pass allPersonas=true only if user explicitly asks to search across all personas).",
  {
    query: z.string().min(1),
    personaId: z.string().optional(),
    workspacePath: z.string().optional(),
    allPersonas: z.boolean().optional().default(false),
    layer: z.enum(["core", "topic", "journal"]).optional(),
    limit: z.number().int().min(1).max(50).optional().default(15)
  },
  async ({ query, personaId, workspacePath, allPersonas, layer, limit }) => {
    try {
      const scopedId = resolveScopedPersonaId(personaId, workspacePath, allPersonas);
      return okJson({
        personaId: scopedId ?? "all",
        results: store.searchMemories({ query, personaId: scopedId, layer, limit })
      });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "memory_list",
  "List memories in the active persona's isolated vault filtered by layer, topic, or source (user/auto).",
  {
    personaId: z.string().optional(),
    workspacePath: z.string().optional(),
    allPersonas: z.boolean().optional().default(false),
    layer: z.enum(["core", "topic", "journal"]).optional(),
    topic: z.string().optional(),
    source: z.enum(["user", "auto"]).optional(),
    limit: z.number().int().min(1).max(100).optional().default(30)
  },
  async ({ personaId, workspacePath, allPersonas, layer, topic, source, limit }) => {
    try {
      const scopedId = resolveScopedPersonaId(personaId, workspacePath, allPersonas);
      return okJson({
        personaId: scopedId ?? "all",
        memories: store.listMemories({ personaId: scopedId, layer, topic, source, limit })
      });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "memory_get",
  "Get a single memory item by ID.",
  {
    id: z.string().min(1)
  },
  async ({ id }) => {
    try {
      const item = store.getMemory(id);
      if (!item) return errText(`Memory "${id}" not found.`);
      return okJson(item);
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "memory_archive",
  "Archive or restore a memory item by ID.",
  {
    id: z.string().min(1),
    archived: z.boolean().optional().default(true),
    sync: z.boolean().optional().default(true)
  },
  async ({ id, archived, sync }) => {
    try {
      const item = store.archiveMemory(id, archived);
      const syncResult = sync ? await tryBackgroundSync() : { synced: false };
      return okJson({ memory: item, sync: syncResult });
    } catch (err) {
      return errText(err);
    }
  }
);

// ---- Asset Vault Tools ----

server.tool(
  "asset_save_file",
  "Store a local file into the content-addressed CloudSoul asset vault with semantic summary and tags.",
  {
    filePath: z.string().min(1),
    summary: z.string().min(1).describe("Concise semantic description so other devices can find this asset by meaning"),
    personaId: z.string().optional(),
    workspacePath: z.string().optional(),
    filename: z.string().optional(),
    tags: z.array(z.string()).optional(),
    linkedMemoryIds: z.array(z.string()).optional(),
    sync: z.boolean().optional().default(true)
  },
  async ({ sync, workspacePath, personaId, ...rest }) => {
    try {
      const targetPersonaId = requirePersonaId(personaId, workspacePath);
      const asset = store.saveAssetFromFile({ ...rest, personaId: targetPersonaId });
      const syncResult = sync ? await tryBackgroundSync() : { synced: false };
      return okJson({ asset, sync: syncResult });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "asset_search",
  "Search cloud assets in the active persona's isolated asset vault by filename, summary, or tags.",
  {
    query: z.string().min(1),
    personaId: z.string().optional(),
    workspacePath: z.string().optional(),
    allPersonas: z.boolean().optional().default(false),
    limit: z.number().int().min(1).max(50).optional().default(15)
  },
  async ({ query, personaId, workspacePath, allPersonas, limit }) => {
    try {
      const scopedId = resolveScopedPersonaId(personaId, workspacePath, allPersonas);
      const results = store.searchAssets({ query, personaId: scopedId, limit }).map((a) => ({
        ...a,
        cachedLocally: store.isBlobCached(a.sha256, a.personaId)
      }));
      return okJson({ personaId: scopedId ?? "all", results });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "asset_list",
  "List registered assets in the active persona's isolated vault.",
  {
    personaId: z.string().optional(),
    workspacePath: z.string().optional(),
    allPersonas: z.boolean().optional().default(false),
    limit: z.number().int().min(1).max(100).optional().default(30)
  },
  async ({ personaId, workspacePath, allPersonas, limit }) => {
    try {
      const scopedId = resolveScopedPersonaId(personaId, workspacePath, allPersonas);
      const assets = store.listAssets({ personaId: scopedId, limit }).map((a) => ({
        ...a,
        cachedLocally: store.isBlobCached(a.sha256, a.personaId)
      }));
      return okJson({ personaId: scopedId ?? "all", assets });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "asset_fetch",
  "Download an asset blob on-demand from cloud storage (if not cached) and export it to a readable local path.",
  {
    assetId: z.string().min(1),
    destinationPath: z.string().optional().describe("Optional target path to copy the fetched file to")
  },
  async ({ assetId, destinationPath }) => {
    try {
      const asset = store.getAsset(assetId);
      if (!asset) return errText(`Asset "${assetId}" not found.`);
      let downloaded = false;
      if (!store.isBlobCached(asset.sha256, asset.personaId)) {
        const res = await CloudSyncEngine.fromStore(store).fetchAssetBlob(assetId);
        downloaded = res.downloaded;
      }
      const exportedPath = store.exportAssetToPath(assetId, destinationPath);
      return okJson({ asset, downloaded, exportedPath });
    } catch (err) {
      return errText(err);
    }
  }
);

// ---- Cross-Device Handoff & Sync Tools ----

server.tool(
  "handoff_save",
  "Save a cross-device session handoff snapshot so another computer can seamlessly continue this work.",
  {
    summary: z.string().min(1),
    nextSteps: z.array(z.string()).optional(),
    linkedAssetIds: z.array(z.string()).optional(),
    sourceSessionId: z.string().optional().describe("Optional id of the conversation that produced this snapshot"),
    sourceSessionTitle: z.string().optional().describe("Optional human-readable title of the source conversation"),
    personaId: z.string().optional(),
    workspacePath: z.string().optional(),
    sync: z.boolean().optional().default(true)
  },
  async ({ sync, workspacePath, personaId, ...rest }) => {
    try {
      const targetPersonaId = requirePersonaId(personaId, workspacePath);
      const handoff = store.saveHandoff({ ...rest, personaId: targetPersonaId, workspacePath });
      const syncResult = sync ? await tryBackgroundSync() : { synced: false };
      return okJson({ handoff, sync: syncResult });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "handoff_complete",
  "Mark the latest cloud-soul handoff snapshot as completed (default) or reactivate it as active so new conversations pick it up again.",
  {
    personaId: z.string().optional(),
    status: z.enum(["completed", "active"]).optional().default("completed"),
    sessionId: z.string().optional().describe("Optional conversation id that accepted/completed the handoff"),
    workspacePath: z.string().optional(),
    sync: z.boolean().optional().default(true)
  },
  async ({ personaId, status, sessionId, workspacePath, sync }) => {
    try {
      const targetPersonaId = requirePersonaId(personaId, workspacePath);
      const handoff = store.updateHandoffStatus(targetPersonaId, status, {
        sessionId: sessionId?.trim() || undefined
      });
      const syncResult = sync ? await tryBackgroundSync() : { synced: false };
      return okJson({ handoff, sync: syncResult });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "handoff_get",
  "Read the latest cross-device handoff snapshot for a persona.",
  {
    personaId: z.string().optional(),
    workspacePath: z.string().optional()
  },
  async ({ personaId, workspacePath }) => {
    try {
      const targetPersonaId = requirePersonaId(personaId, workspacePath);
      return okJson({ handoff: store.getLatestHandoff(targetPersonaId) });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "sync_now",
  "Run incremental two-way synchronization with the configured S3-compatible cloud vault.",
  {},
  async () => {
    try {
      const report = await CloudSyncEngine.fromStore(store).syncAll();
      return okJson(report);
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "sync_status",
  "Inspect local device identity, redacted S3 configuration, sync timestamps, and vault counts.",
  {},
  async () => {
    try {
      const cfg = store.getConfig();
      const state = store.getSyncState();
      return okJson({
        deviceId: cfg.deviceId,
        deviceName: cfg.deviceName,
        vaultId: cfg.vaultId,
        dataDir: store.paths.rootDir,
        activePersonaId: cfg.activePersonaId,
        autoSyncOnStart: cfg.autoSyncOnStart,
        s3: cfg.s3
          ? {
              configured: true,
              endpoint: cfg.s3.endpoint,
              region: cfg.s3.region,
              bucket: cfg.s3.bucket,
              prefix: cfg.s3.prefix,
              forcePathStyle: cfg.s3.forcePathStyle,
              accessKeyConfigured: Boolean(cfg.s3.accessKeyId),
              secretKeyConfigured: Boolean(cfg.s3.secretAccessKey)
            }
          : { configured: false },
        syncState: {
          lastSyncAt: state.lastSyncAt,
          lastError: state.lastError
        },
        counts: {
          personas: store.listPersonas().length,
          memories: store.listMemories().length,
          assets: store.listAssets().length
        }
      });
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "sync_test_connection",
  "Test connectivity to the configured S3-compatible storage bucket.",
  {},
  async () => {
    try {
      const result = await CloudSyncEngine.fromStore(store).testConnection();
      return okJson(result);
    } catch (err) {
      return errText(err);
    }
  }
);

server.tool(
  "sync_pairing_import",
  "Import a CloudSoul pairing code from another computer and immediately pull the shared vault.",
  {
    pairingCode: z.string().min(10),
    syncNow: z.boolean().optional().default(true)
  },
  async ({ pairingCode, syncNow }) => {
    try {
      const cfg = store.importPairingCode(pairingCode);
      const report = syncNow ? await CloudSyncEngine.fromStore(store).syncAll() : null;
      return okJson({
        paired: true,
        vaultId: cfg.vaultId,
        activePersonaId: cfg.activePersonaId,
        syncReport: report
      });
    } catch (err) {
      return errText(err);
    }
  }
);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("[cloud-soul] MCP server fatal error:", err);
  process.exit(1);
});
