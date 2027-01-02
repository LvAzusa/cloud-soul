export type MemoryLayer = "core" | "topic" | "journal";
export type MemorySource = "user" | "auto";
export type AutoMemorySensitivity = "low" | "balanced" | "high";
export type ContextInjectMode = "compact" | "full";
export type DeviceTonePreset = "default" | "office" | "home" | "focus" | "late_night" | "custom";

export interface PersonaRelationship {
  intimacy: number; // 0-100
  stage?: string;
  relationshipLabel: string;
  userCallsign?: string;
  mood?: string;
  impression?: string;
  updatedAt: string;
  updatedBy?: "persona" | "user";
}

export interface DevicePersonaSetting {
  tonePreset: DeviceTonePreset;
  customTone?: string;
  addressOverride?: string;
  updatedAt: string;
}

export interface PersonaAutoMemoryConfig {
  enabled: boolean;
  sensitivity: AutoMemorySensitivity;
  customCriteria?: string;
}

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export interface ThemeSettings {
  presetId: string;
  accent?: string;
  secondary?: string;
  ambientGlow?: number; // 0 | 1 | 2
  radius?: number; // 4..22
  surfaceOpacity?: number; // 55..100
  glassBlur?: number; // 0..24
  borderStrength?: "subtle" | "normal" | "crisp";
  density?: "compact" | "comfortable" | "spacious";
  fontPreset?: "modern" | "editorial" | "mono";
  fontSize?: number; // 12..15
  assetAspect?: "3/4" | "4/5" | "1/1" | "4/3";
  wallpaperAssetId?: string | null;
  wallpaperOpacity?: number; // 5..45
  wallpaperBlur?: number; // 0..20
  reducedMotion?: boolean;
}

export interface LocalConfig {
  deviceId: string;
  deviceName: string;
  vaultId: string;
  activePersonaId: string | null;
  workspaceBindings: Record<string, string | null>;
  recentWorkspaces?: string[];
  s3: S3Config | null;
  autoSyncOnStart: boolean;
  autoSyncIntervalMinutes: number;
  contextMode?: ContextInjectMode;
  autoInjectHandoffOnStart?: boolean;
  devicePersonaSettings?: Record<string, DevicePersonaSetting>;
  theme?: ThemeSettings;
  pwaConfigKey?: string;
  pwaUrl?: string;
  allowAutoMemoryCard?: boolean;
}

export interface PersonaCard {
  id: string;
  name: string;
  displayName: string;
  description: string;
  systemPrompt: string;
  chatSystemPrompt?: string;
  anchorSummary: string;
  avatarAssetId?: string;
  tags: string[];
  autoMemory?: PersonaAutoMemoryConfig;
  memoryPolicy?: { autoMemoryEnabled?: boolean; sensitivity?: string; notes?: string };
  relationshipPolicy?: { enabled: boolean };
  relationshipHistory?: Array<{ before?: PersonaRelationship; after: PersonaRelationship }>;
  relationship?: PersonaRelationship;
  version: number;
  updatedAt: string;
  updatedByDevice: string;
  lastOperationId?: string;
  appliedOperationIds?: string[];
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
  importance: number; // 1-5
  source?: MemorySource;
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
  /** Optional top-level gallery category: "wardrobe", "stickers", or custom ID ("cat-..."). */
  category?: string;
  linkedMemoryIds: string[];
  createdAt: string;
  updatedAt: string;
  deviceId: string;
  archived: boolean;
}

