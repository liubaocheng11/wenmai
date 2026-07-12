# 文脉 (wenmai)

跑在本机的**长时写作智能体**：给它大纲和喂养素材，它用 Claude 自动逐场景铺开长篇小说；你可以在网页里深度编辑、在飞书里远程操舵，写作过程实时可见、可暂停、可断点续写。

个人本地工具 · 数据全在本机 · 三个客户端（命令行 / 网页 / 飞书）共用同一个常驻引擎。

---

## 能做什么

- **大纲驱动自动铺开**：给幕→章→场景大纲，引擎按序生成正文，滚动维护前情摘要，断点可续写。
- **RAG 喂养**：导入范文/设定/桥段，自动切片→分类（人物/世界观/文风/桥段）→本地 bge-m3 向量化→LanceDB；写作时按场景意图分类型检索，注入生成。
- **操舵**：全局导向（"整体基调转暗"，持久影响后续）、定向修订（对某场景出修订版，**两版并存**待你选）、暂停/续写。
- **三客户端同构**：都接同一个 worker HTTP/SSE API。
  - **网页**：编辑器为中心——场景树（状态可视）、正文实时流、AI 侧栏、素材导入、修订对照。
  - **飞书**：私聊机器人远程遥控（裸文=导向；`/写`·`/暂停`·`/状态`·`/改`），进度实时推回。
  - **命令行**：脚本化 `import-outline`/`write`/`steer`/`ingest`/`revisions`/`promote`。

---

## 架构

```
┌─────────────┐  飞书长连接(WS)   ┌──────────────────────────┐
│  飞书云       │◀────────────────▶│ apps/feishu-bridge        │
└─────────────┘                   └───────────┬──────────────┘
                                              │ HTTP/SSE
┌─────────────┐   HTTP + EventSource          ▼
│ apps/web     │◀───────────────────▶┌──────────────────────────┐
│ (Next.js)    │                     │ apps/worker（常驻）        │
└─────────────┘                     │  ├ WritingEngine 生成循环  │
┌─────────────┐   HTTP              │  ├ CommandRepo 操舵队列    │
│ apps/cli     │◀──(也可直接开库)────▶│  ├ EventBus → SSE          │
└─────────────┘                     │  └ 控制 API /status /start │
                                    │     /steer /events /outline│
                                    └───────────┬──────────────┘
                                                │ 读写
                                    ┌───────────┴──────────────┐
                                    │ SQLite(元数据/队列/运行态) │
                                    │ LanceDB(向量) · md(正文)   │
                                    └──────────────────────────┘
        生成→Claude API   ·   向量→bge-m3(Ollama, 本机)
```

worker 是唯一数据源与事件源；CLI / 网页 / 飞书都是它的客户端。

---

## 包结构（npm workspaces monorepo）

| 包 | 职责 |
|---|---|
| `packages/core` | 领域模型 + SQLite + 大纲树/场景/正文存储/修订版本 |
| `packages/engine` | 生成循环（断点续写/前情滚动）· 操舵队列（directive/revise 两版并存/pause）· 事件总线 · WorkerController · Claude 客户端（流式 + prompt caching） |
| `packages/rag` | 切片 · 分类 · bge-m3 向量化(Ollama) · LanceDB · 分类型检索 |
| `packages/feishu` | 消息意图解析 + 事件→飞书文案（纯逻辑） |
| `apps/worker` | 常驻 node:http 控制服务（引擎宿主 + SSE） |
| `apps/web` | Next.js 写作台（纯 HTTP 客户端，不依赖 core/engine） |
| `apps/cli` | `wenmai` 命令行 |
| `apps/feishu-bridge` | 飞书长连接 ↔ worker |

---

## 快速开始

### 依赖
- Node 20+（本仓库用 **npm workspaces**）
- 写作需 **Claude API Key**（`ANTHROPIC_API_KEY`）
- 喂养/检索需本机 **Ollama** + `ollama pull bge-m3`（没有则跳过 RAG，照常写）
- 飞书遥控需飞书自建应用（App ID/Secret，开启长连接事件订阅 + `im:message` 权限）

### 安装与构建
```bash
npm install
npm run build --workspaces --if-present
```

### 建一部作品（大纲 JSON）
```bash
npx tsx apps/cli/src/main.ts import-outline --data ./data --file outline.json
# outline.json: { "project": {title,genre,tone,pov}, "acts":[{title,chapters:[{title,scenes:[{title,beat,location,goal,characterIds}]}]}] }
```

### 起 worker（常驻引擎 + 控制 API，默认端口 4319）
```bash
ANTHROPIC_API_KEY=sk-... WENMAI_DATA=./data node apps/worker/dist/main.js
```

### 起网页写作台
```bash
cd apps/web && npm run start          # 或开发态：npm run dev  → http://localhost:3000
```

### 起飞书 bridge（可选，远程遥控）
```bash
WENMAI_FEISHU_APP_ID=cli_... WENMAI_FEISHU_APP_SECRET=... node apps/feishu-bridge/dist/main.js
```

