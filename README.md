# CloudSoul · 云端人设与记忆资源库

> **Bring your AI persona, memories, and assets across every device via S3.**

基于 **Local-First（本地优先）+ 通用 S3 兼容对象存储增量同步** 的 Google Antigravity 插件。多台电脑只需共用一个 S3 兼容 Bucket（Cloudflare R2 / 阿里云 OSS / 腾讯云 COS / MinIO / AWS S3），即可在严格隔离的独立库中同步人设卡、分层记忆、羁绊关系、时间轴与内容寻址资源。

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

更新时重新执行上述命令覆盖目录（本地数据位于 `~/.gemini/antigravity/plugin_data/cloud-soul`，不会被覆盖），或下载新版压缩包解压覆盖即可。

### 方式二：从源码安装

```powershell
git clone https://github.com/LvAzusa/cloud-soul.git
cd cloud-soul
npm install
npm run build
# Windows 自动复制到插件目录（Antigravity 需要实体目录而非 Junction）
powershell -ExecutionPolicy Bypass -File .\scripts\install-plugin.ps1
```

## 核心能力

- **独立人设库、工作区绑定与本机语气覆写**：
  - 支持全局默认人设、工作区独立绑定/禁用、历史版本快照回滚。
  - **羁绊与关系档案**（亲密度 `0–100`、关系称谓、心境与印象）随人设云端同步，并支持人设通过 `persona_relationship_update` 自然演进。
  - **本机语气与称呼覆写**（原设 / 办公克制 / 居家贴贴 / 专注干练 / 深夜温柔 / 自定义）严格仅存本机，绝不上传云端。
- **三层云端记忆（L0 / L1 / L2）+ 自主回忆时间轴**：
  - `core`：会话开始自动注入的核心记忆
  - `topic`：按主题组织的结构化记忆索引
  - `journal`：按设备分片（`events/<deviceId>/<YYYY-MM>.jsonl`）只追加日志，多端并发零合并冲突；支持按天分组、本地 `HH:mm` 自动补全与 `最新优先 / 最早优先` 排序切换
  - 支持 `memory_auto_record` 自主记录重要回忆（可按人设独立开关与调灵敏度）
- **内容寻址资源库（CAS）+ 轻量缩略图懒加载**：
  - 按 SHA-256 去重，图片自动生成 ~25 KB 轻量缩略图秒开画廊，原图按需拉取，支持安全清理已上云原图缓存与 `Ctrl+V` 剪贴板弹窗确认上传。
- **低开销钩子与单次列举增量同步**：
  - `SessionStart` 本地秒开注入（默认 `compact` 精简省流模式，支持 `compact` / `full` 切换与可视化 Token 占比分析），云端同步采用 2 分钟防抖后台 worker。
  - `PreInvocation` 常规轮次零 DB IO 早退，长对话轻量注入身份锚与本机语气防漂移。
  - `syncAll()` 合并为单次 `ListObjects` + ETag 缓存，大幅降低 R2 / S3 API 请求数。
- **Sidecar 可视化控制台**：
  - 6 套 Obsidian 风格主题预设与自定义工作室、统一极简线条 SVG 图标、记忆↔资源双向关联、跨端续聊接力（Session Handoff）与一键配对码导入/导出。

## 隐私与安全说明

- **所有数据仅存储在你自己的本机与 S3 Bucket**，本插件不连接任何第三方中转服务器。
- **S3 密钥仅存本机**（`~/.gemini/antigravity/plugin_data/cloud-soul/config.json`），不会写入代码仓库或日志。
- **配对码包含完整 S3 访问凭证**，请在可信私密渠道传递，切勿公开分享或提交到公开仓库。
- 本机语气与称呼覆写、工作区绑定及主题配置仅存本机，不会跨设备同步。

## 多台电脑配对步骤

1. 在第一台电脑打开 `[CloudSoul 控制台](sidecar://cloud-soul/console/)`，进入 **「云端」** 填入 Bucket 信息（推荐使用 Cloudflare R2）→ **「保存配置」** → **「测试连通性」** → **「立即双向同步」**。
2. 点击 **「生成配对码」** 并复制。
3. 在第二台电脑按上方方式安装本插件后，打开控制台 **「云端」** 粘贴配对码并点击 **「导入配对码并同步」**，即可拉取同一套人设、全部回忆与资源清单。

## 移动端 PWA（Cloudflare Workers 一键部署）

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/LvAzusa/cloud-soul/tree/main/pwa)

无需本地安装 Wrangler：点击上方 **Deploy to Cloudflare** 按钮并按引导授权 GitHub / Cloudflare，创建或绑定 R2 桶并保持绑定名为 `VAULT_BUCKET` 即可完成首次部署。部署后在 Cloudflare 控制台的 Worker **Settings → Variables and Secrets** 中添加 `PWA_CONFIG_KEY`（与控制台 PWA 标签生成的本地密钥一致），然后在桌面控制台 **PWA** 标签填写 Worker 访问地址 → **「线上体检」** → 保存并加密推送 → 手机扫码安装到主屏幕。完整指引见 [PWA 部署说明](./pwa/README.md)。

## 本地开发与离线打包

```powershell
npm install
npm run build
npm test

# 本机安装 / 增量更新
powershell -ExecutionPolicy Bypass -File .\scripts\install-plugin.ps1

# 生成免编译离线安装包 (release/cloud-soul-bundle.zip)
powershell -ExecutionPolicy Bypass -File .\scripts\pack-release.ps1
```

## 许可证

[MIT License](./LICENSE)