export interface GalleryCategory {
  id: string;
  name: string;
  icon?: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PersonaGalleryConfig {
  schemaVersion: 1;
  personaId: string;
  categories: GalleryCategory[];
  stickerMoods: string[];
  updatedAt: string;
  updatedByDevice: string;
}

export type VaultEventOp =
  | "memory.upsert"
  | "memory.archive"
  | "asset.register"
  | "asset.update"
  | "asset.archive";

export interface VaultEvent<TPayload = unknown> {
  id: string; // ULID
  ts: string; // ISO-8601
  deviceId: string;
  personaId: string;
  op: VaultEventOp;
  operationId?: string;
  payload: TPayload;
}

export type OperationPhase =
  | "applying"
  | "local_applied"
  | "sync_pending"
  | "approved"
  | "needs_review"
  | "failed";

export interface OperationReceipt {
  operationId: string;
  personaId: string;
  operationType: string;
  targetId: string;
  inputHash: string;
  phase: OperationPhase;
  resultRef?: string;
  errorMessage?: string;
  updatedAt: string;
}

/** Deterministic JSON serialization for cross-runtime payload hashing. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return "{" + entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",") + "}";
}

export type HandoffStatus = "active" | "completed";

export interface SessionHandoff {
  id: string;
  personaId: string;
  deviceId: string;
  deviceName: string;
  sourceSessionId?: string;
  sourceSessionTitle?: string;
  workspacePath?: string;
  summary: string;
  nextSteps: string[];
  linkedAssetIds: string[];
  status?: HandoffStatus; // missing status treated as "active" for legacy files
  completedAt?: string;
  completedByDevice?: string;
  completedBySessionId?: string;
  updatedAt: string;
}

export type PersonaSocialLink = PersonaSocialLinkV2;
export type PersonaSocialGraph = PersonaSocialGraphV2;
export interface SocialMutation {
  op: "upsert" | "delete" | "lock" | "unlock";
  mutationId: string;
  targetPersonaId: string;
  baseRevision: number;
  link?: Partial<PersonaSocialLink>;
}

export interface PersonaSocialLinkV2 {
  locked: boolean;
  source: "manual" | "group-ai" | "import";
  revision: number;
  updatedByDevice: string;
  deleted?: boolean;
  lastMutationId?: string;
  targetPersonaId: string;
  relationLabel: string;
  callsign?: string;
  attitude: string;
  familiarity: number; // 0-100
  updatedAt: string;
}

export interface PersonaSocialGraphV2 {
  schemaVersion: 2;
  revision: number;
  personaId: string;
  links: PersonaSocialLink[];
  updatedAt: string;
  updatedByDevice: string;
}

export interface SyncState {
  lastSyncAt: string | null;
  lastError: string | null;
  vaultManifestSynced?: boolean;
  personaDirectorySynced?: boolean;
  pendingProjectionPersonas?: string[];
  pendingDirectorySync?: boolean;
  remoteEventEtags: Record<string, string>;
  remotePersonaEtags?: Record<string, string>;
  syncedPersonaDigests?: Record<string, string>;
  remoteHandoffEtags?: Record<string, string>;
  remoteGalleryConfigEtags?: Record<string, string>;
  verifiedSocialGraphs?: Record<string, { etag: string; revision: number }>;
  socialGraphBases?: Record<string, PersonaSocialLink[]>;
  socialConflicts?: Array<{ personaId: string; local: PersonaSocialLink; remote: PersonaSocialLink; base?: PersonaSocialLink }>;
  remoteSocialGraphEtags?: Record<string, string>;
  remotePersonaVersions: Record<string, number>;
  uploadedEventBytes: Record<string, number>;
}

export interface SyncReport {
  pulledPersonas: number;
  pushedPersonas: number;
  pulledEventFiles: number;
  pushedEventFiles: number;
  uploadedBlobs: number;
  uploadedThumbs: number;
  pulledThumbs: number;
  conflicts: Array<{ personaId: string; conflictSnapshotPath: string }>;
  syncedAt: string;
}

export interface PairingBundle {
  v: 1;
  vaultId: string;
  activePersonaId: string | null;
  s3: S3Config;
  pwaConfigKey?: string;
  pwaUrl?: string;
}

/** Shared by the desktop and Worker. Only explicit profile grants can enable a write. */
export function resolveAutoMemoryPermission(
  persona: Pick<PersonaCard, "autoMemory" | "memoryPolicy" | "deleted">,
  globalEnabled = true,
  requestEnabled?: boolean
) {
  const current = persona.autoMemory?.enabled;
  const legacy = persona.memoryPolicy?.autoMemoryEnabled;
  const conflict = (current === true && legacy === false) || (current === false && legacy === true);
  const explicitlyDisabled = current === false || legacy === false;
  const needsConfirmation = !explicitlyDisabled && current !== true && legacy !== true;
  return {
    effectiveEnabled: !persona.deleted && globalEnabled === true && requestEnabled !== false && !explicitlyDisabled && !needsConfirmation,
    explicitlyDisabled,
    needsConfirmation,
    conflict
  };
}

export function memoryTitleKey(title: string): string {
  return title.trim().replace(/^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?\s+/, "").trim().toLowerCase();
}

export type PushPrivacyMode = "private" | "persona_only" | "preview";
export function pushPrivacyMode(value: unknown): PushPrivacyMode {
  return value === "preview" || value === "persona_only" ? value : "private";
}

export function buildPushPayload(
  mode: unknown,
  message: { title: string; body: string; url: string; personaId?: string; sessionId?: string; tag?: string }
) {
  const privacyMode = pushPrivacyMode(mode);
  if (privacyMode === "preview") return { ...message, privacyMode };
  return {
    privacyMode,
    title: privacyMode === "persona_only" ? message.title : "CloudSoul",
    body: "有一条新的陪伴消息。",
    url: "/"
  };
}

export type StageDirectionLevel = "none" | "concise" | "balanced" | "vivid";
export type ReplyCadence = "burst" | "single";
export type ReplyLength = "short" | "medium" | "free";
export type EmojiPolicy = "ban" | "minimal" | "allow";

export interface PersonaBehavior {
  stickerProbability?: number;
  voiceAutoMode?: "manual" | "always" | "probability" | "emotional";
  voiceAutoProbability?: number;
  stageDirectionLevel?: StageDirectionLevel;
  replyCadence?: ReplyCadence;
  replyLength?: ReplyLength;
  emojiPolicy?: EmojiPolicy;
  proactiveEnabled?: boolean;
  proactiveDailyCap?: number;
  cooldownMinutes?: number;
  quietHoursStart?: string;
  quietHoursEnd?: string;
}

// Sparse overrides: missing fields continue to track the global settings.
export function normalizePersonaBehaviors(input: unknown): Record<string, PersonaBehavior> {
  const result: Record<string, PersonaBehavior> = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return result;
  for (const [id, raw] of Object.entries(input)) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id) || !raw || typeof raw !== "object") continue;
    const b: PersonaBehavior = {};
    for (const key of ["stickerProbability", "voiceAutoProbability", "proactiveDailyCap", "cooldownMinutes"] as const) {
      const max = key === "proactiveDailyCap" ? 5 : key === "cooldownMinutes" ? 1440 : 100;
      if (Number.isFinite(raw[key])) b[key] = Math.max(0, Math.min(max, Math.round(raw[key])));
    }
    if (["manual", "always", "probability", "emotional"].includes(raw.voiceAutoMode)) b.voiceAutoMode = raw.voiceAutoMode;
    if (["none", "concise", "balanced", "vivid"].includes(raw.stageDirectionLevel)) b.stageDirectionLevel = raw.stageDirectionLevel;
    if (["burst", "single"].includes(raw.replyCadence)) b.replyCadence = raw.replyCadence;
    if (["short", "medium", "free"].includes(raw.replyLength)) b.replyLength = raw.replyLength;
    if (["ban", "minimal", "allow"].includes(raw.emojiPolicy)) b.emojiPolicy = raw.emojiPolicy;
    if (typeof raw.proactiveEnabled === "boolean") b.proactiveEnabled = raw.proactiveEnabled;
    for (const key of ["quietHoursStart", "quietHoursEnd"] as const) {
      if (typeof raw[key] === "string" && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(raw[key])) b[key] = raw[key];
    }
    if (Object.keys(b).length) result[id] = b;
  }
  return result;
}

