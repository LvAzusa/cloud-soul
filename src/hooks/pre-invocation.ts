import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeWorkspacePath, resolveDataDir } from "../storage/paths.js";

interface PreInvocationInput {
  conversationId?: string;
  invocationNum?: number;
  initialNumSteps?: number;
  workspacePaths?: string[];
  cwd?: string;
  artifactDirectoryPath?: string;
}

interface ConversationAnchorState {
  lastInjectedStep?: number;
  notifiedHandoffId?: string;
  updatedAt: string;
}

interface AnchorState {
  conversations: Record<string, ConversationAnchorState>;
}

interface LocalConfigLike {
  activePersonaId?: string | null;
  workspaceBindings?: Record<string, string | null>;
}

interface HandoffLike {
  id?: string;
  deviceName?: string;
  sourceSessionId?: string;
  sourceSessionTitle?: string;
  summary?: string;
  nextSteps?: string[];
  status?: string;
  updatedAt?: string;
}

const MIN_STEPS_FOR_REINFORCE = 16;
const STEP_INTERVAL = 14;

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function getStateFilePath(artifactDir?: string): string {
  const baseDir = artifactDir
    ? path.join(artifactDir, "scratch")
    : path.join(os.tmpdir(), "cloud-soul-hooks");
  fs.mkdirSync(baseDir, { recursive: true });
  return path.join(baseDir, ".cloud_soul_anchor_state.json");
}

function loadAnchorState(filePath: string): AnchorState {
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<AnchorState>;
      return { conversations: parsed.conversations ?? {} };
    }
  } catch {
    // Ignore corrupt state file
  }
  return { conversations: {} };
}

function saveAnchorState(filePath: string, state: AnchorState): void {
  try {
    const entries = Object.entries(state.conversations);
    if (entries.length > 50) {
      entries.sort((a, b) => (b[1].updatedAt || "").localeCompare(a[1].updatedAt || ""));
      state.conversations = Object.fromEntries(entries.slice(0, 50));
    }
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), "utf8");
  } catch {
    // Best-effort state persistence
  }
}

/** Pure `fs.readFileSync` JSON read — never opens SQLite. */
function readJsonFileSync<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function resolveFastPathPersonaId(config: LocalConfigLike, workspacePath?: string): string | null {
  if (workspacePath) {
    const key = normalizeWorkspacePath(workspacePath);
    const bindings = config.workspaceBindings ?? {};
    if (Object.prototype.hasOwnProperty.call(bindings, key)) {
      // An explicit null binding disables the persona for this workspace.
      return bindings[key] ?? null;
    }
  }
  return config.activePersonaId ?? null;
}

/**
 * Lightweight handoff read: pure fs, no VaultStore / SQLite import. Mirrors
 * `vault/personas/<personaId>/handoff.json` and keeps a read-only fallback for
 * the legacy v1 `vault/handoffs/<personaId>.json` location.
 */
function readActiveHandoff(personaId: string): HandoffLike | null {
  if (!personaId || !/^[A-Za-z0-9._-]+$/.test(personaId) || personaId.includes("..")) return null;
  const rootDir = resolveDataDir();
  const candidates = [
    path.join(rootDir, "vault", "personas", personaId, "handoff.json"),
    path.join(rootDir, "vault", "handoffs", `${personaId}.json`)
  ];
  for (const candidate of candidates) {
    const handoff = readJsonFileSync<HandoffLike>(candidate);
    if (handoff && typeof handoff.id === "string" && handoff.id && typeof handoff.summary === "string") {
      return handoff;
    }
  }
  return null;
}

function buildHandoffNotice(handoff: HandoffLike): string {
  const sourceTitle = handoff.sourceSessionTitle?.trim() || "另一会话";
  const deviceName = handoff.deviceName?.trim() || "another device";
  return [
    `[CloudSoul Handoff Notice] An active handoff snapshot (\`${handoff.id}\`) arrived from ${deviceName} (${sourceTitle}).`,
    "Ask the user briefly whether to absorb it into the current conversation.",
    "Use `handoff_get` to review the snapshot and, after the user accepts it, you may optionally call `handoff_complete` to mark it completed.",
    'If the user chooses "No", do NOT complete it — remind them they can still review it or mark it completed anytime in the Handoff panel.'
  ].join(" ");
}

