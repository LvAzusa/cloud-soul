import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { VaultStore } from "../storage/vault-store.js";

interface HttpResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function request(
  port: number,
  options: {
    method?: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  }
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method: options.method || "GET",
        path: options.path,
        headers: options.headers || {}
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8")
          })
        );
      }
    );
    req.on("error", reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Could not allocate a test port.")));
        return;
      }
      const port = address.port;
      server.close(() => resolve(port));
    });
  });
}

function startSidecar(
  port: number,
  dataDir: string,
  token: string
): Promise<{ child: ChildProcess; stderr: () => string }> {
  const serverPath = path.resolve(process.cwd(), "dist/sidecars/console/server.js");
  const child = spawn(process.execPath, [serverPath], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      CLOUD_SOUL_DATA_DIR: dataDir,
      ANTIGRAVITY_SIDECAR_WEB_PORT: String(port),
      ANTIGRAVITY_SIDECAR_UI_TOKEN: token
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Sidecar did not start in time.\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, 8000);
    const check = () => {
      if (stdout.includes("Sidecar console running")) {
        clearTimeout(timer);
        resolve({ child, stderr: () => stderr });
      }
    };
    child.stdout?.on("data", check);
    child.once("exit", (code) => {
      if (!stdout.includes("Sidecar console running")) {
        clearTimeout(timer);
        reject(new Error(`Sidecar exited early (${code}).\nstdout: ${stdout}\nstderr: ${stderr}`));
      }
    });
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function stopSidecar(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      resolve();
    }, 2000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill();
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

test(
  "sidecar enforces Host/Origin/Content-Type/auth/personaId guards and safe media headers",
  { timeout: 20000 },
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-sidecar-"));
    const port = await freePort();
    const token = "sidecar-test-token-123";
    let child: ChildProcess | null = null;
    try {
      const started = await startSidecar(port, dir, token);
      child = started.child;
      const auth = { "x-sidecar-token": token };
      const origin = `http://127.0.0.1:${port}`;
      const jsonHeaders = { ...auth, "content-type": "application/json", origin };

      // Host allowlist blocks DNS rebinding on all routes.
      const badHost = await request(port, { path: "/", headers: { Host: "evil.example" } });
      assert.equal(badHost.status, 403);

      // Console HTML keeps iframe embedding (no X-Frame-Options / frame-ancestors) and has headers.
      const html = await request(port, { path: "/" });
      assert.equal(html.status, 200);
      assert.equal(html.headers["x-content-type-options"], "nosniff");
      assert.equal(html.headers["referrer-policy"], "no-referrer");
      assert.equal(html.headers["x-frame-options"], undefined);
      assert.equal(
        String(html.headers["content-security-policy"] || "").includes("frame-ancestors"),
        false
      );

      // Token auth still works through timing-safe comparison.
      const noToken = await request(port, { path: "/api/status" });
      assert.equal(noToken.status, 401);
      const wrongToken = await request(port, {
        path: "/api/status",
        headers: { "x-sidecar-token": "wrong" }
      });
      assert.equal(wrongToken.status, 401);
      const headerToken = await request(port, { path: "/api/status", headers: auth });
      assert.equal(headerToken.status, 200);
      const queryToken = await request(port, {
        path: `/api/status?token=${encodeURIComponent(token)}`
      });
      assert.equal(queryToken.status, 200);

      // Non-GET /api/*: Origin must match the local console origin; body must be JSON.
      const badOrigin = await request(port, {
        method: "POST",
        path: "/api/settings",
        headers: { ...jsonHeaders, origin: "http://evil.example" },
        body: "{}"
      });
      assert.equal(badOrigin.status, 403);

      const badContentType = await request(port, {
        method: "POST",
        path: "/api/settings",
        headers: { ...jsonHeaders, "content-type": "text/plain" },
        body: "{}"
      });
      assert.equal(badContentType.status, 415);

      const bodylessPost = await request(port, {
        method: "POST",
        path: "/api/settings",
        headers: { ...auth, origin, "content-length": "0" }
      });
      assert.equal(bodylessPost.status, 200);

      const goodOrigin = await request(port, {
        method: "POST",
        path: "/api/settings",
        headers: { ...jsonHeaders, origin: `http://localhost:${port}`, "content-type": "application/json; charset=utf-8" },
        body: "{}"
      });
      assert.equal(goodOrigin.status, 200);

      // Invalid personaId / percent-encoding returns 400.
      const badQuery = await request(port, {
        path: "/api/memories?personaId=..%2Fevil",
        headers: auth
      });
      assert.equal(badQuery.status, 400);

      const badBind = await request(port, {
        method: "POST",
        path: "/api/workspaces/bind",
        headers: jsonHeaders,
        body: JSON.stringify({ workspacePath: dir, personaId: "../evil" })
      });
      assert.equal(badBind.status, 400);

      const badEscape = await request(port, {
        method: "POST",
        path: "/api/personas/%E0%A4%A/avatar",
        headers: jsonHeaders,
        body: "{}"
      });
      assert.equal(badEscape.status, 400);

      // Download/thumbnail media headers are inert and sandboxed.
      const createPersona = await request(port, {
        method: "POST",
        path: "/api/personas",
        headers: jsonHeaders,
        body: JSON.stringify({ id: "luna", name: "Luna", systemPrompt: "sys" })
      });
      assert.equal(createPersona.status, 200, createPersona.body);
      const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
      const upload = await request(port, {
        method: "POST",
        path: "/api/assets/upload",
        headers: jsonHeaders,
        body: JSON.stringify({
          personaId: "luna",
          filename: "evil.svg",
          mimeType: "image/svg+xml",
          contentBase64: Buffer.from(svg, "utf8").toString("base64"),
          summary: "xss asset"
        })
      });
      assert.equal(upload.status, 200, upload.body);
      const asset = (JSON.parse(upload.body) as { asset: { id: string } }).asset;

      const download = await request(port, {
        path: `/api/assets/${encodeURIComponent(asset.id)}/download`,
        headers: auth
      });
      assert.equal(download.status, 200);
      assert.equal(download.headers["content-type"], "application/octet-stream");
      assert.match(
        String(download.headers["content-disposition"] || ""),
        /^attachment; filename="[^"]+"$/
      );
      assert.equal(download.headers["x-content-type-options"], "nosniff");
      assert.equal(download.headers["content-security-policy"], "sandbox");
      assert.equal(download.body, svg);

      const thumb = await request(port, {
        path: `/api/assets/${encodeURIComponent(asset.id)}/thumb`,
        headers: auth
      });
      assert.equal(thumb.status, 200);
      assert.equal(thumb.headers["content-type"], "application/octet-stream");
      assert.equal(thumb.headers["x-content-type-options"], "nosniff");
      assert.equal(thumb.headers["content-security-policy"], "sandbox");

      const blob = await request(port, {
        path: `/api/assets/${encodeURIComponent(asset.id)}/blob`,
        headers: auth
      });
      assert.equal(blob.status, 200);
      assert.equal(blob.headers["content-type"], "application/octet-stream");
      assert.equal(blob.headers["content-disposition"], "inline");
      assert.equal(blob.headers["x-content-type-options"], "nosniff");
      assert.equal(blob.headers["content-security-policy"], "sandbox");

      // S3 test failure surfaces the real error string with a non-2xx status (not "HTTP 200").
      const saveS3 = await request(port, {
        method: "POST",
        path: "/api/s3/config",
        headers: jsonHeaders,
        body: JSON.stringify({
          endpoint: "http://127.0.0.1:1",
          region: "us-east-1",
          bucket: "test-bucket",
          prefix: "cloud-soul",
          accessKeyId: "test-access",
          secretAccessKey: "test-secret",
          forcePathStyle: true
        })
      });
      assert.equal(saveS3.status, 200, saveS3.body);
      const s3Test = await request(port, {
        method: "POST",
        path: "/api/s3/test",
        headers: jsonHeaders,
        body: "{}"
      });
      assert.equal(s3Test.status, 502, s3Test.body);
      const s3Body = JSON.parse(s3Test.body) as {
        ok: boolean;
        error?: string;
        result?: { ok?: boolean; message?: string };
      };
      assert.equal(s3Body.ok, false);
      assert.equal(s3Body.result?.ok, false);
      assert.ok(s3Body.error && s3Body.error.length > 0);
      assert.notEqual(s3Body.error, "HTTP 200");
      assert.equal(s3Body.error, s3Body.result?.message);

      // Gallery categories CRUD, asset category persistence, and batch classify fallback.
      const cfgGet = await request(port, { path: "/api/gallery/config?personaId=luna", headers: auth });
      assert.equal(cfgGet.status, 200);
      const cfgPut = await request(port, {
        method: "PUT",
        path: "/api/gallery/config",
        headers: jsonHeaders,
        body: JSON.stringify({
          personaId: "luna",
          categories: [{ name: "日常摄影", icon: "camera", description: "风景与美食" }],
          stickerMoods: ["开心", "傲娇", "摸鱼"]
        })
      });
      assert.equal(cfgPut.status, 200, cfgPut.body);
      const savedGallery = (JSON.parse(cfgPut.body) as {
        galleryConfig: { categories: Array<{ id: string; name: string; icon?: string }>; stickerMoods: string[] };
      }).galleryConfig;
      assert.equal(savedGallery.categories.length, 1);
      assert.equal(savedGallery.categories[0].icon, "camera");
      assert.deepEqual(savedGallery.stickerMoods, ["开心", "傲娇", "摸鱼"]);
      const customCatId = savedGallery.categories[0].id;

      const stickerUpload = await request(port, {
        method: "POST",
        path: "/api/assets/upload",
        headers: jsonHeaders,
        body: JSON.stringify({
          personaId: "luna",
          filename: "happy_cat.png",
          mimeType: "image/png",
          contentBase64: Buffer.from("fake-png-bytes").toString("base64"),
          category: "stickers",
          tags: ["开心"]
        })
      });
      assert.equal(stickerUpload.status, 200, stickerUpload.body);
      const stickerAsset = (JSON.parse(stickerUpload.body) as {
        asset: { id: string; category?: string; tags: string[] };
      }).asset;
      assert.equal(stickerAsset.category, "stickers");
      assert.ok(stickerAsset.tags.includes("sticker"));

      const reCat = await request(port, {
        method: "POST",
        path: `/api/assets/${encodeURIComponent(stickerAsset.id)}/update`,
        headers: jsonHeaders,
        body: JSON.stringify({ category: customCatId, tags: ["海边"] })
      });
      assert.equal(reCat.status, 200, reCat.body);
      assert.equal(
        (JSON.parse(reCat.body) as { asset: { category?: string } }).asset.category,
        customCatId
      );

      const sampleDataUrl =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2c8AAAAASUVORK5CYII=";
      const classifyRes = await request(port, {
        method: "POST",
        path: "/api/assets/classify",
        headers: jsonHeaders,
        body: JSON.stringify({
          personaId: "luna",
          mode: "stickers",
          items: [
            { clientId: "d1", filename: "goodnight_cat.png", dataUrl: sampleDataUrl },
            { clientId: "d2", filename: "开心贴贴.png", dataUrl: sampleDataUrl }
          ]
        })
      });
      assert.equal(classifyRes.status, 200, classifyRes.body);
      const classifyBody = JSON.parse(classifyRes.body) as {
        source: string;
        items: Array<{ moods: string[] }>;
      };
      assert.equal(classifyBody.source, "fallback");
      assert.deepEqual(classifyBody.items[0].moods, ["晚安"]);
      assert.deepEqual(classifyBody.items[1].moods, ["开心", "贴贴"]);

      // Seed a high-importance core memory and two dated journals, plus an active Antigravity
      // conversation transcript, to verify desktop handoff defaults strictly to
      // "current dialog recent messages + latest journals" (excluding static core cards).
      const addMem = async (payload: Record<string, unknown>) => {
        const res = await request(port, {
          method: "POST",
          path: "/api/memories",
          headers: jsonHeaders,
          body: JSON.stringify({ personaId: "luna", ...payload })
        });
        assert.equal(res.status, 200, res.body);
      };
      await addMem({
        layer: "core",
        title: "静态核心设定",
        content: "CORE_SECRET_SHOULD_NOT_BE_COUNTED_AS_JOURNAL",
        importance: 5
      });
      await addMem({
        layer: "journal",
        title: "2026-12-26 17:10 · 完成资源库分类升级",
        content: "双端资源库支持表情包大类与自定义分类。",
        importance: 3
      });
      await addMem({
        layer: "journal",
        title: "2026-12-26 18:20 · Token 精简优化",
        content: "已完成 6 项提示词与短码省 Token 改造。",
        importance: 2
      });

      const fakeArtifactDir = path.join(dir, "fake-artifact");
      const fakeLogDir = path.join(fakeArtifactDir, ".system_generated", "logs");
      fs.mkdirSync(fakeLogDir, { recursive: true });
      fs.writeFileSync(
        path.join(fakeLogDir, "transcript.jsonl"),
        [
          JSON.stringify({
            type: "USER_INPUT",
            source: "USER_EXPLICIT",
            content:
              "<ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>\n<USER_REQUEST>把接力提炼改成当前对话加最近手记</USER_REQUEST>"
          }),
          JSON.stringify({
            type: "GENERIC",
            tool: "read_file",
            content: "TOOL_NOISE_SHOULD_BE_SKIPPED"
          }),
          JSON.stringify({
            type: "PLANNER_RESPONSE",
            tool_calls: [{ name: "read_file", args: {} }],
            content: "INTERMEDIATE_TOOL_NARRATION_SHOULD_BE_SKIPPED"
          }),
          JSON.stringify({
            type: "PLANNER_RESPONSE",
            thinking: "internal thought",
            content: "好的，正在把默认来源升级为当前对话框最近 10 条对话 + 最近 5 条手记。"
          })
        ].join("\n"),
        "utf8"
      );
      fs.writeFileSync(
        path.join(dir, "active-conversation.json"),
        JSON.stringify({
          conversationId: "conv-test-001",
          artifactDirectoryPath: fakeArtifactDir,
          updatedAt: "2026-12-26T18:35:00.000Z"
        }),
        "utf8"
      );

      // Handoff sources & AI summarize fallback (current dialog + latest journals, plus raw text).
      const hoSources = await request(port, {
        path: "/api/handoff/sources?personaId=luna",
        headers: auth
      });
      assert.equal(hoSources.status, 200, hoSources.body);
      const hoSourcesBody = JSON.parse(hoSources.body) as {
        sessions: unknown[];
        activeConversation: { available: boolean; conversationId: string; messageCount: number };
        recentJournals: { count: number; titles: string[] };
      };
      assert.ok(Array.isArray(hoSourcesBody.sessions));
      assert.equal(hoSourcesBody.activeConversation.available, true);
      assert.equal(hoSourcesBody.activeConversation.conversationId, "conv-test-001");
      assert.equal(hoSourcesBody.activeConversation.messageCount, 2);
      assert.equal(hoSourcesBody.recentJournals.count, 2);
      assert.equal(hoSourcesBody.recentJournals.titles[0], "2026-12-26 18:20 · Token 精简优化");
      assert.ok(!hoSourcesBody.recentJournals.titles.includes("静态核心设定"));

      const hoCurrent = await request(port, {
        method: "POST",
        path: "/api/handoff/summarize",
        headers: jsonHeaders,
        body: JSON.stringify({
          personaId: "luna",
          sourceSessionTitle: "OLD_STALE_BATCH1_TITLE"
        })
      });
      assert.equal(hoCurrent.status, 200, hoCurrent.body);
      const hoCurrentBody = JSON.parse(hoCurrent.body) as {
        source: string;
        summary: string;
        suggestedTitle?: string;
        sourcesUsed?: {
          chatCount: number;
          journalCount: number;
          journalTitles: string[];
          conversationId?: string;
        };
      };
      assert.equal(hoCurrentBody.source, "fallback");
      assert.equal(hoCurrentBody.suggestedTitle, undefined);
      assert.equal(hoCurrentBody.sourcesUsed?.chatCount, 2);
      assert.equal(hoCurrentBody.sourcesUsed?.journalCount, 2);
      assert.equal(hoCurrentBody.sourcesUsed?.conversationId, "conv-test-001");
      assert.ok(hoCurrentBody.summary.includes("把接力提炼改成当前对话加最近手记"));
      assert.ok(hoCurrentBody.summary.includes("2026-12-26 18:20 · Token 精简优化"));
      assert.ok(!hoCurrentBody.summary.includes("CORE_SECRET_SHOULD_NOT_BE_COUNTED_AS_JOURNAL"));
      assert.ok(!hoCurrentBody.summary.includes("TOOL_NOISE_SHOULD_BE_SKIPPED"));
      assert.ok(!hoCurrentBody.summary.includes("INTERMEDIATE_TOOL_NARRATION_SHOULD_BE_SKIPPED"));
      assert.ok(!hoCurrentBody.summary.includes("OLD_STALE_BATCH1_TITLE"));

      const hoSummarize = await request(port, {
        method: "POST",
        path: "/api/handoff/summarize",
        headers: jsonHeaders,
        body: JSON.stringify({
          personaId: "luna",
          sourceType: "text",
          rawText: "今天完成了双端资源库分类升级，接下来准备等额度刷新后做 Web Push 主动推送。"
        })
      });
      assert.equal(hoSummarize.status, 200, hoSummarize.body);
      const hoSumBody = JSON.parse(hoSummarize.body) as { source: string; summary: string };
      assert.equal(hoSumBody.source, "fallback");
      assert.ok(hoSumBody.summary.includes("双端资源库分类升级"));
    } finally {
      await stopSidecar(child);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test("Console maps a failed S3 conditional write to HTTP 409 with a refresh prompt", { timeout: 20000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-sidecar-cas-"));
  let child: ChildProcess | null = null;
  let condition: string | undefined;
  const s3 = http.createServer((req, res) => {
    req.resume();
    const write = req.method === "PUT";
    if (write) condition = req.headers["if-none-match"];
    res.writeHead(write ? 412 : 404, { "Content-Type": "application/xml" });
    res.end(write ? "<Error><Code>PreconditionFailed</Code></Error>" : "<Error><Code>NoSuchKey</Code></Error>");
  });
  try {
    await new Promise<void>((resolve, reject) => {
      s3.once("error", reject);
      s3.listen(0, "127.0.0.1", resolve);
    });
    const address = s3.address();
    assert.ok(address && typeof address !== "string");
    const store = new VaultStore(dir);
    try {
      store.updateConfig({
        s3: {
          endpoint: "http://127.0.0.1:" + address.port, bucket: "test", region: "us-east-1", prefix: "cloud-soul",
          accessKeyId: "test", secretAccessKey: "test", forcePathStyle: true
        },
        pwaConfigKey: "test-only-key", autoSyncOnStart: false, autoSyncIntervalMinutes: 0
      });
    } finally {
      store.close();
    }
    const port = await freePort();
    const token = "sidecar-cas-test-token";
    child = (await startSidecar(port, dir, token)).child;
    const result = await request(port, {
      method: "POST", path: "/api/pwa/config", body: "{}",
      headers: { "x-sidecar-token": token, "content-type": "application/json", origin: "http://127.0.0.1:" + port }
    });
    assert.equal(result.status, 409, result.body);
    assert.equal(condition, "*");
    assert.match(JSON.parse(result.body).error, /刷新后重试/);
  } finally {
    await stopSidecar(child);
    s3.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Console can keep pending memory disabled and a stale batch cannot re-enable it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-soul-sidecar-consent-"));
  let child: ChildProcess | null = null;
  try {
    const store = new VaultStore(dir);
    try {
      for (const id of ["luna", "sol"]) {
        store.savePersona({ id, name: id, systemPrompt: "sys" }, { allowAutoMemoryGrant: false });
      }
    } finally {
      store.close();
    }
    const port = await freePort();
    const token = "sidecar-consent-test-token";
    child = (await startSidecar(port, dir, token)).child;
    const headers = { "x-sidecar-token": token, "content-type": "application/json", origin: "http://127.0.0.1:" + port };
    const confirm = (ids: string[], enabled?: boolean) => request(port, {
      method: "POST", path: "/api/personas/confirm-memory", headers, body: JSON.stringify({ ids, enabled })
    });
    assert.equal((await confirm(["luna"])).status, 400);
    assert.deepEqual(JSON.parse((await confirm(["luna"], false)).body).confirmed, ["luna"]);
    assert.deepEqual(JSON.parse((await confirm(["luna", "sol"], true)).body).confirmed, ["sol"]);
    const result = await request(port, { path: "/api/personas", headers });
    const { personas } = JSON.parse(result.body);
    assert.deepEqual(personas.find((p: { id: string }) => p.id === "luna").permission, {
      explicitlyDisabled: true, conflict: false, needsConfirmation: false, effectiveEnabled: false
    });
    assert.equal(personas.find((p: { id: string }) => p.id === "sol").autoMemory.enabled, true);
  } finally {
    await stopSidecar(child);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
