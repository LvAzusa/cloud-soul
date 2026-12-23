export type MemoryLayer = "core" | "topic" | "journal";

export interface PersonaRelationship {
  intimacy: number;
  stage?: string;
  relationshipLabel: string;
  userCallsign?: string;
  mood?: string;
  impression?: string;
  updatedAt: string;
  updatedBy?: "persona" | "user";
}

export interface PersonaCard {
  id: string;
  name: string;
  displayName: string;
  description: string;
  systemPrompt: string;
  anchorSummary: string;
  avatarAssetId?: string;
  tags: string[];
  relationship?: PersonaRelationship;
  version: number;
  updatedAt: string;
  updatedByDevice: string;
  deleted?: boolean;
}

export interface MemoryItem {
  id: string;
  personaId: string;
  layer: MemoryLayer;
  topic?: string;
  title: string;
  content: string;
  tags: string[];
  linkedAssetIds: string[];
  importance: number;
  source?: "user" | "auto";
  mood?: string;
  createdAt: string;
  updatedAt: string;
  deviceId: string;
  archived: boolean;
}

export interface AssetRecord {
  id: string;
  personaId: string;
  sha256: string;
  filename: string;
  mimeType: string;
  size: number;
  summary: string;
  tags: string[];
  linkedMemoryIds: string[];
  createdAt: string;
  updatedAt: string;
  deviceId: string;
  archived: boolean;
}

type VaultEventOp =
  | "memory.upsert"
  | "memory.archive"
  | "asset.register"
  | "asset.update"
  | "asset.archive";

interface VaultEvent {
  id: string;
  ts: string;
  deviceId: string;
  personaId: string;
  op: VaultEventOp;
  payload: unknown;
}

export interface HydratedVault {
  persona: PersonaCard;
  memories: MemoryItem[];
  assets: AssetRecord[];
  counts: {
    memories: number;
    core: number;
    topic: number;
    journal: number;
    assets: number;
    eventFiles: number;
  };
}

const SAFE_ID_RE = /^[a-zA-Z0-9._-]+$/;
const SHA256_RE = /^[a-f0-9]{64}$/i;

export function normalizePrefix(prefix?: string): string {
  return (prefix || "cloud-soul").replace(/^\/+|\/+$/g, "");
}

export function isValidId(id: string): boolean {
  return SAFE_ID_RE.test(id) && !id.includes("..");
}

export function isValidSha256(hash: string): boolean {
  return SHA256_RE.test(hash);
}

function joinKey(prefix: string, ...parts: string[]): string {
  const clean = [prefix, ...parts].filter(Boolean).map((p) => p.replace(/^\/+|\/+$/g, ""));
  return clean.join("/");
}

async function listAllKeys(bucket: R2Bucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor, limit: 1000 });
    for (const obj of page.objects) {
      keys.push(obj.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

export async function listPersonas(bucket: R2Bucket, rawPrefix?: string): Promise<PersonaCard[]> {
  const prefix = normalizePrefix(rawPrefix);
  const base = joinKey(prefix, "personas") + "/";
  const keys = await listAllKeys(bucket, base);

  const profileKeys = keys.filter((key) => {
    const rel = key.slice(base.length);
    return /^[^/]+\/profile\.json$/.test(rel);
  });

  const cards = await Promise.all(
    profileKeys.map(async (key) => {
      const obj = await bucket.get(key);
      if (!obj) return null;
      try {
        return (await obj.json()) as PersonaCard;
      } catch {
        return null;
      }
    })
  );

  return cards
    .filter((card): card is PersonaCard => Boolean(card && !card.deleted))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function loadPersonaVault(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string
): Promise<HydratedVault | null> {
  if (!isValidId(personaId)) return null;
  const prefix = normalizePrefix(rawPrefix);
  const profileKey = joinKey(prefix, "personas", personaId, "profile.json");
  const profileObj = await bucket.get(profileKey);
  if (!profileObj) return null;

  const persona = (await profileObj.json()) as PersonaCard;
  if (persona.deleted) return null;

  // Fetch all per-device monthly JSONL event shards
  const eventsBase = joinKey(prefix, "personas", personaId, "events") + "/";
  const eventKeys = (await listAllKeys(bucket, eventsBase)).filter((k) => k.endsWith(".jsonl"));

  const allEvents: VaultEvent[] = [];
  const rawFiles = await Promise.all(
    eventKeys.map(async (key) => {
      const obj = await bucket.get(key);
      return obj ? obj.text() : "";
    })
  );

  for (const text of rawFiles) {
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as VaultEvent;
        if (parsed && parsed.id && parsed.op) {
          allEvents.push(parsed);
        }
      } catch {
        // Ignore malformed lines cleanly
      }
    }
  }

  // Deterministic replay sorted by monotonic ULID
  allEvents.sort((a, b) => a.id.localeCompare(b.id));

  const memoriesMap = new Map<string, MemoryItem>();
  const assetsMap = new Map<string, AssetRecord>();

  for (const ev of allEvents) {
    switch (ev.op) {
      case "memory.upsert": {
        const item = ev.payload as MemoryItem;
        if (item?.id) memoriesMap.set(item.id, item);
        break;
      }
      case "memory.archive": {
        const { id, archived } = ev.payload as { id: string; archived: boolean };
        const existing = memoriesMap.get(id);
        if (existing) {
          memoriesMap.set(id, { ...existing, archived, updatedAt: ev.ts, deviceId: ev.deviceId });
        }
        break;
      }
      case "asset.register": {
        const record = ev.payload as AssetRecord;
        if (record?.id) assetsMap.set(record.id, record);
        break;
      }
      case "asset.update": {
        const patch = ev.payload as Partial<AssetRecord> & { id: string };
        const existing = assetsMap.get(patch.id);
        if (existing) {
          assetsMap.set(patch.id, {
            ...existing,
            ...patch,
            updatedAt: ev.ts,
            deviceId: ev.deviceId
          });
        }
        break;
      }
      case "asset.archive": {
        const { id, archived } = ev.payload as { id: string; archived: boolean };
        const existing = assetsMap.get(id);
        if (existing) {
          assetsMap.set(id, { ...existing, archived, updatedAt: ev.ts, deviceId: ev.deviceId });
        }
        break;
      }
    }
  }

  const memories = Array.from(memoriesMap.values())
    .filter((m) => !m.archived)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const assets = Array.from(assetsMap.values())
    .filter((a) => !a.archived)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    persona,
    memories,
    assets,
    counts: {
      memories: memories.length,
      core: memories.filter((m) => m.layer === "core").length,
      topic: memories.filter((m) => m.layer === "topic").length,
      journal: memories.filter((m) => m.layer === "journal").length,
      assets: assets.length,
      eventFiles: eventKeys.length
    }
  };
}

