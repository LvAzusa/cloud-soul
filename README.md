<div align="center">
  <img src="./assets/logo.svg" alt="CloudSoul Logo" width="84" height="84" />
  <h1>CloudSoul · 云端人设与记忆资源库</h1>
  <p><strong>Bring your AI persona, memories, and assets across every device via S3.</strong></p>
  <p>
    <img src="https://img.shields.io/badge/version-0.5.2-7c5cff?style=flat-square" alt="Version 0.5.2" />
    <img src="https://img.shields.io/badge/Node.js-%3E%3D22.5.0-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 22.5.0" />
    <img src="https://img.shields.io/badge/Cloudflare%20Workers-PWA-f38020?style=flat-square&logo=cloudflare&logoColor=white" alt="Cloudflare Workers PWA" />
    <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" />
  </p>
</div>

基于 **Local-First（本地优先）+ 通用 S3 兼容对象存储增量同步** 的 Google Antigravity 插件，并配套基于 **Cloudflare Workers + R2** 的移动端 PWA（星云手账）。多台电脑与手机只需共用同一个 S3 兼容 Bucket（Cloudflare R2 / 阿里云 OSS / 腾讯云 COS / MinIO / AWS S3），即可在严格隔离的独立库中同步人设卡、分层记忆、羁绊关系、时间轴、分类图库与语音/推送配置。

---

## 核心能力

### 1. 独立人设库、工作区绑定与本机语气覆写
- 支持全局默认人设、工作区独立绑定/禁用、历史版本快照回滚；控制台可自动发现 Antigravity 项目文件夹并过滤 scratch 临时目录。
- **双轨人设卡（v0.5.1）**：支持在完整 `systemPrompt`（桌面工作与通用兜底）之外单独配置精简 `chatSystemPrompt`（手机 PWA 聊天专用，留空自动回退），把桌面工作准则与手机日常陪伴彻底解耦。
- **羁绊与关系档案**（亲密度 `0–100`、关系称谓、心境与印象）随人设云端同步，支持通过 `persona_relationship_update` 自然演进。
- **本机语气与称呼覆写**（原设 / 办公克制 / 居家贴贴 / 专注干练 / 深夜温柔 / 自定义）严格仅存本机，绝不上传云端。

### 2. 三层云端记忆（L0 / L1 / L2）与跨端接力
- `core`：会话开始自动注入的核心记忆。
- `topic`：按主题组织的结构化记忆索引。
- `journal`：按设备分片（`events/<deviceId>/<YYYY-MM>.jsonl`）只追加日志，多端并发零合并冲突；支持按天分组、本地 `HH:mm` 自动补全、`最新优先 / 最早优先` 排序与 FTS5 检索。
- 统一自动记忆策略，支持按人设独立开关与调灵敏度，通过 `memory_auto_record` 自主记录重要回忆并自动去重。
- **跨端接力（Session Handoff）**：支持桌面端与移动端一键 AI 提炼当前对话与近期手记，生成续聊快照跨设备交接。

### 3. A+B 分类资源库与表情包情绪工作室
- 按 SHA-256 内容寻址（CAS）去重，图片自动生成 ~25 KB 轻量 WebP 缩略图秒开画廊，原图按需拉取，支持安全清理已上云原图缓存与 `Ctrl+V` 剪贴板弹窗确认上传。
- 内置 **衣橱 / 表情包 / 自定义分类** 结构、表情包情绪标签、批量 AI 分类、记忆↔资源双向关联，并在桌面端与 PWA 间通过 R2/S3 同步；对话中支持 `S#` 表情短码减少 Token 消耗。

### 4. 声线与表达工坊（TTS / STT）
- 纯云端 API 驱动，支持 **Gemini TTS**、**阿里云 DashScope Qwen3-TTS** 与 **OpenAI 兼容 TTS**（含备用故障转移），以及基于多模态/音频接口的 **STT 语音转写**。
- 支持情感导演模式（`emotionMode`）、参考音频声线分析、自定义音色设计与复刻（Qwen3-TTS VD/VC）及在线模型列表拉取。
- **按人设独立管理与沉浸表达（v0.5.0–v0.5.1）**：保留全局默认配置，支持为不同人设独立覆盖音色、表达风格、**4 档括号动作（默认 `纯聊天` 禁括号）**、自然多气泡连发、回复篇幅、系统 Emoji 控制与语音触发策略，并在控制台直观展示每位人设当前生效的声线与置顶全局音色。

