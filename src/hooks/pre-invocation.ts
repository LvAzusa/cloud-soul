import fs from "node:fs";
import os from "node:os";
import path from "node:path";

interface PreInvocationInput {
  conversationId?: string;
  invocationNum?: number;
  initialNumSteps?: number;
  workspacePaths?: string[];
  cwd?: string;
  artifactDirectoryPath?: string;
}

interface AnchorState {
  conversations: Record<string, { lastInjectedStep: number; updatedAt: string }>;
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
      entries.sort((a, b) => b[1].updatedAt.localeCompare(a[1].updatedAt));
      state.conversations = Object.fromEntries(entries.slice(0, 50));
    }
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), "utf8");
  } catch {
    // Best-effort state persistence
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

  // Zero-dependency fast exit before importing SQLite / VaultStore
  if ((input.invocationNum ?? 0) !== 0) {
    process.stdout.write("{}\n");
    return;
  }
  const steps = input.initialNumSteps ?? 0;
  if (steps < MIN_STEPS_FOR_REINFORCE) {
    process.stdout.write("{}\n");
    return;
  }

  const convId = input.conversationId || "default";
  const statePath = getStateFilePath(input.artifactDirectoryPath);
  const state = loadAnchorState(statePath);
  const prevStep = state.conversations[convId]?.lastInjectedStep ?? 0;
  if (prevStep > 0 && steps - prevStep < STEP_INTERVAL) {
    process.stdout.write("{}\n");
    return;
  }

  // Lazy-import VaultStore only when actually injecting an identity anchor
  const { VaultStore } = await import("../storage/vault-store.js");
  const store = new VaultStore();
  try {
    const workspacePath = input.workspacePaths?.[0] || input.cwd;
    const anchor = store.buildIdentityAnchor(workspacePath);
    if (!anchor) {
      process.stdout.write("{}\n");
      return;
    }

    state.conversations[convId] = {
      lastInjectedStep: steps,
      updatedAt: new Date().toISOString()
    };
    saveAnchorState(statePath, state);

    process.stdout.write(
      JSON.stringify({
        injectSteps: [
          {
            systemMessage: {
              systemMessage: anchor
            }
          }
        ],
        terminationBehavior: ""
      }) + "\n"
    );
  } finally {
    store.close();
  }
}

main().catch(() => {
  process.stdout.write("{}\n");
});
