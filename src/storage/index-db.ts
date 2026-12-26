import { DatabaseSync } from "node:sqlite";
import type { AssetRecord, MemoryItem, MemoryLayer } from "../types.js";

function sanitizeFtsQuery(query: string): string | null {
  const tokens = query
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/["'*^()\-:]/g, "").trim())
    .filter(Boolean);
  if (tokens.length === 0) return null;
  return tokens.map((t) => `"${t}"*`).join(" AND ");
}

export class LocalSearchIndex {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        layer TEXT NOT NULL,
        topic TEXT,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        linked_assets_json TEXT NOT NULL,
        importance INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        device_id TEXT NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'user',
        mood TEXT
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        id UNINDEXED,
        persona_id UNINDEXED,
        title,
        topic,
        content,
        tags
      );

      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size INTEGER NOT NULL,
        summary TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        linked_memories_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        device_id TEXT NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'user',
        mood TEXT,
        category TEXT
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS assets_fts USING fts5(
        id UNINDEXED,
        persona_id UNINDEXED,
        filename,
        summary,
        tags
      );
    `);

    // Safe migration for existing SQLite databases created before source/mood/category columns
    const cols = this.db.prepare("PRAGMA table_info(memories)").all() as Array<{ name?: string }>;
    const colNames = new Set(cols.map((c) => String(c.name || "")));
    if (!colNames.has("source")) {
      this.db.exec("ALTER TABLE memories ADD COLUMN source TEXT NOT NULL DEFAULT 'user'");
    }
    if (!colNames.has("mood")) {
      this.db.exec("ALTER TABLE memories ADD COLUMN mood TEXT");
    }

    const assetCols = this.db.prepare("PRAGMA table_info(assets)").all() as Array<{ name?: string }>;
    const assetColNames = new Set(assetCols.map((c) => String(c.name || "")));
    if (!assetColNames.has("category")) {
      this.db.exec("ALTER TABLE assets ADD COLUMN category TEXT");
    }
  }

  close(): void {
    this.db.close();
  }

  rebuild(memories: MemoryItem[], assets: AssetRecord[]): void {
    this.db.exec("BEGIN");
    try {
      this.db.exec("DELETE FROM memories; DELETE FROM memories_fts; DELETE FROM assets; DELETE FROM assets_fts;");
      for (const m of memories) {
        this.upsertMemoryInternal(m);
      }
      for (const a of assets) {
        this.upsertAssetInternal(a);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  upsertMemory(item: MemoryItem): void {
    this.db.exec("BEGIN");
    try {
      this.upsertMemoryInternal(item);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private upsertMemoryInternal(item: MemoryItem): void {
    const stmt = this.db.prepare(`
      INSERT INTO memories (
        id, persona_id, layer, topic, title, content, tags_json,
        linked_assets_json, importance, created_at, updated_at, device_id, archived, source, mood
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        persona_id = excluded.persona_id,
        layer = excluded.layer,
        topic = excluded.topic,
        title = excluded.title,
        content = excluded.content,
        tags_json = excluded.tags_json,
        linked_assets_json = excluded.linked_assets_json,
        importance = excluded.importance,
        updated_at = excluded.updated_at,
        device_id = excluded.device_id,
        archived = excluded.archived,
        source = excluded.source,
        mood = excluded.mood
    `);
    stmt.run(
      item.id,
      item.personaId,
      item.layer,
      item.topic ?? null,
      item.title,
      item.content,
      JSON.stringify(item.tags),
      JSON.stringify(item.linkedAssetIds),
      item.importance,
      item.createdAt,
      item.updatedAt,
      item.deviceId,
      item.archived ? 1 : 0,
      item.source ?? "user",
      item.mood ?? null
    );

    this.db.prepare("DELETE FROM memories_fts WHERE id = ?").run(item.id);
    if (!item.archived) {
      this.db
        .prepare("INSERT INTO memories_fts (id, persona_id, title, topic, content, tags) VALUES (?, ?, ?, ?, ?, ?)")
        .run(item.id, item.personaId, item.title, item.topic ?? "", item.content, item.tags.join(" "));
    }
  }

  upsertAsset(asset: AssetRecord): void {
    this.db.exec("BEGIN");
    try {
      this.upsertAssetInternal(asset);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private upsertAssetInternal(asset: AssetRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO assets (
        id, persona_id, sha256, filename, mime_type, size, summary,
        tags_json, linked_memories_json, created_at, updated_at, device_id, archived, category
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        persona_id = excluded.persona_id,
        sha256 = excluded.sha256,
        filename = excluded.filename,
        mime_type = excluded.mime_type,
        size = excluded.size,
        summary = excluded.summary,
        tags_json = excluded.tags_json,
        linked_memories_json = excluded.linked_memories_json,
        updated_at = excluded.updated_at,
        device_id = excluded.device_id,
        archived = excluded.archived,
        category = excluded.category
    `);
    stmt.run(
      asset.id,
      asset.personaId,
      asset.sha256,
      asset.filename,
      asset.mimeType,
      asset.size,
      asset.summary,
      JSON.stringify(asset.tags),
      JSON.stringify(asset.linkedMemoryIds),
      asset.createdAt,
      asset.updatedAt,
      asset.deviceId,
      asset.archived ? 1 : 0,
      asset.category ?? null
    );

    this.db.prepare("DELETE FROM assets_fts WHERE id = ?").run(asset.id);
    if (!asset.archived) {
      this.db
        .prepare("INSERT INTO assets_fts (id, persona_id, filename, summary, tags) VALUES (?, ?, ?, ?, ?)")
        .run(asset.id, asset.personaId, asset.filename, asset.summary, asset.tags.join(" "));
    }
  }

  searchMemories(params: {
    query: string;
    personaId?: string;
    layer?: MemoryLayer;
    limit?: number;
  }): MemoryItem[] {
    const limit = params.limit ?? 20;
    const ftsQuery = sanitizeFtsQuery(params.query);
    const matchedIds = new Set<string>();
    const results: MemoryItem[] = [];

    if (ftsQuery) {
      try {
        const clauses = ["memories_fts MATCH ?"];
        const args: (string | number)[] = [ftsQuery];
        if (params.personaId) {
          clauses.push("m.persona_id = ?");
          args.push(params.personaId);
        }
        if (params.layer) {
          clauses.push("m.layer = ?");
          args.push(params.layer);
        }
        clauses.push("m.archived = 0");
        args.push(limit);

        const rows = this.db
          .prepare(
            `SELECT m.* FROM memories_fts
             JOIN memories m ON m.id = memories_fts.id
             WHERE ${clauses.join(" AND ")}
             ORDER BY bm25(memories_fts), m.importance DESC, m.updated_at DESC
             LIMIT ?`
          )
          .all(...args) as Record<string, unknown>[];

        for (const row of rows) {
          const item = rowToMemory(row);
          matchedIds.add(item.id);
          results.push(item);
        }
      } catch {
        // Fall through to LIKE search
      }
    }

    if (results.length < limit) {
      const like = `%${params.query.trim()}%`;
      const clauses = [
        "archived = 0",
        "(title LIKE ? OR content LIKE ? OR COALESCE(topic, '') LIKE ? OR tags_json LIKE ?)"
      ];
      const args: (string | number)[] = [like, like, like, like];
      if (params.personaId) {
        clauses.push("persona_id = ?");
        args.push(params.personaId);
      }
      if (params.layer) {
        clauses.push("layer = ?");
        args.push(params.layer);
      }
      args.push(limit);

      const rows = this.db
        .prepare(
          `SELECT * FROM memories
           WHERE ${clauses.join(" AND ")}
           ORDER BY importance DESC, updated_at DESC
           LIMIT ?`
        )
        .all(...args) as Record<string, unknown>[];

      for (const row of rows) {
        const item = rowToMemory(row);
        if (!matchedIds.has(item.id) && results.length < limit) {
          matchedIds.add(item.id);
          results.push(item);
        }
      }
    }

    return results;
  }

  searchAssets(params: { query: string; personaId?: string; limit?: number }): AssetRecord[] {
    const limit = params.limit ?? 20;
    const ftsQuery = sanitizeFtsQuery(params.query);
    const matchedIds = new Set<string>();
    const results: AssetRecord[] = [];

    if (ftsQuery) {
      try {
        const clauses = ["assets_fts MATCH ?", "a.archived = 0"];
        const args: (string | number)[] = [ftsQuery];
        if (params.personaId) {
          clauses.push("a.persona_id = ?");
          args.push(params.personaId);
        }
        args.push(limit);

        const rows = this.db
          .prepare(
            `SELECT a.* FROM assets_fts
             JOIN assets a ON a.id = assets_fts.id
             WHERE ${clauses.join(" AND ")}
             ORDER BY bm25(assets_fts), a.updated_at DESC
             LIMIT ?`
          )
          .all(...args) as Record<string, unknown>[];

        for (const row of rows) {
          const item = rowToAsset(row);
          matchedIds.add(item.id);
          results.push(item);
        }
      } catch {
        // Fall through to LIKE search
      }
    }

    if (results.length < limit) {
      const like = `%${params.query.trim()}%`;
      const clauses = ["archived = 0", "(filename LIKE ? OR summary LIKE ? OR tags_json LIKE ?)"];
      const args: (string | number)[] = [like, like, like];
      if (params.personaId) {
        clauses.push("persona_id = ?");
        args.push(params.personaId);
      }
      args.push(limit);

      const rows = this.db
        .prepare(
          `SELECT * FROM assets
           WHERE ${clauses.join(" AND ")}
           ORDER BY updated_at DESC
           LIMIT ?`
        )
        .all(...args) as Record<string, unknown>[];

      for (const row of rows) {
        const item = rowToAsset(row);
        if (!matchedIds.has(item.id) && results.length < limit) {
          matchedIds.add(item.id);
          results.push(item);
        }
      }
    }

    return results;
  }
}