### 5. 主动陪伴 Web Push
- 内置纯 WebCrypto 实现的 **RFC 8291 (`aes128gcm`) + RFC 8292 (`VAPID ES256`)** Web Push 加密发送，零第三方推送中转依赖；移动端 Worker 通过 Cron（`*/30 * * * *`）定时调度。
- 支持显式多设备 / 多人设订阅绑定、全局免打扰时段与每日配额，以及 **按人设独立管理** 主动推送开关、每日上限、冷却时间与免打扰覆写。
- 提供三档隐私模式：`private`（仅通用提醒）、`persona_only`（仅显示人设名）与 `preview`（显示正文预览）。

### 6. 低开销钩子与增量同步引擎
- `SessionStart` 本地秒开注入（默认 `compact` 精简省流模式，支持 `compact` / `full` 切换与可视化 Token 占比分析），采用前缀缓存友好结构，云端同步使用 2 分钟防抖后台 worker。
- `PreInvocation` 常规轮次零 DB IO 早退，长对话轻量注入身份锚与本机语气防漂移。
- `syncAll()` 合并为单次 `ListObjects` + ETag 增量缓存，结合轻量投影、双阶段加载与懒启动，大幅降低 R2 / S3 API 请求数。

### 7. Sidecar 空间自适应控制台
- 涵盖 **空间总览、人设卡、记忆与接力、分类资源库、声线与表达工坊、API 总览、云端存储、移动端 PWA** 八大模块。
- 内置 **6 套主题预设**（`ethereal` / `studio` / `editorial` / `neon` / `hydrogen` / `carbon`）与自定义工作室、统一纤细线性 SVG 图标、加密 API 凭证金库、本地二维码渲染及一键配对码导入/导出。

---

## 移动端 PWA（CloudSoul · 星云手账）

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/LvAzusa/cloud-soul/tree/main/pwa)

与桌面端共用同一个 S3/R2 Bucket（`per-persona-v2` 布局），以单个 Cloudflare Worker + Static Assets 提供手机与平板体验：

- **Liquid Glass + 陪伴氛围界面**：完整适配 iPhone / iPad 独立主屏模式、安全区与动态状态栏色，内置同款 6 套主题预设。
- **高可用对话、自然多气泡与抗漂移**：支持多模型主备路由、指数退避重试、冷却熔断、SSE 实时状态条与半途断流保护（`partial_error`）；支持自然多气泡短句连发（`bubble_break` / `bubbles[]`，不硬拆单句且支持情绪爆发连击）、历史视图抗舞台剧括号与系统 Emoji 传染（`ban` 档支持流式物理拦截）、表情包防首项偏置，以及长按菜单一键「换短句无动作重说」止损；云端会话支持滚动摘要、图片剥离与版本化合并。
- **星云消息中心与多人设群聊（PWA 端专属）**：支持多人设同群互动、在场成员公开简介注入防设定串台、角色节奏导演（`lead` / `riff` / `react` 主回应与短插嘴错落接力）、头像+短名 Liquid Glass 快速 `@` 工具栏、双层不可变头像秒开缓存（SW + RAM `blob:` 预解码）、单调 `seq` 与 `historyEpoch`、双阶段消息加载、3×2 气泡操作面板，以及按边 CAS 演进的社交关系图谱（`social-graph` v2，桌面控制台提供只读/管理与同步配合）。
- **语音、图库与手记协同**：内置 TTS/STT 语音互动、衣橱/表情包/壁纸联动、手记时间轴、画廊上传与分类浏览，并可接收主动 Web Push 提醒。
- **一键部署流程**：
  1. 点击上方 **Deploy to Cloudflare** 按钮，授权 GitHub / Cloudflare，创建或绑定 R2 桶并保持绑定名为 `VAULT_BUCKET`。
  2. 在 Cloudflare Worker **Settings → Variables and Secrets** 中添加 `PWA_CONFIG_KEY`（与桌面控制台 **移动端 PWA** 标签生成的本地密钥一致）。
  3. 在桌面控制台 **移动端 PWA** 标签填写 Worker 访问地址，点击 **「线上体检」**，保存并加密推送运行时配置。
  4. 手机扫码打开并添加到主屏幕（完整说明与 Wrangler CLI 部署方式见 [pwa/README.md](./pwa/README.md)）。

> **权限边界**：移动端故意不开放直接归档/删除能力。归档记忆、归档资源、设为头像、修改或删除人设等高风险操作会写入 R2 审批队列，由桌面控制台通过多阶段 CAS 审批状态机与操作回执库确认后执行。

---

## 环境要求

- **Google Antigravity**
- **Node.js >= 22.5.0**（使用原生 `node:sqlite`）

## 安装与更新

### 方式一：下载 Release 预编译包（推荐，免编译）