function recordActiveConversationPointer(input: PreInvocationInput): void {
  if (!input.conversationId || !input.artifactDirectoryPath) return;
  try {
    const rootDir = resolveDataDir();
    fs.mkdirSync(rootDir, { recursive: true });
    const workspacePath = input.workspacePaths?.[0] || input.cwd;
    const payload = {
      conversationId: String(input.conversationId),
      artifactDirectoryPath: path.resolve(String(input.artifactDirectoryPath)),
      ...(workspacePath ? { workspacePath } : {}),
      updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(
      path.join(rootDir, "active-conversation.json"),
      JSON.stringify(payload, null, 2) + "\n",
      "utf8"
    );
  } catch {
    // Best-effort pointer persistence; never block hook execution.
  }
}

async function main(): Promise<void> {
  let input: PreInvocationInput = {};
  try {
    const raw = (await readStdin()).trim();
    if (raw) input = JSON.parse(raw) as PreInvocationInput;
  } catch {
    process.stdout.write("{}\n");
    return;
  }

  // Always refresh active conversation pointer on turn entry so the desktop Console's
  // 1-click AI handoff summarize knows which Antigravity dialog is currently open.
  if ((input.invocationNum ?? 0) === 0) {
    recordActiveConversationPointer(input);
  }

  // Only the first invocation of a turn can inject anything.
  if ((input.invocationNum ?? 0) !== 0) {
    process.stdout.write("{}\n");
    return;
  }
  // Brand-new conversations were already seeded by the SessionStart hook; this hook
  // covers existing conversations (>= 4 steps) and later handoffs in any conversation.
  const steps = input.initialNumSteps ?? 0;
  if (steps <= 0) {
    process.stdout.write("{}\n");
    return;
  }

  const convId = input.conversationId || "default";
  const workspacePath = input.workspacePaths?.[0] || input.cwd;
  const statePath = getStateFilePath(input.artifactDirectoryPath);
  const state = loadAnchorState(statePath);
  const current = state.conversations[convId];

  // --- Existing-conversation handoff notice: pure fs fast path, zero SQLite. ---
  const config = readJsonFileSync<LocalConfigLike>(path.join(resolveDataDir(), "config.json")) ?? {};
  const personaId = resolveFastPathPersonaId(config, workspacePath);
  const handoff = personaId ? readActiveHandoff(personaId) : null;

  // SessionStart already injected the active handoff into a brand-new conversation.
  // On Turn 1 (`!current && steps <= 3`) silently baseline it instead of asking the
  // user whether to absorb it, then exit cleanly. A later NEW handoff id in this
  // conversation still emits the notice below (the entry now exists).
  if (!current && steps <= 3) {
    if (handoff && (handoff.status ?? "active") === "active" && handoff.id) {
      state.conversations[convId] = {
        notifiedHandoffId: handoff.id,
        updatedAt: new Date().toISOString()
      };
      saveAnchorState(statePath, state);
    }
    process.stdout.write("{}\n");
    return;
  }

  const shouldNotify =
    Boolean(handoff) &&
    (handoff?.status ?? "active") === "active" &&
    handoff?.sourceSessionId !== convId &&
    current?.notifiedHandoffId !== handoff?.id;
  const notice = shouldNotify && handoff ? buildHandoffNotice(handoff) : "";

  // --- Identity anchor reinforcement, only when actually due. ---
  const prevStep = current?.lastInjectedStep ?? 0;
  const anchorDue =
    steps >= MIN_STEPS_FOR_REINFORCE && !(prevStep > 0 && steps - prevStep < STEP_INTERVAL);

  let anchor = "";
  if (anchorDue) {
    // Lazy-import VaultStore only when actually injecting an identity anchor.
    const { VaultStore } = await import("../storage/vault-store.js");
    const store = new VaultStore();
    try {
      anchor = store.buildIdentityAnchor(workspacePath) ?? "";
    } finally {
      store.close();
    }
  }

  if (!notice && !anchor) {
    process.stdout.write("{}\n");
    return;
  }

  // Merge cleanly with any existing entry so `lastInjectedStep` and
  // `notifiedHandoffId` never clobber each other.
  const nextEntry: ConversationAnchorState = {
    ...(current ?? { updatedAt: new Date().toISOString() }),
    updatedAt: new Date().toISOString()
  };
  if (notice && handoff?.id) nextEntry.notifiedHandoffId = handoff.id;
  if (anchor) nextEntry.lastInjectedStep = steps;
  state.conversations[convId] = nextEntry;
  saveAnchorState(statePath, state);

  const systemMessage = [notice, anchor].filter(Boolean).join("\n\n");
  process.stdout.write(
    JSON.stringify({
      injectSteps: [
        {
          systemMessage: {
            systemMessage
          }
        }
      ],
      terminationBehavior: ""
    }) + "\n"
  );
}

main().catch(() => {
  process.stdout.write("{}\n");
});
