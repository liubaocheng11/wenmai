# 文脉 (wenmai) — 大纲驱动的长时写作智能体 · 设计文档

- **日期**: 2026-07-11
- **状态**: 已获用户批准，待复核后进入实现计划
- **项目名**: wenmai（文脉）
- **定位**: 跑在个人 Mac 上的常驻写作引擎——给大纲和喂养素材，用 Claude 自动逐场景铺开长篇；通过飞书随时发指令操舵；本地 Web 编辑器用于看稿、精修、管理素材。

---

## 1. 需求与关键决策

| 维度 | 决策 | 理由 |
|---|---|---|
| 喂养方式 | **RAG（检索增强）为主干**，纯上下文投喂作为"手动钉选"补充；不做微调 | 个人素材量不足以微调；RAG 成本低、素材即时增删、能抓具体笔法 |
| 写作工作流 | 用户给大纲，AI **自动铺开正文**，用户可对结果**定向调优** | 大纲驱动 + 异步操舵，非阻塞式逐段共写 |
| 运行形态 | **长时运行**的常驻写作引擎，可连写数小时；用户异步操舵 | 需独立 worker 进程 + 检查点 + 预算护栏 |
| 用途/部署 | **个人本地工具**（Mac），数据存本机，无登录/多用户 | 最轻，重活与数据都在本地 |
| 生成模型 | **Claude API**（Opus/Sonnet） | 中文文学质量顶、长上下文、指令遵循好 |
| 主界面 | **编辑器为中心 + AI 侧栏**（Scrivener 风） | 适合大纲→铺开→逐段改 |
| 远程通道 | **飞书 Bot**，事件订阅**长连接模式**（WebSocket） | 本地机器无需公网回调/穿透；随时随地发指令；天然带通知。App ID/Secret 已就绪 |
| 向量栈 | **本地 embedding（bge-m3 / Ollama）+ LanceDB** | 素材不出本机、零 embedding API 成本；LanceDB 嵌入式、TS 原生、文件落盘 |
| 修订产物 | 定向修改默认**两版并存**待用户选择 | 安全，不丢原稿 |

---

## 2. 进程拓扑

三个进程，PM2 托管，共享磁盘上的 SQLite + LanceDB + markdown 稿件：

```
┌─────────────┐   飞书长连接(WS,无需公网)   ┌──────────────┐
│  飞书云       │◀──────────────────────────▶│ apps/worker  │  常驻进程
└─────────────┘   指令入队 / 进度回推        │  ├ 写作引擎循环 │
                                            │  ├ 飞书监听器   │
┌─────────────┐   localhost HTTP + SSE      │  └ 本地控制API  │
│ apps/web     │◀──────────────────────────▶│              │
│ (Next.js UI) │   看稿/精修/导素材/看进度     └──────┬───────┘
└─────────────┘                                    │ 读写
                                        ┌───────────┴──────────┐
                                        │ SQLite(元数据/指令队列/ │
                                        │ 运行态) · LanceDB(向量) │
                                        │ manuscript/*.md(正文)   │
                                        └──────────────────────┘
```

写作引擎必须是独立常驻 worker，不放在 Next.js 请求生命周期内。

---

## 3. 组件边界（pnpm monorepo）

| 包 | 职责 | 主要依赖 |
|---|---|---|
| `packages/core` | 领域模型 + 存储层：Project / Outline(幕-章-场景树) / Scene 正文 / Character / Worldbuilding / StyleSample / PlotDevice；SQLite 元数据仓库 + 文件系统正文仓库 | better-sqlite3 |
| `packages/rag` | 喂养管线（导入→清洗→分块→按类型分类→bge-m3 向量化→LanceDB）+ 检索器（按写作意图取 typed top-k，拼参考块） | LanceDB, Ollama(bge-m3) |
| `packages/engine` | 自主写作循环 + 预算/节奏控制 + 操舵消费 + 事件总线 | core, rag, Anthropic SDK |
| `packages/feishu` | 长连接事件→标准 Command 映射；出站进度/片段/审批卡片 | @larksuiteoapi/node-sdk |
| `apps/worker` | 常驻进程，装引擎循环 + 飞书监听 + 本地控制 API(HTTP/SSE) | 上面全部 |
| `apps/web` | Next.js 编辑器 UI：左场景树 / 中正文编辑器 / 右 AI 面板(指令·参考·进度·成本·生成控制) + 导入素材 | core(读), worker API |

**隔离原则**：`core` 不知道 Claude；`engine` 不知道飞书；`feishu` 只产出标准 `Command`。每个包可独立测试。

---

## 4. 领域模型（core）

- **Project**：一部作品的根，含全局设定（题材、总基调、默认视角、目标字数）。
- **Outline**：幕(Act) → 章(Chapter) → 场景(Scene) 树；每个 Scene 节点有节拍描述(beat)、涉及人物、地点、目标。
- **Scene 正文**：markdown 文件（`manuscript/<chapter>/<scene>.md`），git 友好；配一段滚动摘要（供后续前情）。
- **Character / Worldbuilding / StyleSample / PlotDevice**：设定库，既供人查看编辑，也作为 RAG 检索源。
- 存储：元数据、运行态、指令队列在 SQLite；正文在文件系统；向量在 LanceDB。

