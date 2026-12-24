import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createDefaultConfig, loadConfig } from "../storage/config.js";
import { getVaultPaths } from "../storage/paths.js";
import { VaultStore } from "../storage/vault-store.js";
import type { SessionHandoff } from "../types.js";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

const hookPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../hooks/pre-invocation.js");

function runPreInvocation(
  dataDir: string,
  artifactDir: string,
  input: Record<string, unknown>
): { injectSteps?: Array<{ systemMessage: { systemMessage: string } }> } {
  const res = spawnSync(process.execPath, [hookPath], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, CLOUD_SOUL_DATA_DIR: dataDir },
    timeout: 20000
  });
  assert.equal(res.status, 0, res.stderr || "pre-invocation hook failed");
  const out = res.stdout.trim();
  assert.ok(out, "hook must emit JSON");
  return JSON.parse(out) as { injectSteps?: Array<{ systemMessage: { systemMessage: string } }> };
}

function noticeOf(result: { injectSteps?: Array<{ systemMessage: { systemMessage: string } }> }): string {
  return result.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
}

function readAnchorState(artifactDir: string): {
  conversations: Record<string, { lastInjectedStep?: number; notifiedHandoffId?: string }>;
} {
  const file = path.join(artifactDir, "scratch", ".cloud_soul_anchor_state.json");
  return JSON.parse(fs.readFileSync(file, "utf8")) as {
    conversations: Record<string, { lastInjectedStep?: number; notifiedHandoffId?: string }>;
  };
}

