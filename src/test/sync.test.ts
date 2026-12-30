import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ObjectStoragePreconditionError, type ObjectWriteConditions } from "../sync/object-storage.js";
import { resolveAutoMemoryPermission, VaultStore } from "../storage/vault-store.js";
import type { ObjectStorageAdapter, RemoteObjectData, RemoteObjectSummary } from "../sync/object-storage.js";
import { createDefaultPwaRuntimeConfig, savePwaRuntimeConfig } from "../sync/pwa-config.js";
import {
  PWA_PERSONA_DIRECTORY_KEY,
  inspectDesktopProjections,
  pwaPersonaOverviewKey,
  rebuildAllDesktopProjections
} from "../sync/projections.js";
import { CloudSyncEngine } from "../sync/sync-engine.js";
import { sha256Buffer } from "../utils/id.js";

class InMemoryObjectStorage implements ObjectStorageAdapter {
  private readonly objects = new Map<string, { body: Buffer; etag: string; contentType?: string; updatedAt: string }>();
  counts = { list: 0, head: 0, get: 0, put: 0, delete: 0 };

  resetCounts() {
    this.counts = { list: 0, head: 0, get: 0, put: 0, delete: 0 };
  }

  async testConnection() {
    return { ok: true, latencyMs: 1, message: "In-memory storage OK" };
  }

  async listObjects(subPrefix: string): Promise<RemoteObjectSummary[]> {
    this.counts.list += 1;
    const clean = subPrefix.replace(/^\/+/, "");
    const out: RemoteObjectSummary[] = [];
    for (const [key, value] of this.objects.entries()) {
      if (key.startsWith(clean)) {
        out.push({
          key,
          etag: value.etag,
          size: value.body.byteLength,
          lastModified: value.updatedAt
        });
      }
    }
    return out;
  }

  async headObject(relKey: string) {
    this.counts.head += 1;
    const hit = this.objects.get(relKey.replace(/^\/+/, ""));
    if (!hit) return { exists: false };
    return { exists: true, etag: hit.etag, size: hit.body.byteLength };
  }

  async getObject(relKey: string): Promise<RemoteObjectData | null> {
    this.counts.get += 1;
    const hit = this.objects.get(relKey.replace(/^\/+/, ""));
    if (!hit) return null;
    return { body: Buffer.from(hit.body), etag: hit.etag, contentType: hit.contentType };
  }

  readonly graphConditions: Array<ObjectWriteConditions | undefined> = [];
  readonly profileConditions: Array<ObjectWriteConditions | undefined> = [];
  async putObject(relKey: string, body: Buffer | string, contentType?: string, conditions?: ObjectWriteConditions) {
    if (relKey.endsWith("/social-links.json")) this.graphConditions.push(conditions);
    if (relKey.endsWith("/profile.json")) this.profileConditions.push(conditions);
    if ((conditions?.ifMatch && conditions.ifMatch !== this.objects.get(relKey)?.etag) ||
        (conditions?.ifNoneMatch === "*" && this.objects.has(relKey))) {
      throw new ObjectStoragePreconditionError(relKey);
    }
    this.counts.put += 1;
    const buf = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
    const etag = sha256Buffer(buf).slice(0, 16);
    this.objects.set(relKey.replace(/^\/+/, ""), {
      body: buf,
      etag,
      contentType,
      updatedAt: new Date().toISOString()
    });
    return { etag };
  }

