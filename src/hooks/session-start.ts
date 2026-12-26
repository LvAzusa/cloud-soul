import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveDataDir } from "../storage/paths.js";
import { VaultStore } from "../storage/vault-store.js";

interface SessionStartInput {
  conversationId?: string;
  artifactDirectoryPath?: string;
  workspacePaths?: string[];
  cwd?: string;
}

const FRESH_SYNC_WINDOW_MS = 120_000; // Skip background sync if synced within last 2 minutes

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function triggerDetachedSyncIfStale(store: VaultStore): void {
  const cfg = store.getConfig();
  if (!cfg.s3 || !cfg.autoSyncOnStart) return;

  const state = store.getSyncState();
  if (state.lastSyncAt) {
    const ageMs = Date.now() - new Date(state.lastSyncAt).getTime();
    if (ageMs >= 0 && ageMs < FRESH_SYNC_WINDOW_MS) {
      return;
    }
  }

  try {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const workerPath = path.resolve(__dirname, "../sync/bg-sync.js");
    const child = spawn(process.execPath, [workerPath], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: process.env
    });
    child.unref();
  } catch {
    // Never block session start
  }
}

async function main(): Promise<void> {
  let input: SessionStartInput = {};
  try {
    const raw = (await readStdin()).trim();
    if (raw) {
      input = JSON.parse(raw) as SessionStartInput;
    }
  } catch {
    // Ignore malformed stdin and fail open
  }

  if (input.conversationId && input.artifactDirectoryPath) {
    try {
      const rootDir = resolveDataDir();
      fs.mkdirSync(rootDir, { recursive: true });
      const wp = input.workspacePaths?.[0] || input.cwd;
      fs.writeFileSync(
        path.join(rootDir, "active-conversation.json"),
        JSON.stringify(
          {
            conversationId: String(input.conversationId),
            artifactDirectoryPath: path.resolve(String(input.artifactDirectoryPath)),
            ...(wp ? { workspacePath: wp } : {}),
            updatedAt: new Date().toISOString()
          },
          null,
          2
        ) + "\n",
        "utf8"
      );
    } catch {
      // Best-effort pointer write.
    }
  }

  const store = new VaultStore();
  try {
    const workspacePath = input.workspacePaths?.[0] || input.cwd;
    if (input.workspacePaths?.length || input.cwd) {
      store.recordRecentWorkspaces([...(input.workspacePaths ?? []), ...(input.cwd ? [input.cwd] : [])]);
    }

    // Stale-while-revalidate: serve local cache immediately (~10ms), refresh in background if stale
    triggerDetachedSyncIfStale(store);

    const context = store.buildSessionContext(workspacePath);
    if (!context) {
      process.stdout.write("{}\n");
      return;
    }

    const output = {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: context
          }
        }
      ]
    };
    process.stdout.write(JSON.stringify(output) + "\n");
  } finally {
    store.close();
  }
}

main().catch(() => {
  process.stdout.write("{}\n");
});