test("handoff lifecycle: status defaults, updatedAt bump, active-only context injection, and autoInjectHandoffOnStart", async () => {
  const dir = makeTempDir("cloud-soul-handoff-lifecycle-");
  const store = new VaultStore(dir);
  try {
    assert.equal(createDefaultConfig().autoInjectHandoffOnStart, true);

    store.updateConfig({ deviceName: "Office-PC" });
    const persona = store.savePersona({
      id: "luna",
      name: "Luna",
      systemPrompt: "你是 Luna。"
    });

    const saved = store.saveHandoff({
      personaId: persona.id,
      summary: "完成了跨对话接力生命周期的第一阶段。",
      nextSteps: ["验证标记完成", "验证重新激活"],
      sourceSessionId: "sess-origin",
      sourceSessionTitle: "Origin Chat"
    });
    assert.equal(saved.status, "active");
    assert.equal(saved.sourceSessionId, "sess-origin");
    assert.equal(saved.sourceSessionTitle, "Origin Chat");
    assert.equal(saved.completedAt, undefined);

    // A legacy file with no `status` field must be treated as active.
    const handoffFile = path.join(dir, "vault", "personas", persona.id, "handoff.json");
    const legacy: SessionHandoff = {
      id: "ho-legacy",
      personaId: persona.id,
      deviceId: "dev-legacy",
      deviceName: "Legacy-Laptop",
      summary: "旧版没有 status 字段的快照",
      nextSteps: ["继续旧版进度"],
      linkedAssetIds: [],
      updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(handoffFile, JSON.stringify(legacy, null, 2), "utf8");

    const withLegacy = store.buildSessionContextBreakdown();
    assert.ok(withLegacy);
    const legacySection = withLegacy.sections.find((s) => s.key === "handoff");
    assert.ok(legacySection, "legacy missing status should be treated as active");
    assert.ok(withLegacy.context.includes("Legacy-Laptop"));

    // Restore a fresh active snapshot with a real status field.
    const active = store.saveHandoff({
      personaId: persona.id,
      summary: "完成了跨对话接力生命周期的第一阶段。",
      nextSteps: ["验证标记完成", "验证重新激活"],
      sourceSessionId: "sess-origin",
      sourceSessionTitle: "Origin Chat"
    });
    assert.ok(active.id);

    const activeBreakdown = store.buildSessionContextBreakdown();
    assert.ok(activeBreakdown);
    const activeSection = activeBreakdown.sections.find((s) => s.key === "handoff");
    assert.ok(activeSection, "active handoff must be injected by default");
    assert.ok(activeBreakdown.context.includes(active.id));
    assert.ok(activeBreakdown.context.includes("Office-PC"));
    assert.ok(activeBreakdown.context.includes("Origin Chat"));
    assert.ok(activeBreakdown.context.includes(active.summary));
    assert.ok(activeBreakdown.context.includes("验证重新激活"));
    assert.ok(activeBreakdown.context.includes("handoff_complete"));
    assert.ok(activeBreakdown.context.includes("Handoff panel"));

    // Mark completed: updatedAt always bumps, completion metadata is recorded, context skips it.
    // No sleep: the bump is guaranteed to be strictly newer even within the same millisecond.
    const completed = store.updateHandoffStatus(persona.id, "completed", { sessionId: "sess-2" });
    assert.equal(completed.status, "completed");
    assert.ok(completed.completedAt);
    assert.ok(completed.completedByDevice);
    assert.equal(completed.completedBySessionId, "sess-2");
    assert.ok(completed.updatedAt > active.updatedAt, "completing must bump updatedAt");

    const completedBreakdown = store.buildSessionContextBreakdown();
    assert.ok(completedBreakdown);
    assert.equal(
      completedBreakdown.sections.find((s) => s.key === "handoff"),
      undefined,
      "completed handoff must not be injected"
    );
    assert.ok(!completedBreakdown.context.includes(active.summary));

    // Reactivate: updatedAt bumps again and stale completion metadata is cleared.
    const reactivated = store.updateHandoffStatus(persona.id, "active");
    assert.equal(reactivated.status, "active");
    assert.equal(reactivated.completedAt, undefined);
    assert.equal(reactivated.completedByDevice, undefined);
    assert.equal(reactivated.completedBySessionId, undefined);
    assert.ok(reactivated.updatedAt > completed.updatedAt, "reactivating must bump updatedAt");
    assert.ok(store.buildSessionContextBreakdown()?.context.includes(reactivated.summary));

    // autoInjectHandoffOnStart=false suppresses only the new-conversation handoff injection.
    store.updateConfig({ autoInjectHandoffOnStart: false });
    const disabled = store.buildSessionContextBreakdown();
    assert.ok(disabled);
    assert.equal(disabled.sections.find((s) => s.key === "handoff"), undefined);
    assert.ok(!disabled.context.includes(reactivated.summary));
    assert.ok(disabled.context.includes("Luna"), "other context remains intact");

    store.updateConfig({ autoInjectHandoffOnStart: true });
    assert.ok(store.buildSessionContextBreakdown()?.context.includes(reactivated.summary));

    // Legacy config files (no autoInjectHandoffOnStart key) load with the documented default ON.
    const raw = JSON.parse(fs.readFileSync(store.paths.configPath, "utf8")) as Record<string, unknown>;
    delete raw.autoInjectHandoffOnStart;
    fs.writeFileSync(store.paths.configPath, JSON.stringify(raw, null, 2), "utf8");
    assert.equal(loadConfig(getVaultPaths(dir)).autoInjectHandoffOnStart, true);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("updateHandoffStatus throws for missing snapshot and supports saving completion metadata", () => {
  const dir = makeTempDir("cloud-soul-handoff-missing-");
  const store = new VaultStore(dir);
  try {
    const persona = store.savePersona({ id: "luna", name: "Luna", systemPrompt: "test" });
    assert.throws(() => store.updateHandoffStatus(persona.id, "completed"), /No handoff snapshot/);

    const completed = store.saveHandoff({
      personaId: persona.id,
      summary: "已经完成的快照",
      status: "completed",
      sourceSessionId: "sess-source"
    });
    assert.equal(completed.status, "completed");
    assert.ok(completed.completedAt);
    assert.ok(completed.completedByDevice);
    assert.equal(completed.completedBySessionId, "sess-source");
    assert.equal(store.buildSessionContextBreakdown()?.sections.find((s) => s.key === "handoff"), undefined);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-invocation handoff notice: brand-new Turn 1 baselines silently, later handoffs and existing chats notify, dedupe + anchor combination", async () => {
  const dir = makeTempDir("cloud-soul-handoff-hook-");
  const artifactDir = makeTempDir("cloud-soul-handoff-artifacts-");
  const inputBase = {
    conversationId: "conv-1",
    invocationNum: 0,
    artifactDirectoryPath: artifactDir
  };
  let store = new VaultStore(dir);
  try {
    store.updateConfig({ deviceName: "Office-PC" });
    const persona = store.savePersona({ id: "luna", name: "Luna", systemPrompt: "你是 Luna。" });

    const first = store.saveHandoff({
      personaId: persona.id,
      summary: "第一份快照",
      nextSteps: ["步骤一"],
      sourceSessionId: "other-session",
      sourceSessionTitle: "另一段谈话"
    });
    store.close();

    // (a) Brand-new conversation Turn 1 (`!current`, steps 2): SessionStart already
    // injected the handoff, so PreInvocation must stay silent and only baseline the id.
    const r1 = runPreInvocation(dir, artifactDir, { ...inputBase, initialNumSteps: 2 });
    assert.deepEqual(r1, {}, "brand-new Turn 1 must not inject a handoff notice");
    assert.equal(noticeOf(r1), "");
    let anchorState = readAnchorState(artifactDir);
    assert.equal(anchorState.conversations["conv-1"].notifiedHandoffId, first.id);
    assert.equal(anchorState.conversations["conv-1"].lastInjectedStep, undefined);

    // Same handoff again in the same conversation (now `current` exists) is deduplicated.
    const r2 = runPreInvocation(dir, artifactDir, { ...inputBase, initialNumSteps: 2 });
    assert.deepEqual(r2, {});
    assert.equal(noticeOf(r2), "");

    // (c) An already-existing conversation with no anchor-state entry (`!current`,
    // steps >= 4) DOES still receive the short handoff notice.
    const existing = runPreInvocation(dir, artifactDir, {
      ...inputBase,
      conversationId: "conv-existing",
      initialNumSteps: 4
    });
    const existingMsg = noticeOf(existing);
    assert.match(existingMsg, /\[CloudSoul Handoff Notice\]/);
    assert.ok(existingMsg.includes(first.id));
    assert.ok(existingMsg.includes("Office-PC"));
    assert.ok(existingMsg.includes("另一段谈话"));
    assert.ok(existingMsg.includes("handoff_get"));
    assert.ok(existingMsg.includes("handoff_complete"));
    assert.ok(existingMsg.includes("Handoff panel"));
    assert.match(existingMsg, /do NOT complete/i);
    assert.ok(!existingMsg.includes("[CloudSoul Anchor"), "anchor is not due at step 4");
    anchorState = readAnchorState(artifactDir);
    assert.equal(anchorState.conversations["conv-existing"].notifiedHandoffId, first.id);

    // (b) A later NEW handoff id in the brand-new conversation DOES emit the notice,
    // even though the step count is still <= 3 (the anchor-state entry already exists).
    // Missing sourceSessionTitle uses the fallback label.
    store = new VaultStore(dir);
    const second = store.saveHandoff({
      personaId: persona.id,
      summary: "第二份快照",
      sourceSessionId: "other-session-2"
    });
    store.close();
    const r3 = runPreInvocation(dir, artifactDir, { ...inputBase, initialNumSteps: 3 });
    const msg3 = noticeOf(r3);
    assert.match(msg3, /\[CloudSoul Handoff Notice\]/);
    assert.ok(msg3.includes(second.id));
    assert.ok(msg3.includes("另一会话"));
    anchorState = readAnchorState(artifactDir);
    assert.equal(anchorState.conversations["conv-1"].notifiedHandoffId, second.id);

    // When the anchor is also due, both messages are combined into one injection.
    store = new VaultStore(dir);
    const third = store.saveHandoff({
      personaId: persona.id,
      summary: "第三份快照",
      sourceSessionId: "other-session-3",
      sourceSessionTitle: "第三个会话"
    });
    store.close();
    const combined = runPreInvocation(dir, artifactDir, { ...inputBase, initialNumSteps: 20 });
    const msgCombined = noticeOf(combined);
    assert.ok(msgCombined.includes("[CloudSoul Handoff Notice]"));
    assert.ok(msgCombined.includes(third.id));
    assert.ok(msgCombined.includes("[CloudSoul Anchor"));
    assert.ok(msgCombined.includes("Luna"));
    anchorState = readAnchorState(artifactDir);
    assert.equal(anchorState.conversations["conv-1"].lastInjectedStep, 20);
    assert.equal(anchorState.conversations["conv-1"].notifiedHandoffId, third.id);

    // Next step: neither notice (deduped) nor anchor (interval not reached) is injected.
    const idle = runPreInvocation(dir, artifactDir, { ...inputBase, initialNumSteps: 21 });
    assert.deepEqual(idle, {});

    // When the anchor interval is due again, only the anchor fires; notifiedHandoffId is preserved.
    const anchorOnly = runPreInvocation(dir, artifactDir, { ...inputBase, initialNumSteps: 36 });
    const msgAnchorOnly = noticeOf(anchorOnly);
    assert.ok(msgAnchorOnly.includes("[CloudSoul Anchor"));
    assert.ok(!msgAnchorOnly.includes("[CloudSoul Handoff Notice]"));
    anchorState = readAnchorState(artifactDir);
    assert.equal(anchorState.conversations["conv-1"].lastInjectedStep, 36);
    assert.equal(anchorState.conversations["conv-1"].notifiedHandoffId, third.id);

    // A handoff whose sourceSessionId equals this conversation must not notify that same conversation.
    store = new VaultStore(dir);
    const sameSession = store.saveHandoff({
      personaId: persona.id,
      summary: "同一会话产生的快照",
      sourceSessionId: "conv-same"
    });
    assert.ok(sameSession.id);
    const sameResult = runPreInvocation(dir, artifactDir, {
      ...inputBase,
      conversationId: "conv-same",
      initialNumSteps: 4
    });
    assert.deepEqual(sameResult, {});

    // A completed handoff must not notify.
    store.updateHandoffStatus(persona.id, "completed");
    store.close();
    const completedResult = runPreInvocation(dir, artifactDir, {
      ...inputBase,
      conversationId: "conv-completed",
      initialNumSteps: 4
    });
    assert.deepEqual(completedResult, {});

    // Workspace bindings (including explicit null) resolve the same way the VaultStore does.
    store = new VaultStore(dir);
    const secondPersona = store.savePersona({ id: "nova", name: "Nova", systemPrompt: "你是 Nova。" });
    store.bindWorkspacePersona(path.join(dir, "workspace-a"), "luna");
    const boundHandoff = store.saveHandoff({
      personaId: persona.id,
      summary: "工作区绑定的 luna 快照",
      sourceSessionId: "other-session-x"
    });
    store.close();
    const bound = runPreInvocation(dir, artifactDir, {
      ...inputBase,
      conversationId: "conv-bound",
      initialNumSteps: 4,
      workspacePaths: [path.join(dir, "workspace-a")]
    });
    assert.ok(
      noticeOf(bound).includes(boundHandoff.id),
      `bound notice was: ${JSON.stringify(bound)}`
    );
    assert.ok(secondPersona.id);
  } finally {
    try {
      store.close();
    } catch {
      // already closed
    }
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(artifactDir, { recursive: true, force: true });
  }
});

test("brand-new Turn 1 silently baselines the handoff, while later new handoffs and existing conversations still notify", () => {
  const dir = makeTempDir("cloud-soul-handoff-turn1-");
  const artifactDir = makeTempDir("cloud-soul-handoff-turn1-artifacts-");
  const freshInput = {
    conversationId: "conv-brand-new",
    invocationNum: 0,
    artifactDirectoryPath: artifactDir
  };
  let store = new VaultStore(dir);
  try {
    store.updateConfig({ deviceName: "Office-PC" });
    const persona = store.savePersona({ id: "luna", name: "Luna", systemPrompt: "你是 Luna。" });
    const first = store.saveHandoff({
      personaId: persona.id,
      summary: "第一份快照",
      sourceSessionId: "source-A",
      sourceSessionTitle: "来源会话"
    });
    store.close();

    // (a) Brand-new conversation, Turn 1, steps <= 3: no notice; id silently baselined.
    const turn1 = runPreInvocation(dir, artifactDir, { ...freshInput, initialNumSteps: 2 });
    assert.deepEqual(turn1, {});
    let state = readAnchorState(artifactDir);
    assert.equal(state.conversations["conv-brand-new"].notifiedHandoffId, first.id);
    assert.equal(state.conversations["conv-brand-new"].lastInjectedStep, undefined);

    // (c) Existing conversation with no state entry and steps >= 4: notice is emitted.
    const existing = runPreInvocation(dir, artifactDir, {
      conversationId: "conv-existing",
      invocationNum: 0,
      artifactDirectoryPath: artifactDir,
      initialNumSteps: 4
    });
    const existingMsg = noticeOf(existing);
    assert.match(existingMsg, /\[CloudSoul Handoff Notice\]/);
    assert.ok(existingMsg.includes(first.id));
    assert.ok(existingMsg.includes("Office-PC"));
    assert.ok(existingMsg.includes("来源会话"));

    // (b) A NEW handoff id later in the brand-new conversation DOES emit the notice.
    store = new VaultStore(dir);
    const second = store.saveHandoff({
      personaId: persona.id,
      summary: "第二份快照",
      sourceSessionId: "source-B"
    });
    store.close();
    const later = runPreInvocation(dir, artifactDir, { ...freshInput, initialNumSteps: 2 });
    const laterMsg = noticeOf(later);
    assert.match(laterMsg, /\[CloudSoul Handoff Notice\]/);
    assert.ok(laterMsg.includes(second.id));
    assert.ok(!laterMsg.includes(first.id));
    state = readAnchorState(artifactDir);
    assert.equal(state.conversations["conv-brand-new"].notifiedHandoffId, second.id);
  } finally {
    try {
      store.close();
    } catch {
      // already closed
    }
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(artifactDir, { recursive: true, force: true });
  }
});