function rowToMemory(row: Record<string, unknown>): MemoryItem {
  return {
    id: String(row.id),
    personaId: String(row.persona_id),
    layer: String(row.layer) as MemoryLayer,
    topic: row.topic ? String(row.topic) : undefined,
    title: String(row.title),
    content: String(row.content),
    tags: JSON.parse(String(row.tags_json || "[]")) as string[],
    linkedAssetIds: JSON.parse(String(row.linked_assets_json || "[]")) as string[],
    importance: Number(row.importance ?? 3),
    source: (row.source === "auto" ? "auto" : "user"),
    mood: row.mood ? String(row.mood) : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    deviceId: String(row.device_id),
    archived: Boolean(row.archived)
  };
}

function rowToAsset(row: Record<string, unknown>): AssetRecord {
  const category = typeof row.category === "string" && row.category.trim() ? row.category.trim() : undefined;
  return {
    id: String(row.id),
    personaId: String(row.persona_id),
    sha256: String(row.sha256),
    filename: String(row.filename),
    mimeType: String(row.mime_type),
    size: Number(row.size),
    summary: String(row.summary),
    tags: JSON.parse(String(row.tags_json || "[]")) as string[],
    ...(category ? { category } : {}),
    linkedMemoryIds: JSON.parse(String(row.linked_memories_json || "[]")) as string[],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    deviceId: String(row.device_id),
    archived: Boolean(row.archived)
  };
}