export async function fetchAssetMedia(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  personaId: string,
  sha256: string,
  kind: "thumb" | "blob"
): Promise<{ object: R2ObjectBody; contentType: string } | null> {
  if (!isValidId(personaId) || !isValidSha256(sha256)) return null;
  const hash = sha256.toLowerCase();
  const prefix = normalizePrefix(rawPrefix);
  const shard = hash.slice(0, 2);

  if (kind === "thumb") {
    const thumbKey = joinKey(prefix, "personas", personaId, "thumbs", shard, `${hash}.webp`);
    const thumbObj = await bucket.get(thumbKey);
    if (thumbObj) {
      return { object: thumbObj, contentType: "image/webp" };
    }
  }

  const blobKey = joinKey(prefix, "personas", personaId, "blobs", shard, hash);
  const blobObj = await bucket.get(blobKey);
  if (!blobObj) return null;

  const contentType = blobObj.httpMetadata?.contentType || "application/octet-stream";
  return { object: blobObj, contentType };
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function createUlid(nowMs = Date.now()): string {
  const timeChars = new Array<string>(10);
  let t = nowMs;
  for (let i = 9; i >= 0; i--) {
    timeChars[i] = CROCKFORD[t % 32];
    t = Math.floor(t / 32);
  }

  const rand = new Uint8Array(10);
  crypto.getRandomValues(rand);
  let bits = 0n;
  for (const byte of rand) {
    bits = (bits << 8n) | BigInt(byte);
  }
  const randChars = new Array<string>(16);
  for (let i = 15; i >= 0; i--) {
    randChars[i] = CROCKFORD[Number(bits & 31n)];
    bits >>= 5n;
  }
  return timeChars.join("") + randChars.join("");
}

function utcMonthKey(date = new Date()): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${yyyy}-${mm}`;
}

export interface CreateMemoryInput {
  personaId: string;
  layer?: MemoryLayer;
  topic?: string;
  title: string;
  content: string;
  tags?: string[];
  mood?: string;
  importance?: number;
  deviceId: string;
}

/**
 * Append a new `memory.upsert` event to this PWA's dedicated per-device monthly JSONL shard.
 * Because desktop clients only write to their own `<deviceId>` shards, this stays conflict-free.
 */
export async function appendMemoryToR2(
  bucket: R2Bucket,
  rawPrefix: string | undefined,
  input: CreateMemoryInput
): Promise<{ memory: MemoryItem; eventKey: string }> {
  if (!isValidId(input.personaId)) {
    throw new Error("Invalid personaId");
  }
  if (!isValidId(input.deviceId)) {
    throw new Error("Invalid deviceId");
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const eventId = createUlid(now.getTime());
  const memoryId = `mem-${createUlid(now.getTime() + 1).toLowerCase()}`;
  const layer: MemoryLayer =
    input.layer === "core" || input.layer === "topic" || input.layer === "journal"
      ? input.layer
      : "journal";

  const tags = Array.from(
    new Set(
      (input.tags || [])
        .map((t) => t.trim())
        .filter(Boolean)
    )
  ).slice(0, 12);

  const importance = Math.max(1, Math.min(5, Math.round(Number(input.importance) || 4)));

  const memory: MemoryItem = {
    id: memoryId,
    personaId: input.personaId,
    layer,
    ...(layer === "topic" && input.topic?.trim() ? { topic: input.topic.trim() } : {}),
    title: input.title.trim(),
    content: input.content.trim(),
    tags: tags.length > 0 ? tags : ["手机端"],
    linkedAssetIds: [],
    importance,
    source: "user",
    ...(input.mood?.trim() ? { mood: input.mood.trim() } : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
    deviceId: input.deviceId,
    archived: false
  };

  const event: VaultEvent = {
    id: eventId,
    ts: nowIso,
    deviceId: input.deviceId,
    personaId: input.personaId,
    op: "memory.upsert",
    payload: memory
  };

  const prefix = normalizePrefix(rawPrefix);
  const eventKey = joinKey(
    prefix,
    "personas",
    input.personaId,
    "events",
    input.deviceId,
    `${utcMonthKey(now)}.jsonl`
  );

  const existing = await bucket.get(eventKey);
  const prevText = existing ? await existing.text() : "";
  const separator = prevText.length > 0 && !prevText.endsWith("\n") ? "\n" : "";
  const nextBody = `${prevText}${separator}${JSON.stringify(event)}\n`;

  await bucket.put(eventKey, nextBody, {
    httpMetadata: { contentType: "application/x-ndjson; charset=utf-8" }
  });

  return { memory, eventKey };
}