> **PM2 可选**：装了 PM2 可 `pm2 start ecosystem.config.cjs` 一把托管 worker+bridge；没装就如上用 `node` 直跑。

### 也可全程命令行
```bash
npx tsx apps/cli/src/main.ts ingest --data ./data --file 红楼梦片段.txt   # 喂养(需 Ollama)
npx tsx apps/cli/src/main.ts write  --data ./data --max 3                # 自动写(需 API key)
npx tsx apps/cli/src/main.ts status --data ./data
npx tsx apps/cli/src/main.ts steer  --data ./data --directive "整体基调转暗"
npx tsx apps/cli/src/main.ts revisions --data ./data --scene <sceneId>
npx tsx apps/cli/src/main.ts promote  --data ./data --scene <sceneId> --rev rev-1
```

### 飞书里怎么说话
- 直接发一句话 = 全局导向（如「整体基调转暗」「慢一点」）
- `/写 [N]` 开始写作（可选最多 N 个场景）· `/暂停` · `/状态` · `/改 <场景id> <修改要求>` · `/帮助`

---

## 配置（环境变量）

| 变量 | 默认 | 说明 |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | 必填（写作）。 |
| `WENMAI_MODEL` | `claude-opus-4-8` | 主生成模型。 |
| `WENMAI_SUMMARY_MODEL` | `claude-haiku-4-5` | 前情摘要模型。 |
| `WENMAI_MAX_TOKENS` | `8000` | 单场景最大输出。 |
| `WENMAI_DATA` | `./data` | 数据目录（SQLite/向量/正文）。 |
| `WENMAI_PORT` | `4319` | worker 端口。 |
| `WENMAI_OLLAMA_URL` | `http://localhost:11434` | Ollama 地址。 |
| `WENMAI_EMBED_MODEL` | `bge-m3` | 向量模型。 |
| `WENMAI_FEISHU_APP_ID` / `_SECRET` | — | 飞书自建应用凭证（bridge）。 |
| `WENMAI_FEISHU_CHAT_ID` | — | 事件默认推送对话（不填则推给最近来消息的对话）。 |
| `WENMAI_WORKER_URL` | `http://localhost:4319` | bridge/web 指向的 worker 地址。 |
| `NEXT_PUBLIC_WORKER_URL` | `http://localhost:4319` | 网页指向的 worker 地址。 |

### 换模型 / 换 provider（DeepSeek 等）

默认用 Claude（`WENMAI_PROVIDER=anthropic`）。若 Anthropic 在你所在地区被限制（写作报 403 `Request not allowed`），切到任意 **OpenAI 兼容** provider（DeepSeek / Kimi / Qwen / 本地）：

| 变量 | 说明 |
|---|---|
| `WENMAI_PROVIDER` | `anthropic`（默认）｜ `openai` ｜ `deepseek` |
| `WENMAI_OPENAI_BASE_URL` | OpenAI 兼容端点，默认 `https://api.deepseek.com` |
| `WENMAI_OPENAI_API_KEY` | 该 provider 的 key |
| `WENMAI_MODEL` | 模型名（DeepSeek: `deepseek-chat`；Claude: `claude-opus-4-8`） |
| `WENMAI_SUMMARY_MODEL` | 摘要模型（缺省=主模型） |

DeepSeek 示例（切过去后不再需要 `ANTHROPIC_API_KEY`）：
```bash
export WENMAI_PROVIDER=deepseek
export WENMAI_OPENAI_API_KEY=sk-...       # DeepSeek 平台 key
export WENMAI_MODEL=deepseek-chat
bash scripts/run-all.sh
```

---

## 开发

```bash
npm test                                   # vitest（后端纯逻辑单测，96 用例）
npx tsc --noEmit -p packages/<pkg>/tsconfig.json   # 类型检查
npm run build --workspaces --if-present    # 全量构建
```

约定：核心逻辑走 TDD（红→绿）+ 每步一提交；外部/胶水层（Claude/Ollama/LanceDB/飞书 SDK/HTTP/UI）以 `tsc` + 构建 + 冒烟为门禁，不做网络单测。设计与分期实现计划见 `docs/superpowers/`。

---

## 数据与隐私

- 全部本地：SQLite（元数据/指令队列/运行态）、LanceDB（向量）、markdown（正文）都在 `WENMAI_DATA` 目录。
- 向量化用本机 Ollama 的 bge-m3，素材不出本机。
- 正文生成走 Claude API（会把大纲/前情/参考发给 Anthropic）。
- worker 控制 API 为本机 localhost，CORS `*` 仅适用于本地；勿直接暴露公网。

---

## 状态

P1–P7 全部完成：core / engine / rag / feishu 四包 + cli / worker / web / feishu-bridge 四应用；96 测试绿、全包构建通过。

**留待增强**：网页正文 token 级流式（现为场景级刷新）· SSE 断线补发(last-event-id) · 多项目切换 · 编辑器手改与引擎写入的脏态保护 · LLM 自然语言意图 · 微调(v2)。