export function selectPushTargets<T extends { personaId?: string; personaIds?: string[] }>(all: T[], personaId?: string) {
  return {
    targets: all.filter((s) => !!personaId && !!s.personaId && (Array.isArray(s.personaIds) ? s.personaIds.includes(s.personaId) && s.personaIds.includes(personaId) : s.personaId === personaId)),
    needsRebind: all.filter((s) => !s.personaId).length
  };
}

export const backgroundPurposes = [
  "proactive", "daily_status", "rolling_summary", "group_director", "group_summary", "social_evolution", "dreaming"
] as const;
export type BackgroundPurpose = typeof backgroundPurposes[number];
export interface BackgroundModelPolicy {
  enabled: boolean;
  allowedEndpointIds: Partial<Record<BackgroundPurpose, string[]>>;
  allowJournalContext: boolean;
  allowGroupContext: boolean;
  maxDailyCalls: number;
}

export function normalizeBackgroundPolicy(raw?: Partial<BackgroundModelPolicy>): BackgroundModelPolicy {
  const allowedEndpointIds: BackgroundModelPolicy["allowedEndpointIds"] = {};
  for (const purpose of backgroundPurposes) {
    const ids = raw?.allowedEndpointIds?.[purpose];
    if (Array.isArray(ids)) {
      allowedEndpointIds[purpose] = [...new Set(ids.filter((id) => typeof id === "string" && id.trim() && id.length <= 128))];
    }
  }
  return {
    enabled: raw?.enabled === true,
    allowedEndpointIds,
    allowJournalContext: raw?.allowJournalContext === true,
    allowGroupContext: raw?.allowGroupContext === true,
    maxDailyCalls: raw?.maxDailyCalls === undefined ? 50 :
      Number.isSafeInteger(raw.maxDailyCalls) ? Math.min(10000, Math.max(0, raw.maxDailyCalls)) : 0
  };
}

/** A delayed Gone response must not delete a refreshed or rebound subscription. */
export function sameSubscription(a: SubscriptionIdentity, b: SubscriptionIdentity) {
  return a.id === b.id && a.endpoint === b.endpoint && a.personaId === b.personaId &&
    JSON.stringify(a.personaIds) === JSON.stringify(b.personaIds) &&
    a.updatedAt === b.updatedAt && a.keys?.p256dh === b.keys?.p256dh && a.keys?.auth === b.keys?.auth;
}
interface SubscriptionIdentity {
  id: string;
  endpoint: string;
  personaId?: string;
  personaIds?: string[];
  updatedAt?: string;
  keys: { p256dh: string; auth: string };
}