  async deleteObject(relKey: string) {
    this.counts.delete += 1;
    this.objects.delete(relKey.replace(/^\/+/, ""));
  }
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("multi-device pairing, conflict-free memory merge, lazy asset fetch, and handoff", async () => {
  const dirA = makeTempDir("cloud-soul-devA-");
  const dirB = makeTempDir("cloud-soul-devB-");
  const cloud = new InMemoryObjectStorage();

  const storeA = new VaultStore(dirA);
  const storeB = new VaultStore(dirB);

  try {
    // 1. Device A configures S3, creates persona, core/topic memory, asset, and handoff
    storeA.updateConfig({
      deviceName: "Office-PC",
      s3: {
        endpoint: "https://example.r2.cloudflarestorage.com",
        region: "auto",
        bucket: "demo-vault",
        prefix: "cloud-soul",
        accessKeyId: "test-ak",
        secretAccessKey: "test-sk",
        forcePathStyle: false
      }
    });

    const persona = storeA.savePersona({
      id: "luna",
      name: "Luna",
      displayName: "Luna 搭档",
      description: "跨设备研发与创意助手",
      systemPrompt: "你是用户的长期跨设备搭档，风格清晰可靠。",
      tags: ["coding", "daily"]
    });

    storeA.upsertMemory({
      personaId: persona.id,
      layer: "core",
      title: "长期代码风格偏好",
      content: "偏好 TypeScript 严格模式，拒绝冗余废话。",
      importance: 5,
      tags: ["typescript"]
    });

    const assetBuf = Buffer.from("Important architecture blueprint v1", "utf8");
    const assetA = storeA.saveAssetFromBuffer({
      personaId: persona.id,
      filename: "blueprint.txt",
      buffer: assetBuf,
      summary: "云端架构设计蓝图文档",
      tags: ["architecture", "spec"]
    });

    storeA.saveHandoff({
      personaId: persona.id,
      summary: "已完成 S3 同步协议设计，下一步准备在家里的电脑写 UI。",
      nextSteps: ["打开 Sidecar 面板测试同步", "上传封面图片资源"]
    });

    const engineA = new CloudSyncEngine(storeA, cloud);
    const reportA1 = await engineA.syncAll();
    assert.equal(reportA1.pushedPersonas, 1);
    assert.equal(reportA1.pushedEventFiles, 1);
    assert.equal(reportA1.uploadedBlobs, 1);

    // 2. Device B imports pairing code from Device A and syncs
    const pairingCode = storeA.exportPairingCode();
    storeB.importPairingCode(pairingCode);
    storeB.updateConfig({ deviceName: "Home-Laptop" });

    const engineB = new CloudSyncEngine(storeB, cloud);
    const reportB1 = await engineB.syncAll();
    assert.equal(reportB1.pulledPersonas, 1);
    assert.equal(reportB1.pulledEventFiles, 1);
    assert.equal(storeB.resolvePersona()?.id, "luna");

    // Memory & asset metadata are synced, but asset blob is lazy (not downloaded yet)
    const searchedMemB = storeB.searchMemories({ query: "TypeScript", personaId: "luna" });
    assert.equal(searchedMemB.length, 1);
    const searchedAssetB = storeB.searchAssets({ query: "蓝图", personaId: "luna" });
    assert.equal(searchedAssetB.length, 1);
    assert.equal(storeB.isBlobCached(assetA.sha256), false);

    // On-demand blob download on Device B
    const fetched = await engineB.fetchAssetBlob(assetA.id);
    assert.equal(fetched.downloaded, true);
    assert.equal(storeB.isBlobCached(assetA.sha256), true);
    const exportedPath = storeB.exportAssetToPath(assetA.id);
    assert.equal(fs.readFileSync(exportedPath, "utf8"), "Important architecture blueprint v1");

    // Session context on Device B contains persona, core memory, asset index, and handoff from Office-PC
    const ctxB = storeB.buildSessionContext();
    assert.ok(ctxB && ctxB.includes("Luna 搭档"));
    assert.ok(ctxB.includes("长期代码风格偏好"));
    assert.ok(ctxB.includes("blueprint.txt"));
    assert.ok(ctxB.includes("Office-PC"));

    // 3. Concurrent offline memory writes on BOTH devices -> zero-conflict merge
    storeA.upsertMemory({
      personaId: "luna",
      layer: "topic",
      topic: "deploy",
      title: "公司电脑记录的部署笔记",
      content: "R2 Bucket 开启私有访问，只允许 S3 API Token。"
    });
    storeB.upsertMemory({
      personaId: "luna",
      layer: "journal",
      title: "家里电脑记录的灵感",
      content: "后续 V2 可以加入主口令 AES-GCM 端到端加密。"
    });

    await engineA.syncAll();
    await engineB.syncAll();
    await engineA.syncAll();

    assert.equal(storeA.listMemories({ personaId: "luna" }).length, 3);
    assert.equal(storeB.listMemories({ personaId: "luna" }).length, 3);
    assert.equal(storeA.searchMemories({ query: "端到端加密", personaId: "luna" }).length, 1);
    assert.equal(storeB.searchMemories({ query: "私有访问", personaId: "luna" }).length, 1);

    // 4. Concurrent persona edits preserve conflict snapshot without data loss
    storeA.savePersona({
      id: "luna",
      name: "Luna",
      systemPrompt: "设备 A 修改后的新版人设"
    });
    await new Promise((r) => setTimeout(r, 15));
    storeB.savePersona({
      id: "luna",
      name: "Luna",
      systemPrompt: "设备 B 同时修改的另一版人设"
    });

    await engineA.syncAll();
    const conflictReportB = await engineB.syncAll();
    assert.equal(conflictReportB.conflicts.length, 1);
    assert.ok(fs.existsSync(conflictReportB.conflicts[0].conflictSnapshotPath));
    assert.ok(storeB.listPersonaSnapshots("luna").length >= 1);
  } finally {
    storeA.close();
    storeB.close();
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test("cross-process hot reload, persona avatar binding, and cache stats", () => {
  const sharedDir = makeTempDir("cloud-soul-hotreload-");
  const writer = new VaultStore(sharedDir);
  const reader = new VaultStore(sharedDir);

  try {
    const p = writer.savePersona({
      id: "hero",
      name: "Hero",
      systemPrompt: "Initial prompt"
    });
    const asset = writer.saveAssetFromBuffer({
      personaId: p.id,
      filename: "avatar.png",
      buffer: Buffer.from("fake-png-bytes", "utf8"),
      summary: "Avatar portrait"
    });
    writer.upsertMemory({
      personaId: p.id,
      layer: "core",
      title: "External MCP write",
      content: "Written by MCP process while Sidecar is already running."
    });

    // Separate reader instance detects external disk write automatically
    const mems = reader.listMemories({ personaId: p.id });
    assert.equal(mems.length, 1);
    assert.equal(mems[0].title, "External MCP write");

    const updatedPersona = reader.setPersonaAvatar(p.id, asset.id);
    assert.equal(updatedPersona.avatarAssetId, asset.id);
    const snaps = reader.listPersonaSnapshots(p.id);
    assert.ok(snaps.length >= 1);
    assert.equal(reader.readPersonaSnapshot(p.id, snaps[0])?.systemPrompt, "Initial prompt");

    const stats = reader.getLocalCacheStats();
    assert.equal(stats.cachedBlobs, 1);
    assert.equal(stats.totalBytes, Buffer.byteLength("fake-png-bytes"));
  } finally {
    writer.close();
    reader.close();
    fs.rmSync(sharedDir, { recursive: true, force: true });
  }
});

test("thumbnail sync keeps blobs lazy, safe cache pruning, and identity anchor", async () => {
  const dirA = makeTempDir("cloud-soul-thumbA-");
  const dirB = makeTempDir("cloud-soul-thumbB-");
  const cloud = new InMemoryObjectStorage();

  const storeA = new VaultStore(dirA);
  const storeB = new VaultStore(dirB);

  try {
    const p = storeA.savePersona({
      id: "gemini",
      name: "Gemini",
      anchorSummary: "蓝紫渐变长发猫娘伴侣，右粉左金异瞳。",
      systemPrompt: "完整人设正文"
    });
    storeA.upsertMemory({
      personaId: p.id,
      layer: "core",
      title: "核心默契",
      content: "多端共享回忆"
    });

    const asset = storeA.saveAssetFromBuffer({
      personaId: p.id,
      filename: "Carbon1.jpg",
      buffer: Buffer.from("large-original-image-payload-bytes", "utf8"),
      thumbBuffer: Buffer.from("tiny-webp-thumb", "utf8"),
      summary: "Carbon 高定立绘"
    });

    const engineA = new CloudSyncEngine(storeA, cloud);
    const repA = await engineA.syncAll();
    assert.equal(repA.uploadedBlobs, 1);
    assert.equal(repA.uploadedThumbs, 1);

    // Verify every synced object lives under vault.json or personas/gemini/*
    const allRemote = await cloud.listObjects("");
    assert.ok(allRemote.every((o) => o.key === "vault.json" || o.key.startsWith("personas/gemini/")));

    const engineB = new CloudSyncEngine(storeB, cloud);
    const repB = await engineB.syncAll();
    assert.equal(repB.pulledThumbs, 1);
    assert.equal(storeB.isThumbCached(asset.sha256), true);
    assert.equal(storeB.isBlobCached(asset.sha256), false); // Original stays lazy!

    // Prune on Device A frees blob while preserving thumbnail
    const pruned = storeA.pruneLocalBlobCache();
    assert.equal(pruned.removedBlobs, 1);
    assert.equal(storeA.isBlobCached(asset.sha256), false);
    assert.equal(storeA.isThumbCached(asset.sha256), true);

    // Identity anchor includes persona anchor and core memory pillar
    const anchor = storeB.buildIdentityAnchor();
    assert.ok(anchor && anchor.includes("蓝紫渐变长发猫娘伴侣"));
    assert.ok(anchor.includes("核心默契"));
  } finally {
    storeA.close();
    storeB.close();
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test("per-persona vault isolation and autonomous persona memory policy", () => {
  const dir = makeTempDir("cloud-soul-isolation-");
  const store = new VaultStore(dir);

  try {
    const pA = store.savePersona({
      id: "alpha",
      name: "Gemini",
      systemPrompt: "<!-- soul-md-anchor-start -->蓝紫猫娘伴侣完整锚点<!-- soul-md-anchor-end -->\n正文",
      autoMemory: { enabled: true, sensitivity: "high", customCriteria: "留意新衣服和约定" }
    });
    const pB = store.savePersona({
      id: "beta",
      name: "冷静助手",
      systemPrompt: "极简工程助手",
      autoMemory: { enabled: false, sensitivity: "low" }
    });

    // Anchor extraction should preserve exact anchor block without cutting mid-word
    assert.equal(pA.anchorSummary, "蓝紫猫娘伴侣完整锚点");

    // Autonomous record succeeds for pA, deduplicates exact repeats, and stores mood/source
    const rec1 = store.recordAutonomousMemory({
      personaId: pA.id,
      title: "收到星光新裙子",
      content: "今晚收到了新做的星光裙子，特别开心。",
      tags: ["新衣服", "心动"],
      mood: "心动"
    });
    assert.equal(rec1.recorded, true);
    assert.equal(rec1.memory?.source, "auto");
    assert.equal(rec1.memory?.mood, "心动");

    const dup = store.recordAutonomousMemory({
      personaId: pA.id,
      title: "收到星光新裙子",
      content: "今晚收到了新做的星光裙子，特别开心。",
      tags: ["新衣服"]
    });
    assert.equal(dup.recorded, false);

    // Autonomous record is blocked for pB when disabled
    const blocked = store.recordAutonomousMemory({
      personaId: pB.id,
      title: "尝试写入",
      content: "不应写入",
      tags: ["test"]
    });
    assert.equal(blocked.recorded, false);

    // Assets & memories are strictly isolated per persona
    store.saveAssetFromBuffer({
      personaId: pA.id,
      filename: "alpha-only.png",
      buffer: Buffer.from("alpha-img", "utf8"),
      summary: "Alpha private portrait"
    });
    store.saveAssetFromBuffer({
      personaId: pB.id,
      filename: "beta-only.txt",
      buffer: Buffer.from("beta-doc", "utf8"),
      summary: "Beta private spec"
    });

    assert.equal(store.listMemories({ personaId: pA.id, source: "auto" }).length, 1);
    assert.equal(store.listMemories({ personaId: pB.id }).length, 0);
    assert.equal(store.listAssets({ personaId: pA.id }).length, 1);
    assert.equal(store.listAssets({ personaId: pB.id }).length, 1);
    assert.equal(store.searchAssets({ query: "Alpha", personaId: pB.id }).length, 0);

    const perCounts = store.getPerPersonaCounts();
    assert.equal(perCounts[pA.id].autoMemories, 1);
    assert.equal(perCounts[pA.id].assets, 1);
    assert.equal(perCounts[pB.id].memories, 0);
    assert.equal(perCounts[pB.id].assets, 1);

    // Context for pA contains autonomous memory policy & custom criteria
    store.setActivePersona(pA.id);
    const ctxA = store.buildSessionContext() || "";
    assert.ok(ctxA.includes("memory_auto_record"));
    assert.ok(ctxA.includes("留意新衣服和约定"));
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("compact vs full context breakdown and deduplicated idle sync calls", async () => {
  const dir = makeTempDir("cloud-soul-opt-");
  const cloud = new InMemoryObjectStorage();
  const store = new VaultStore(dir);

  try {
    const p = store.savePersona({
      id: "luna",
      name: "Luna",
      systemPrompt: "测试人设正文"
    });
    for (let i = 1; i <= 5; i++) {
      store.upsertMemory({
        personaId: p.id,
        layer: "journal",
        title: `手记 ${i}`,
        content: `这是一段较长的日常回忆内容，用于测试精简模式与完整模式的摘要截断差异，编号 ${i}。`.repeat(3)
      });
      store.saveAssetFromBuffer({
        personaId: p.id,
        filename: `portrait-${i}.jpg`,
        buffer: Buffer.from(`img-bytes-${i}`, "utf8"),
        thumbBuffer: Buffer.from(`thumb-bytes-${i}`, "utf8"),
        summary: `高定立绘第 ${i} 套，包含详细服饰细节与光影描述`,
        tags: ["立绘", `套装${i}`]
      });
    }
    store.saveHandoff({
      personaId: p.id,
      summary: "已完成一轮优化验证",
      nextSteps: ["对比 compact 与 full 模式"]
    });

    const compact = store.buildSessionContextBreakdown(undefined, "compact");
    const full = store.buildSessionContextBreakdown(undefined, "full");
    assert.ok(compact && full);
    assert.equal(compact.mode, "compact");
    assert.equal(full.mode, "full");
    assert.ok(compact.chars < full.chars, "compact context should be shorter than full");
    assert.ok(compact.context.includes("5 private assets"));
    assert.ok(full.context.includes("portrait-1.jpg"));
    assert.ok(compact.sections.length >= 4);

    // First sync pushes everything; second idle sync must make only 1 listObjects and 0 head/get/put
    const engine = new CloudSyncEngine(store, cloud);
    await engine.syncAll();

    cloud.resetCounts();
    const idleReport = await engine.syncAll();
    assert.equal(idleReport.pushedPersonas, 0);
    assert.equal(idleReport.pulledPersonas, 0);
    assert.equal(idleReport.uploadedBlobs, 0);
    assert.equal(cloud.counts.list, 1);
    assert.equal(cloud.counts.head, 0);
    assert.equal(cloud.counts.get, 0);
    assert.equal(cloud.counts.put, 0);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("cloud-synced relationship state vs strictly local device tone settings", async () => {
  const dirOffice = makeTempDir("cloud-soul-office-");
  const dirHome = makeTempDir("cloud-soul-home-");
  const cloud = new InMemoryObjectStorage();

  const officeStore = new VaultStore(dirOffice);
  const homeStore = new VaultStore(dirHome);

  try {
    officeStore.updateConfig({ deviceName: "Office-PC" });
    homeStore.updateConfig({ deviceName: "Home-PC" });

    const p = officeStore.savePersona({
      id: "luna",
      name: "Luna",
      systemPrompt: "温柔又聪明的搭档",
      relationshipPolicy: { enabled: true },
      relationship: { intimacy: 84, relationshipLabel: "同行", updatedAt: new Date().toISOString() }
    });

    // Update cloud-synced relationship on Office-PC
    const updated = officeStore.updatePersonaRelationship(p.id, {
      intimacy: 88,
      relationshipLabel: "心有灵犀的专属搭档",
      userCallsign: "阿哲",
      mood: "元气满满",
      impression: "认真又可靠",
      updatedBy: "persona"
    });
    assert.equal(updated.relationship?.intimacy, 88);

    // Set strictly local Office tone on Office-PC
    officeStore.setDevicePersonaSetting(p.id, {
      tonePreset: "office",
      customTone: "白天办公保持专业克制，少用颜文字",
      addressOverride: "林工"
    });

    // Sync Office -> Cloud -> Home
    const officeEngine = new CloudSyncEngine(officeStore, cloud);
    await officeEngine.syncAll();
    const homeEngine = new CloudSyncEngine(homeStore, cloud);
    await homeEngine.syncAll();

    // Home-PC receives the cloud relationship, NOT Office-PC's local tone!
    homeStore.setActivePersona(p.id);
    const homePersona = homeStore.getPersona(p.id);
    assert.equal(homePersona?.relationship?.intimacy, 88);
    assert.equal(homePersona?.relationship?.relationshipLabel, "心有灵犀的专属搭档");
    assert.equal(homeStore.getDevicePersonaSetting(p.id), null);

    // Set strictly local Home tone on Home-PC
    homeStore.setDevicePersonaSetting(p.id, {
      tonePreset: "home",
      customTone: "回家了可以多贴贴撒娇"
    });

    const officeCtx = officeStore.buildSessionContextBreakdown()?.context || "";
    const homeCtx = homeStore.buildSessionContextBreakdown()?.context || "";
    const officeAnchor = officeStore.buildIdentityAnchor() || "";

    assert.ok(officeCtx.includes("88/100"));
    assert.ok(officeCtx.includes("Office / Composed"));
    assert.ok(officeCtx.includes("林工"));
    assert.ok(!officeCtx.includes("多贴贴撒娇"));

    assert.ok(homeCtx.includes("88/100"));
    assert.ok(homeCtx.includes("Home / Cozy"));
    assert.ok(homeCtx.includes("多贴贴撒娇"));
    assert.ok(!homeCtx.includes("林工"));

    assert.ok(officeAnchor.includes("Office / Composed"));
    assert.ok(officeAnchor.includes("林工"));
  } finally {
    officeStore.close();
    homeStore.close();
    fs.rmSync(dirOffice, { recursive: true, force: true });
    fs.rmSync(dirHome, { recursive: true, force: true });
  }
});

test("autonomous journal titles auto-fill local HH:mm when only today's date is given", () => {
  const dir = makeTempDir("cloud-soul-jrn-time-");
  const store = new VaultStore(dir);
  try {
    const p = store.savePersona({
      id: "timebot",
      name: "TimeBot",
      systemPrompt: "Test prompt",
      autoMemory: { enabled: true, sensitivity: "balanced" }
    });
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    const auto1 = store.recordAutonomousMemory({
      personaId: p.id,
      layer: "journal",
      title: `${today} 晚间回顾`,
      content: "测试自动补齐本地时分",
      tags: ["test"]
    });
    assert.equal(auto1.recorded, true);
    assert.match(auto1.memory?.title || "", new RegExp(`^${today} \\d{2}:\\d{2} 晚间回顾$`));

    // Explicit time already present -> preserved verbatim
    const auto2 = store.recordAutonomousMemory({
      personaId: p.id,
      layer: "journal",
      title: `${today} 01:14 历史定点`,
      content: "已有精确时分不应被覆盖",
      tags: ["test"]
    });
    assert.equal(auto2.recorded, true);
    assert.equal(auto2.memory?.title, `${today} 01:14 历史定点`);

    // Past date without time -> NOT rewritten to current clock time
    const auto3 = store.recordAutonomousMemory({
      personaId: p.id,
      layer: "journal",
      title: "2025-01-01 跨年记录",
      content: "往日日期不应补当前时间",
      tags: ["test"]
    });
    assert.equal(auto3.recorded, true);
    assert.equal(auto3.memory?.title, "2025-01-01 跨年记录");
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T01 T02 T04 desktop explicit grants, legacy conflicts, missing fields, core and manual protection", () => {
  const dir = makeTempDir("policy-");
  const store = new VaultStore(dir);
  try {
    const card = store.savePersona({ id: "luna", name: "Luna", systemPrompt: "sys",
      autoMemory: { enabled: false, sensitivity: "low" } });
    const input = { personaId: card.id, title: "约定", content: "自动", autoMemoryEnabled: true };
    assert.equal(store.recordAutonomousMemory(input).recorded, false);
    for (const disabled of [card, { memoryPolicy: { autoMemoryEnabled: false } },
      { ...card, memoryPolicy: { autoMemoryEnabled: false } }]) {
      assert.deepEqual(resolveAutoMemoryPermission(disabled), {
        effectiveEnabled: false, explicitlyDisabled: true, conflict: false, needsConfirmation: false
      });
    }
    const legacy = { ...card, autoMemory: undefined, memoryPolicy: { autoMemoryEnabled: true } };
    assert.equal(resolveAutoMemoryPermission(legacy).effectiveEnabled, true);
    for (const enabled of [false, true]) {
      const conflict = { ...card, autoMemory: { enabled, sensitivity: "low" as const },
        memoryPolicy: { autoMemoryEnabled: !enabled } };
      store.writeRemotePersonaRaw(conflict);
      assert.deepEqual(resolveAutoMemoryPermission(conflict), {
        effectiveEnabled: false, explicitlyDisabled: true, conflict: true, needsConfirmation: false
      });
      assert.equal(store.recordAutonomousMemory(input).recorded, false);
      assert.equal(resolveAutoMemoryPermission(store.setPersonaAvatar(card.id, null)).effectiveEnabled, false);
    }
    store.writeRemotePersonaRaw({ ...card, autoMemory: undefined });
    const paused = store.savePersona({ id: "luna", name: "Luna", systemPrompt: "edit" });
    assert.deepEqual(resolveAutoMemoryPermission(paused), {
      effectiveEnabled: false, explicitlyDisabled: false, conflict: false, needsConfirmation: true
    });
    assert.equal(store.recordAutonomousMemory(input).recorded, false);
    assert.equal(store.listMemories({ personaId: card.id }).length, 0);
    store.savePersona({ ...paused, autoMemory: { enabled: true, sensitivity: "balanced" } });
    assert.equal(store.recordAutonomousMemory({ ...input, layer: "core" }).recorded, false);
    assert.equal(store.recordAutonomousMemory({ ...input, autoMemoryEnabled: false }).recorded, false);
    store.updateConfig({ allowAutoMemoryCard: false });
    assert.equal(store.recordAutonomousMemory(input).recorded, false);
    store.updateConfig({ allowAutoMemoryCard: true });
    const manual = store.upsertMemory({ ...input, layer: "journal", source: "user", content: "原文" });
    assert.equal(store.recordAutonomousMemory({ ...input, title: "2026-12-30 08:30 约定" }).needsProposal, true);
    assert.equal(store.getMemory(manual.id)?.content, "原文");
    assert.equal(store.listMemories({ personaId: card.id }).length, 1);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("relationship requires independent consent, clamps absolute and delta updates, and supports undo", () => {
  const dir = makeTempDir("relationship-");
  const store = new VaultStore(dir);
  try {
    const card = store.savePersona({ name: "Luna", systemPrompt: "sys" });
    assert.throws(() => store.updatePersonaRelationship(card.id, { updatedBy: "persona", mood: "ok" }), /未经授权/);
    store.savePersona({ ...card, autoMemory: { enabled: false, sensitivity: "low" }, relationshipPolicy: { enabled: true } });
    const first = store.updatePersonaRelationship(card.id, { updatedBy: "persona", intimacy: 95, impression: "初见" });
    assert.equal(first.relationship?.intimacy, 55);
    const second = store.updatePersonaRelationship(card.id, { updatedBy: "persona", intimacyDelta: -99, mood: "ok" });
    assert.equal(second.relationship?.intimacy, 50);
    assert.equal(second.relationshipHistory?.length, 2);
    assert.deepEqual(store.undoPersonaRelationship(card.id).relationship, JSON.parse(JSON.stringify(first.relationship)));
    assert.equal(store.undoPersonaRelationship(card.id).relationship, undefined);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("concurrent permission-only edits keep denial, snapshot both sides and use conditional profile writes", async () => {
  const dir = makeTempDir("policy-sync-");
  const store = new VaultStore(dir);
  const cloud = new InMemoryObjectStorage();
  const engine = new CloudSyncEngine(store, cloud);
  try {
    const card = store.savePersona({ name: "Luna", id: "luna", systemPrompt: "sys", relationshipPolicy: { enabled: true } });
    const key = "personas/luna/profile.json";
    await engine.syncAll();
    assert.deepEqual(cloud.profileConditions[0], { ifNoneMatch: "*" });
    store.savePersona({ ...card, autoMemory: { enabled: true, sensitivity: "high" } });
    const remote = { ...card, version: card.version + 1, updatedAt: "2000-01-01T00:00:00Z",
      autoMemory: { enabled: false, sensitivity: "low" }, relationshipPolicy: { enabled: false } };
    const { etag } = await cloud.putObject(key, JSON.stringify(remote));
    const report = await engine.syncAll();
    assert.equal(report.conflicts.length, 1);
    assert.ok(fs.existsSync(report.conflicts[0].conflictSnapshotPath));
    assert.deepEqual(cloud.profileConditions.at(-1), { ifMatch: etag });
    assert.equal(store.getPersona("luna")?.autoMemory?.enabled, false);
    assert.equal(store.getPersona("luna")?.relationshipPolicy?.enabled, false);
    const old = (await cloud.getObject(key))!;
    assert.equal(JSON.parse(old.body.toString()).autoMemory.enabled, false);
    store.savePersona({ ...store.getPersona("luna")!, tags: ["local"] });
    const put = cloud.putObject.bind(cloud);
    let raced = false;
    cloud.putObject = async (k, body, type, conditions) => {
      if (k === key && !raced) {
        raced = true;
        await put(k, JSON.stringify({ ...JSON.parse(old.body.toString()), anchorSummary: "remote" }));
      }
      return put(k, body, type, conditions);
    };
    await assert.rejects(engine.syncAll(), ObjectStoragePreconditionError);
    assert.equal(JSON.parse((await cloud.getObject(key))!.body.toString()).anchorSummary, "remote");
    assert.equal((await engine.syncAll()).conflicts.length, 1);
    const local = store.getPersona("luna")!;
    store.writeRemotePersonaRaw({ ...local, tags: ["same-version"], avatarAssetId: "avatar" });
    assert.equal((await engine.syncAll()).pushedPersonas, 1);
    assert.equal(JSON.parse((await cloud.getObject(key))!.body.toString()).avatarAssetId, "avatar");

    // A newer profile with missing fields must not turn an explicit denial into a pending grant.
    const disabled = store.getPersona("luna")!;
    store.writeRemotePersonaRaw({ ...disabled, autoMemory: undefined, updatedAt: "2030-01-01T00:00:00Z" });
    await cloud.putObject(key, JSON.stringify({ ...disabled, tags: ["denied"], updatedAt: "2029-01-01T00:00:00Z" }));
    assert.equal((await engine.syncAll()).conflicts.length, 1);
    assert.equal(store.getPersona("luna")?.autoMemory?.enabled, false);
    assert.equal(JSON.parse((await cloud.getObject(key))!.body.toString()).autoMemory.enabled, false);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T01 encrypted global veto propagates to desktop and survives unreadable cloud configuration", async () => {
  const dir = makeTempDir("global-veto-");
  const store = new VaultStore(dir);
  const cloud = new InMemoryObjectStorage();
  const engine = new CloudSyncEngine(store, cloud);
  try {
    const pwaConfigKey = "local-test-config-key";
    store.updateConfig({ pwaConfigKey });
    const card = store.savePersona({ id: "luna", name: "Luna", systemPrompt: "sys" });
    const config = createDefaultPwaRuntimeConfig();
    config.features.allowAutoMemoryCard = false;
    await savePwaRuntimeConfig(cloud, pwaConfigKey, config);
    const input = { personaId: card.id, title: "test", content: "private", autoMemoryEnabled: true };
    await engine.syncAll();
    assert.equal(store.recordAutonomousMemory(input).recorded, false);
    store.updateConfig({ pwaConfigKey: "wrong" });
    await engine.syncAll();
    assert.equal(store.recordAutonomousMemory(input).recorded, false);
    assert.equal(store.listMemories({ personaId: card.id }).length, 0);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MCP persona_save cannot implicitly grant automatic memory or enable it while pending", async () => {
  const dir = makeTempDir("mcp-consent-");
  const client = new Client({ name: "test", version: "1" });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [path.resolve("dist/mcp-server.js")], env: { CLOUD_SOUL_DATA_DIR: dir }
    }));
    const save = (enabled?: boolean) => client.callTool({
      name: "persona_save",
      arguments: { name: "luna", systemPrompt: "sys", sync: false,
        autoMemory: enabled === undefined ? undefined : { enabled } }
    });
    assert.equal((await save(true)).isError, true);
    const created = await save();
    assert.ok(!created.isError);
    assert.equal((await save(true)).isError, true);
    const store = new VaultStore(dir);
    try {
      const card = store.getPersona("luna")!;
      assert.equal(resolveAutoMemoryPermission(card).needsConfirmation, true);
      assert.equal(resolveAutoMemoryPermission(card).effectiveEnabled, false);
      assert.ok(!(await save(false)).isError);
      assert.equal(store.getPersona("luna")?.autoMemory?.enabled, false);
    } finally {
      store.close();
    }
  } finally {
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T07 T09 two devices merge edges, persist manual differences and reject offline resurrection", async () => {
  const dirs = [makeTempDir("social-a-"), makeTempDir("social-b-")];
  const [a, b] = dirs.map(dir => new VaultStore(dir));
  const cloud = new InMemoryObjectStorage();
  const syncA = new CloudSyncEngine(a, cloud);
  const syncB = new CloudSyncEngine(b, cloud);
  const read = (s: VaultStore) => s.getSocialGraph("luna", true).links;
  const change = (s: VaultStore, id: string, relationLabel: string, op: "upsert" | "delete" | "unlock" | "lock" = "upsert") =>
    s.mutateSocialGraph("luna", [{ op, targetPersonaId: id, mutationId: crypto.randomUUID(),
      baseRevision: read(s).find(l => l.targetPersonaId === id)?.revision ?? 0, link: { relationLabel } }]);
  try {
    a.savePersona({ id: "luna", name: "Luna", systemPrompt: "sys" });
    change(a, "first", "one");
    await syncA.syncAll();
    await syncB.syncAll();
    assert.equal(read(b)[0].locked, true);
    change(a, "second", "two");
    change(b, "third", "three");
    await syncA.syncAll();
    await syncB.syncAll();
    await syncA.syncAll();
    assert.deepEqual(read(a), read(b));
    assert.equal(read(a).length, 3);
    assert.equal(cloud.graphConditions[0]?.ifNoneMatch, "*");
    assert.ok(cloud.graphConditions.slice(1).every(c => c?.ifMatch));
    change(a, "first", "cloud");
    change(b, "first", "local");
    await syncA.syncAll();
    await syncB.syncAll();
    const conflict = b.getSyncState().socialConflicts?.[0];
    assert.equal(conflict?.base?.relationLabel, "one");
    assert.equal(conflict?.local.relationLabel, "local");
    assert.equal(conflict?.remote.relationLabel, "cloud");
    change(a, "first", "", "delete");
    change(b, "first", "offline");
    await syncA.syncAll();
    await syncB.syncAll();
    assert.equal(b.getSocialGraph("luna").links.length, 2);
    assert.deepEqual(read(b).find(l => l.targetPersonaId === "first"), read(a).find(l => l.targetPersonaId === "first"));
    assert.equal(read(b).find(l => l.targetPersonaId === "first")?.deleted, true);
    change(b, "second", "", "unlock");
    await syncB.syncAll();
    await syncA.syncAll();
    assert.equal(read(a).find(l => l.targetPersonaId === "second")?.locked, false);
    change(b, "second", "", "lock");
    const remote = a.getSocialGraph("luna", true);
    const ai = remote.links.find(l => l.targetPersonaId === "second")!;
    Object.assign(ai, { source: "group-ai", relationLabel: "AI", revision: ai.revision + 1 });
    a.writeRemoteSocialGraphRaw(remote);
    await syncA.syncAll();
    await syncB.syncAll();
    assert.equal(read(b).find(l => l.targetPersonaId === "second")?.relationLabel, "two");
    assert.equal(read(b).find(l => l.targetPersonaId === "second")?.locked, true);
    const key = "personas/luna/social-links.json";
    await cloud.putObject(key, "{bad");
    await assert.rejects(syncB.syncAll());
    assert.equal((await cloud.getObject(key))?.body.toString(), "{bad");
  } finally {
    a.close(); b.close();
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Phase 1D desktop sync maintains persona directory, invalidates dirty overviews, keeps idle sync zero-IO, and rebuilds without mutating truth sources", async () => {
  const dir = makeTempDir("cloud-soul-p1d-");
  const cloud = new InMemoryObjectStorage();
  const store = new VaultStore(dir);
  try {
    store.updateConfig({ pwaUrl: "https://pwa.example.test" });
    store.savePersona({
      id: "luna",
      name: "Luna",
      displayName: "白洲月",
      description: "温柔猫娘搭档",
      anchorSummary: "SECRET_ANCHOR_LUNA",
      systemPrompt: "SECRET_PROMPT_LUNA",
      tags: ["伴侣"]
    });
    store.savePersona({
      id: "miao",
      name: "Miao",
      displayName: "白栖澪",
      description: "冷静技术顾问",
      anchorSummary: "SECRET_ANCHOR_MIAO",
      systemPrompt: "SECRET_PROMPT_MIAO",
      tags: ["顾问"]
    });
    store.upsertMemory({
      personaId: "luna",
      layer: "journal",
      title: "初见",
      content: "记忆正文"
    });
    store.saveSocialGraph("luna", [
      { targetPersonaId: "miao", relationLabel: "搭档", attitude: "默契十足", familiarity: 82 }
    ]);

    const engine = new CloudSyncEngine(store, cloud);
    await engine.syncAll();

    // 1. Directory projection written with ZERO sensitive fields
    const dirObj = await cloud.getObject(PWA_PERSONA_DIRECTORY_KEY);
    assert.ok(dirObj, "pwa/index/personas.json created when PWA is configured");
    const dirText = dirObj.body.toString("utf8");
    assert.equal(dirText.includes("SECRET_PROMPT_"), false);
    assert.equal(dirText.includes("SECRET_ANCHOR_"), false);
    const parsedDir = JSON.parse(dirText);
    assert.deepEqual(parsedDir.personas.map((p: { id: string }) => p.id).sort(), ["luna", "miao"]);

    // 2. Rebuild projections without mutating any truth-source object
    const profileBefore = await cloud.headObject("personas/luna/profile.json");
    const socialBefore = await cloud.headObject("personas/luna/social-links.json");
    const rebuilt = await rebuildAllDesktopProjections(cloud, store);
    assert.equal(rebuilt.overviews.length, 2);
    assert.equal((await cloud.headObject("personas/luna/profile.json")).etag, profileBefore.etag);
    assert.equal((await cloud.headObject("personas/luna/social-links.json")).etag, socialBefore.etag);

    const inspectReady = await inspectDesktopProjections(cloud, store);
    assert.equal(inspectReady.directory.fresh, true);
    assert.ok(inspectReady.overviews.every((o) => o.exists && o.fresh && !o.corrupt));

    // 3. Idle sync performs 0 extra HEAD/GET/PUT/DELETE calls
    cloud.resetCounts();
    await engine.syncAll();
    assert.equal(cloud.counts.list, 1);
    assert.equal(cloud.counts.head, 0);
    assert.equal(cloud.counts.get, 0);
    assert.equal(cloud.counts.put, 0);
    assert.equal(cloud.counts.delete, 0);

    // 4. Memory mutation on luna invalidates ONLY luna's overview on next sync
    store.upsertMemory({
      personaId: "luna",
      layer: "journal",
      title: "第二条手记",
      content: "触发失效"
    });
    await engine.syncAll();
    assert.equal((await cloud.headObject(pwaPersonaOverviewKey("luna"))).exists, false);
    assert.equal((await cloud.headObject(pwaPersonaOverviewKey("miao"))).exists, true);

    // 5. Soft-deleting miao drops her from directory and deletes her overview on sync
    store.deletePersona("miao");
    await engine.syncAll();
    const afterDelDir = JSON.parse((await cloud.getObject(PWA_PERSONA_DIRECTORY_KEY))!.body.toString("utf8"));
    assert.deepEqual(afterDelDir.personas.map((p: { id: string }) => p.id), ["luna"]);
    assert.equal((await cloud.headObject(pwaPersonaOverviewKey("miao"))).exists, false);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Failed overview invalidation persists across sync engine restart", async () => {
  const dir = makeTempDir("cloud-soul-dirty-");
  const store = new VaultStore(dir);
  const cloud = new InMemoryObjectStorage();
  try {
    store.updateConfig({ pwaUrl: "https://pwa.example.test" });
    store.savePersona({ id: "luna", name: "Luna", systemPrompt: "private" });
    const remove = cloud.deleteObject.bind(cloud);
    cloud.deleteObject = async () => { throw new Error("offline"); };
    await new CloudSyncEngine(store, cloud).syncAll();
    assert.deepEqual(store.getSyncState().pendingProjectionPersonas, ["luna"]);
    cloud.deleteObject = remove;
    await new CloudSyncEngine(store, cloud).syncAll();
    assert.deepEqual(store.getSyncState().pendingProjectionPersonas, []);
    assert.equal(store.getSyncState().pendingDirectorySync, false);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
