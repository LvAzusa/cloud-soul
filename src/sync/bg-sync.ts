import { VaultStore } from "../storage/vault-store.js";
import { CloudSyncEngine } from "./sync-engine.js";

async function main(): Promise<void> {
  const store = new VaultStore();
  try {
    const cfg = store.getConfig();
    if (!cfg.s3) return;
    await CloudSyncEngine.fromStore(store).syncAll();
  } catch {
    // Error is persisted to sync-state.json by syncAll
  } finally {
    store.close();
  }
}

main().catch(() => {});