---

## 5. 喂养（RAG）——"懂小说"的分类检索

**导入管线**：txt/md/epub/docx → 清洗 → 分块 → **分类打标**（人物设定 / 世界观 / 文风样本 / 情节桥段 / 通用）→ bge-m3 向量化 → LanceDB upsert。

**检索器**：写某场景时，按写作意图组多路查询——分别取「相关文风样本 + 相关桥段 + 涉及人物设定 + 世界观约束」，各取 top-k，拼成结构化参考块。比通用单路语义检索准得多。素材随时增删即时生效。

**手动钉选**（纯上下文补充）：允许临时钉住某段范文原文直接进上下文，作为 RAG 的补充。

---

## 6. 自主写作循环（engine 核心）

```
loop:
  scene = 大纲里下一个未写场景
  ctx   = 大纲节拍 + 前情摘要 + RAG 参考块 + 活跃导向指令 + 文风样本
  text  = Claude(ctx)                 // 流式
  存 scene.md + 自动生成本场景摘要      // 供后续前情
  checkpoint(run_state)               // 落盘，可断点续写
  drain 指令队列                       // ← 操舵在这里生效
  预算/节奏检查 → 到顶则暂停 + 飞书通知
```

- **断点续写**：run_state 落盘；进程重启后从最后未写场景幂等继续。
- **滚动前情摘要**：避免长篇上下文爆炸——不把全文塞进去，只带摘要 + 检索片段。
- **prompt caching**：大纲/人物/世界观/文风作为缓存前缀，降 token 成本（走 claude-api 技能规范）。

---

## 7. 操舵模型（飞书 / Web 统一）

指令队列为 SQLite 表：
`commands(id, source[web|feishu], type, payload, status[pending|consumed|done], created_at, consumed_at)`

引擎在**检查点**消费：

| 指令类型 | 例子 | 处理 |
|---|---|---|
| `directive` 全局导向(持久) | "整体基调转暗""放慢节奏""换第一人称" | 写入 `run_state.active_directives`，影响后续所有生成 |
| `revise` 定向修改(一次性) | "重写第3章场景2，加冲突" | 入队修订任务：重生成该场景 → 出 diff → **两版并存**，待用户选保留/替换 |
| `pause` / `resume` / `status` / `set_pace` | | 控制引擎节奏与状态 |

**飞书自然语言映射**：规则匹配 + Claude 兜底，将消息映射为上述类型，回一张确认卡片。进度 / 片段预览 / 成本告警 / 需人工确认，均用飞书交互卡片回推。

---

## 8. 长时健壮性 & 错误处理

- 每场景重试 + 指数退避；连续失败 → 暂停 + 飞书告警（不静默跳过）。
- 成本 / token 预算护栏；到顶停机并飞书通知。
- **需注意条件**（检测到情节矛盾 / 同一场景改了 N 次 / 预算将尽）→ 飞书审批卡片，等用户拍板再继续。
- 飞书断连由 SDK 自动重连，其间指令在云侧缓冲。
- Ollama 不可用 → 导入排队、检索优雅降级（跳过参考并告警），不阻断写作主流程。

---

## 9. 前端（apps/web）

编辑器为中心的本地 Web UI：
- **左**：幕-章-场景树，显示各场景写作状态（未写 / 生成中 / 已写 / 待选修订）。
- **中**：正文编辑器，正文连续呈现，可手改。
- **右**：AI 面板——发指令、看本场景检索到的参考、看进度/成本、生成控制（开始/暂停/节奏）。
- **素材导入**：拖拽文件 → 分类 → 入库进度。
- 与 worker 本地控制 API（localhost HTTP）通信，SSE 实时接生成流与进度事件。
- 修订两版并存：提供 diff 视图，选保留/替换/并存。

---

## 10. 测试策略

- `core`：内存 SQLite 单测仓库。
- `rag`：分块/分类单测 + 固定语料的检索集成测试。
- `engine`：mock Anthropic 客户端，确定性验证循环 / 断点续写 / 操舵 / 预算。
- `feishu`：mock 事件 → 指令映射单测。
- 门禁：`tsc --noEmit` + `build` 双绿；测试用 vitest；无重量级 e2e。

---

## 11. 技术栈汇总

- 语言/构建：TypeScript，pnpm workspaces monorepo。
- UI：Next.js（App Router）。
- Worker：Node 常驻进程，PM2 托管。
- 存储：better-sqlite3（元数据/队列/运行态）、文件系统（正文 md）、LanceDB（向量）。
- 生成：Anthropic SDK（Claude Opus/Sonnet）+ prompt caching。
- Embedding：bge-m3 via Ollama（本地）。
- 远程：@larksuiteoapi/node-sdk 长连接事件订阅 + im 消息/交互卡片。

---

## 12. 开放/后续（非本期）

- 微调（fine-tune）作为 v2 可选增强，仅当积累足量成对训练数据时考虑。
- 穿透 Web UI 远程深度编辑（Tailscale/Cloudflare Tunnel）作为飞书之外的可选补充。
- 多作品/多用户、云部署——当前明确不做。