从 [GitHub Releases](https://github.com/LvAzusa/cloud-soul/releases/latest) 下载最新的 `cloud-soul.tar.gz`，解压到 Antigravity 插件目录后重启即可：

- **Windows (PowerShell)**：
  ```powershell
  $dir = "$env:USERPROFILE\.gemini\config\plugins\cloud-soul"
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  curl.exe -fL "https://github.com/LvAzusa/cloud-soul/releases/latest/download/cloud-soul.tar.gz" -o "$env:TEMP\cloud-soul.tar.gz"
  tar -xzf "$env:TEMP\cloud-soul.tar.gz" -C $dir
  ```
- **macOS / Linux**：
  ```sh
  dir="$HOME/.gemini/config/plugins/cloud-soul"
  mkdir -p "$dir"
  curl -fL "https://github.com/LvAzusa/cloud-soul/releases/latest/download/cloud-soul.tar.gz" | tar -xz -C "$dir"
  ```

更新时重新执行上述命令覆盖目录即可。本地数据位于 `~/.gemini/antigravity/plugin_data/cloud-soul`，不会被覆盖。

### 方式二：从源码安装

```powershell
git clone https://github.com/LvAzusa/cloud-soul.git
cd cloud-soul
npm install
npm run build
# Windows 自动复制到插件目录（Antigravity 需要实体目录而非 Junction）
powershell -ExecutionPolicy Bypass -File .\scripts\install-plugin.ps1
```

## 多台电脑配对步骤

1. 在第一台电脑打开 `[CloudSoul 控制台](sidecar://cloud-soul/console/)`，进入 **「云端存储」** 填入 Bucket 信息（推荐使用 Cloudflare R2）→ **「保存配置」** → **「测试连通性」** → **「立即双向同步」**。
2. 点击 **「生成配对码」** 并复制。
3. 在第二台电脑安装本插件后，打开控制台 **「云端存储」** 粘贴配对码并点击 **「导入配对码并同步」**，即可拉取同一套人设、全部回忆与资源清单。

## 隐私与安全说明

- **数据完全归你所有**：所有数据仅保存在你的本机与自有 S3/R2 Bucket，本插件与 PWA 均不连接任何第三方中转服务器。
- **凭据加密与隔离**：S3 密钥仅存本机 `config.json`（不写入仓库或日志）；PWA 运行时配置（API 密钥、加盐登录密码哈希、TTS/推送配置）使用 **AES-256-GCM**（基于 `PWA_CONFIG_KEY` 派生密钥）加密后存入 R2，API 状态接口只返回脱敏摘要；后台模型调用支持按用途白名单、上下文开关与每日调用上限隔离。
- **会话与推送安全**：PWA 使用 HMAC 签名 `HttpOnly` Cookie 并嵌入 `authVersion`，桌面端修改密码或执行「一键全员下线」可立即吊销旧会话；Web Push 默认 `private` 模式不暴露正文。
- **配对码提示**：配对码包含完整 S3 访问凭证（以及可选的 PWA 配置信息），请在可信私密渠道传递，切勿公开分享或提交到代码仓库。
- **仅存本机的数据**：本机语气与称呼覆写、工作区绑定及主题配置不会跨设备同步。

## MCP 工具一览

共注册 **24** 个工具，默认严格限定在当前工作区激活的人设库内：

| 分类 | 工具 |
| --- | --- |
| 人设与关系 | `persona_list`、`persona_get`、`persona_save`、`persona_switch`、`persona_bind_workspace`、`persona_relationship_update`、`persona_snapshots` |
| 分层记忆 | `memory_save`、`memory_auto_record`、`memory_search`、`memory_list`、`memory_get`、`memory_archive` |
| 资源库 | `asset_save_file`、`asset_search`、`asset_list`、`asset_fetch` |
| 跨端接力 | `handoff_save`、`handoff_complete`、`handoff_get` |
| 同步与配对 | `sync_now`、`sync_status`、`sync_test_connection`、`sync_pairing_import` |

## 本地开发与离线打包

```powershell
# 桌面插件构建、类型检查与测试
npm install
npm run build
npm run typecheck
npm test

# 移动端 PWA 类型检查与测试（需要 Node >= 22.18 / 24 原生 TypeScript 类型剥离）
cd pwa
npm install
npm run typecheck
node --check public/app.js
npm test
cd ..

# 本机安装 / 增量更新
powershell -ExecutionPolicy Bypass -File .\scripts\install-plugin.ps1

# 生成免编译离线安装包 (release/cloud-soul-bundle.zip)
powershell -ExecutionPolicy Bypass -File .\scripts\pack-release.ps1
```

## 相关文档与许可证

- [PWA 部署与 API 说明](./pwa/README.md)
- [Vault 存储布局规范](./docs/vault-spec.md)
- [MIT License](./LICENSE)
