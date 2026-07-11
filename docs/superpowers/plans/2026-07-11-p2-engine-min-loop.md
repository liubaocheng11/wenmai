# P2 引擎最小闭环 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现 `packages/engine`：一个由大纲驱动的写作引擎，能取出下一个未写场景、拼装上下文、调用 Claude 生成正文、写盘并生成滚动摘要、更新运行态，支持断点续写；并提供一个 CLI，能从大纲 JSON 建项目、自动逐场景写完、查看进度。

**Architecture:** `packages/engine` 依赖 `@wenmai/core`（P1）。引擎通过依赖注入拿到 `LlmClient` 抽象——单测用 `FakeLlmClient`（确定性），生产用 `AnthropicLlmClient`（`@anthropic-ai/sdk`，流式 + prompt caching）。`ContextAssembler` 是纯函数（`Project` + 前情摘要 + `Scene` → `{system, prompt}`）。`RunStateRepo` 在引擎侧建自己的 `run_state` 表（引擎领域，不污染 core 的小说结构表）。断点续写靠场景 `status` 持久化 + 启动时把 `generating` 复位为 `unwritten`。`apps/cli` 是薄胶水层，装配真实客户端 + 文件级 DB。

**Tech Stack:** TypeScript (NodeNext ESM), `@wenmai/core`, `@anthropic-ai/sdk`, better-sqlite3, vitest, tsx。

---

## 文件结构

```
wenmai/
  packages/engine/
    package.json                 # @wenmai/engine
    tsconfig.json
    src/
      llm.ts                     # LlmClient 接口 + GenerateRequest/Result 类型
      context.ts                 # assembleSceneContext（纯函数）
      run-state.ts               # run_state 表 + RunStateRepo
      anthropic-client.ts        # AnthropicLlmClient（真实实现，流式+caching）
      engine.ts                  # WritingEngine
      index.ts                   # 公开导出
    test/
      context.test.ts
      run-state.test.ts
      engine.test.ts             # 用 FakeLlmClient
  apps/cli/
    package.json                 # @wenmai/cli（bin: wenmai）
    tsconfig.json
    src/
      main.ts                    # 命令分发：import-outline / write / status
```

**职责边界：** `llm.ts` 只有类型/接口；`context.ts` 纯函数不碰 IO；`run-state.ts` 只管 run_state 表；`anthropic-client.ts` 只碰 SDK；`engine.ts` 编排循环，只依赖注入的抽象；`apps/cli` 只做装配与参数解析。`AnthropicLlmClient` 不写单测（走网络），由 CLI 手动验证。

---

### Task 0: engine 包骨架

**Files:**
- Create: `packages/engine/package.json`
- Create: `packages/engine/tsconfig.json`

- [ ] **Step 1: 写 `packages/engine/package.json`**

```json
{
  "name": "@wenmai/engine",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": { ".": { "import": "./dist/index.js", "types": "./dist/index.d.ts" } },
  "scripts": {
    "build": "tsc -p tsconfig.json"
  },
  "dependencies": {
    "@wenmai/core": "*",
    "@anthropic-ai/sdk": "^0.68.0",
    "better-sqlite3": "^11.1.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.0"
  }
}
```

- [ ] **Step 2: 写 `packages/engine/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "./dist",
    "rootDir": "./src"
  },
  "include": ["src/**/*"]
}
```

- [ ] **Step 3: 安装依赖**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npm install`
Expected: 安装成功，`@anthropic-ai/sdk` 就位，`@wenmai/core` 作为 workspace 链接。若 `@anthropic-ai/sdk@^0.68.0` 解析失败，改用最新可解析版本并在报告里说明。

- [ ] **Step 4: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/engine/package.json packages/engine/tsconfig.json package-lock.json
git commit -m "chore(engine): 包骨架与依赖"
```

---

### Task 1: LlmClient 接口

**Files:**
- Create: `packages/engine/src/llm.ts`

- [ ] **Step 1: 写 `packages/engine/src/llm.ts`（接口 + 类型，无测试）**

```ts
export interface GenerateRequest {
  /** 可缓存的稳定前缀（项目圣经：题材/基调/视角 + 输出约束） */
  system: string;
  /** 本场景的具体指令（前情摘要 + 节拍/目标/人物/地点） */
  prompt: string;
  /** 本次生成的最大 token 数，缺省用客户端默认 */
  maxTokens?: number;
}

export interface GenerateResult {
  text: string;
  usage: { inputTokens: number; outputTokens: number };
}

/** 引擎对大模型的唯一依赖面。单测用假实现，生产用 AnthropicLlmClient。 */
export interface LlmClient {
  /** 生成一个场景的正文 */
  generate(req: GenerateRequest): Promise<GenerateResult>;
  /** 把一段正文概括成 1-2 句，用作后续场景的前情摘要 */
  summarize(sceneText: string): Promise<string>;
}
```

- [ ] **Step 2: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/engine/src/llm.ts
git commit -m "feat(engine): LlmClient 接口"
```

---

### Task 2: 上下文拼装（纯函数，TDD）

**Files:**
- Create: `packages/engine/src/context.ts`
- Test: `packages/engine/test/context.test.ts`

- [ ] **Step 1: 写失败测试 `packages/engine/test/context.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import type { Project, Scene } from '@wenmai/core';
import { assembleSceneContext } from '../src/context.js';

const project: Project = {
  id: 'p1', title: '雨季', genre: '文学', tone: '克制', pov: '第三人称有限',
  targetWords: 80000, createdAt: 1, updatedAt: 1,
};

const scene: Scene = {
  id: 's2', chapterId: 'c1', order: 2, title: '码头', beat: '离别',
  characterIds: ['林', '陈'], location: '港口', goal: '交代两人分离',
  status: 'unwritten', summary: '',
};

describe('assembleSceneContext', () => {
  it('system 含项目圣经与"只输出正文"约束', () => {
    const { system } = assembleSceneContext({ project, scene, priorSummaries: [] });
    expect(system).toContain('雨季');
    expect(system).toContain('克制');
    expect(system).toContain('第三人称有限');
    expect(system).toMatch(/只输出正文|不要.*(前言|解释|meta)/);
  });

  it('prompt 含本场景节拍/目标/地点/人物', () => {
    const { prompt } = assembleSceneContext({ project, scene, priorSummaries: [] });
    expect(prompt).toContain('离别');
    expect(prompt).toContain('交代两人分离');
    expect(prompt).toContain('港口');
    expect(prompt).toContain('林');
    expect(prompt).toContain('陈');
  });

  it('有前情摘要时 prompt 含之，且按序', () => {
    const { prompt } = assembleSceneContext({
      project, scene, priorSummaries: ['第一场：两人相遇', '第二场：起了争执'],
    });
    const iFirst = prompt.indexOf('两人相遇');
    const iSecond = prompt.indexOf('起了争执');
    expect(iFirst).toBeGreaterThan(-1);
    expect(iSecond).toBeGreaterThan(iFirst);
  });

  it('无前情摘要时不崩且不含"前情"段标题', () => {
    const { prompt } = assembleSceneContext({ project, scene, priorSummaries: [] });
    expect(prompt).not.toContain('【前情提要】');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine/test/context.test.ts`
Expected: FAIL —「Cannot find module '../src/context.js'」。

- [ ] **Step 3: 写 `packages/engine/src/context.ts`**

```ts
import type { Project, Scene } from '@wenmai/core';

export interface SceneContextInput {
  project: Project;
  scene: Scene;
  /** 已写场景的摘要，按全局顺序 */
  priorSummaries: string[];
}

export interface SceneContext {
  system: string;
  prompt: string;
}

export function assembleSceneContext(input: SceneContextInput): SceneContext {
  const { project, scene, priorSummaries } = input;

  const system = [
    `你是一位小说家，正在创作长篇小说《${project.title}》。`,
    `题材：${project.genre || '未指定'}。`,
    `总基调：${project.tone || '未指定'}。`,
    `叙事视角：${project.pov || '未指定'}。`,
    '要求：只输出这一场景的正文，不要前言、解释、标题或任何 meta 说明。保持风格与基调一致。',
  ].join('\n');

  const parts: string[] = [];
  if (priorSummaries.length > 0) {
    parts.push('【前情提要】');
    priorSummaries.forEach((s, i) => parts.push(`${i + 1}. ${s}`));
    parts.push('');
  }
  parts.push('【本场景】');
  if (scene.title) parts.push(`标题：${scene.title}`);
  parts.push(`节拍：${scene.beat || '（未指定）'}`);
  parts.push(`目标：${scene.goal || '（未指定）'}`);
  parts.push(`地点：${scene.location || '（未指定）'}`);
  parts.push(`涉及人物：${scene.characterIds.length ? scene.characterIds.join('、') : '（未指定）'}`);
  parts.push('');
  parts.push('请写出这一场景的正文。');

  return { system, prompt: parts.join('\n') };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine/test/context.test.ts`
Expected: PASS（4 passed）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/engine/src/context.ts packages/engine/test/context.test.ts
git commit -m "feat(engine): 场景上下文拼装"
```

---

### Task 3: 运行态 RunStateRepo（TDD）

**Files:**
- Create: `packages/engine/src/run-state.ts`
- Test: `packages/engine/test/run-state.test.ts`

- [ ] **Step 1: 写失败测试 `packages/engine/test/run-state.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { openDb } from '@wenmai/core';
import { RunStateRepo } from '../src/run-state.js';

describe('RunStateRepo', () => {
  it('首次 get 返回 idle 且计数为 0（惰性建默认）', () => {
    const repo = new RunStateRepo(openDb());
    const rs = repo.get('p1');
    expect(rs.status).toBe('idle');
    expect(rs.scenesWritten).toBe(0);
    expect(rs.inputTokens).toBe(0);
    expect(rs.outputTokens).toBe(0);
  });

  it('setStatus 持久化', () => {
    const repo = new RunStateRepo(openDb());
    repo.setStatus('p1', 'running');
    expect(repo.get('p1').status).toBe('running');
  });

  it('recordScene 累加场景数与 token', () => {
    const repo = new RunStateRepo(openDb());
    repo.recordScene('p1', { inputTokens: 100, outputTokens: 200 });
    repo.recordScene('p1', { inputTokens: 50, outputTokens: 80 });
    const rs = repo.get('p1');
    expect(rs.scenesWritten).toBe(2);
    expect(rs.inputTokens).toBe(150);
    expect(rs.outputTokens).toBe(280);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine/test/run-state.test.ts`
Expected: FAIL —「Cannot find module '../src/run-state.js'」。

- [ ] **Step 3: 写 `packages/engine/src/run-state.ts`**

```ts
import type { DB } from '@wenmai/core';

export type RunStatus = 'idle' | 'running' | 'paused';

export interface RunState {
  projectId: string;
  status: RunStatus;
  scenesWritten: number;
  inputTokens: number;
  outputTokens: number;
  updatedAt: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS run_state (
  project_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'idle',
  scenes_written INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
`;

function rowToRunState(r: any): RunState {
  return {
    projectId: r.project_id,
    status: r.status,
    scenesWritten: r.scenes_written,
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
    updatedAt: r.updated_at,
  };
}

export class RunStateRepo {
  constructor(private db: DB) {
    this.db.exec(SCHEMA);
  }

  /** 取运行态；不存在则惰性建默认行并返回 */
  get(projectId: string): RunState {
    const row = this.db.prepare(`SELECT * FROM run_state WHERE project_id = ?`).get(projectId);
    if (row) return rowToRunState(row);
    this.db
      .prepare(`INSERT INTO run_state (project_id, updated_at) VALUES (?, ?)`)
      .run(projectId, Date.now());
    return rowToRunState(
      this.db.prepare(`SELECT * FROM run_state WHERE project_id = ?`).get(projectId)
    );
  }

  setStatus(projectId: string, status: RunStatus): void {
    this.get(projectId); // 确保行存在
    this.db
      .prepare(`UPDATE run_state SET status = ?, updated_at = ? WHERE project_id = ?`)
      .run(status, Date.now(), projectId);
  }

  /** 记一个已写场景：场景数 +1，累加 token */
  recordScene(projectId: string, usage: { inputTokens: number; outputTokens: number }): void {
    this.get(projectId);
    this.db
      .prepare(
        `UPDATE run_state
         SET scenes_written = scenes_written + 1,
             input_tokens = input_tokens + ?,
             output_tokens = output_tokens + ?,
             updated_at = ?
         WHERE project_id = ?`
      )
      .run(usage.inputTokens, usage.outputTokens, Date.now(), projectId);
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine/test/run-state.test.ts`
Expected: PASS（3 passed）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/engine/src/run-state.ts packages/engine/test/run-state.test.ts
git commit -m "feat(engine): RunStateRepo（运行态/断点计数）"
```

---

### Task 4: WritingEngine（TDD，用 FakeLlmClient）

**Files:**
- Create: `packages/engine/src/engine.ts`
- Test: `packages/engine/test/engine.test.ts`

- [ ] **Step 1: 写失败测试 `packages/engine/test/engine.test.ts`**

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  openDb, ProjectRepo, OutlineRepo, ManuscriptStore, type DB,
} from '@wenmai/core';
import type { LlmClient } from '../src/llm.js';
import { RunStateRepo } from '../src/run-state.js';
import { WritingEngine } from '../src/engine.js';

class FakeLlmClient implements LlmClient {
  public generateCalls: string[] = [];
  async generate(req: { system: string; prompt: string }) {
    this.generateCalls.push(req.prompt);
    return { text: `正文-${this.generateCalls.length}`, usage: { inputTokens: 10, outputTokens: 20 } };
  }
  async summarize(text: string) {
    return `摘要(${text})`;
  }
}

function setup() {
  const db: DB = openDb();
  const projects = new ProjectRepo(db);
  const outline = new OutlineRepo(db);
  const runState = new RunStateRepo(db);
  const root = mkdtempSync(join(tmpdir(), 'wenmai-eng-'));
  const manuscript = new ManuscriptStore(root);
  const llm = new FakeLlmClient();
  const engine = new WritingEngine({ db, projects, outline, manuscript, runState, llm });
  const projectId = projects.create({ title: 'T', genre: '', tone: '', pov: '', targetWords: 0 }).id;
  const act = outline.addAct({ projectId, order: 1, title: '' });
  const chapter = outline.addChapter({ actId: act.id, order: 1, title: '' });
  return { db, projects, outline, runState, manuscript, root, llm, engine, projectId, chapter };
}

let cleanup: string[] = [];
afterEach(() => { cleanup.forEach((r) => rmSync(r, { recursive: true, force: true })); cleanup = []; });

describe('WritingEngine', () => {
  it('writeNextScene 生成正文、写盘、写摘要、标记已写、累计运行态', async () => {
    const t = setup(); cleanup.push(t.root);
    const s = t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: 'b', characterIds: [], location: '', goal: '' });

    const r = await t.engine.writeNextScene(t.projectId);
    expect(r?.sceneId).toBe(s.id);
    expect(t.manuscript.read(t.chapter.id, s.id)).toBe('正文-1');
    const written = t.outline.getScene(s.id)!;
    expect(written.status).toBe('written');
    expect(written.summary).toContain('摘要');
    const rs = t.runState.get(t.projectId);
    expect(rs.scenesWritten).toBe(1);
    expect(rs.outputTokens).toBe(20);
  });

  it('writeNextScene 无未写场景时返回 null', async () => {
    const t = setup(); cleanup.push(t.root);
    expect(await t.engine.writeNextScene(t.projectId)).toBeNull();
  });

  it('run 按序写完所有场景', async () => {
    const t = setup(); cleanup.push(t.root);
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    t.outline.addScene({ chapterId: t.chapter.id, order: 2, title: 's2', beat: '', characterIds: [], location: '', goal: '' });

    const summary = await t.engine.run(t.projectId);
    expect(summary.scenesWritten).toBe(2);
    expect(t.runState.get(t.projectId).status).toBe('idle');
    // 第二次生成的 prompt 应含第一场的摘要（前情滚动）
    expect(t.llm.generateCalls[1]).toContain('摘要');
  });

  it('run 尊重 maxScenes 上限', async () => {
    const t = setup(); cleanup.push(t.root);
    for (let i = 1; i <= 3; i++)
      t.outline.addScene({ chapterId: t.chapter.id, order: i, title: `s${i}`, beat: '', characterIds: [], location: '', goal: '' });
    const summary = await t.engine.run(t.projectId, { maxScenes: 2 });
    expect(summary.scenesWritten).toBe(2);
  });

  it('run 启动时把中断的 generating 场景复位为 unwritten（断点续写）', async () => {
    const t = setup(); cleanup.push(t.root);
    const s = t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    t.outline.setStatus(s.id, 'generating'); // 模拟上次崩在半路
    const summary = await t.engine.run(t.projectId);
    expect(summary.scenesWritten).toBe(1);
    expect(t.outline.getScene(s.id)!.status).toBe('written');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine/test/engine.test.ts`
Expected: FAIL —「Cannot find module '../src/engine.js'」。

- [ ] **Step 3: 写 `packages/engine/src/engine.ts`**

```ts
import type {
  DB, ProjectRepo, OutlineRepo, ManuscriptStore, Scene,
} from '@wenmai/core';
import type { LlmClient } from './llm.js';
import type { RunStateRepo } from './run-state.js';
import { assembleSceneContext } from './context.js';

export interface EngineDeps {
  db: DB;
  projects: ProjectRepo;
  outline: OutlineRepo;
  manuscript: ManuscriptStore;
  runState: RunStateRepo;
  llm: LlmClient;
}

export interface RunOptions {
  /** 本次最多写多少个场景；缺省写到没有未写场景为止 */
  maxScenes?: number;
}

export interface RunSummary {
  scenesWritten: number;
}

export class WritingEngine {
  constructor(private deps: EngineDeps) {}

  /** 把上次中断留下的 generating 场景复位为 unwritten */
  recover(projectId: string): void {
    const { db } = this.deps;
    db.prepare(
      `UPDATE scenes SET status = 'unwritten'
       WHERE status = 'generating' AND chapter_id IN (
         SELECT c.id FROM chapters c JOIN acts a ON a.id = c.act_id WHERE a.project_id = ?
       )`
    ).run(projectId);
  }

  /** 收集已写场景的摘要，按全局顺序（作为前情） */
  private priorSummaries(projectId: string): string[] {
    const tree = this.deps.outline.getTree(projectId);
    const out: string[] = [];
    for (const act of tree.acts)
      for (const ch of act.chapters)
        for (const s of ch.scenes)
          if (s.status === 'written' && s.summary) out.push(s.summary);
    return out;
  }

  /** 写下一个未写场景；没有则返回 null */
  async writeNextScene(projectId: string): Promise<{ sceneId: string; text: string } | null> {
    const { outline, projects, manuscript, runState, llm } = this.deps;
    const scene: Scene | undefined = outline.nextUnwrittenScene(projectId);
    if (!scene) return null;

    const project = projects.get(projectId);
    if (!project) throw new Error(`project not found: ${projectId}`);

    outline.setStatus(scene.id, 'generating');

    const ctx = assembleSceneContext({
      project,
      scene,
      priorSummaries: this.priorSummaries(projectId),
    });
    const result = await llm.generate({ system: ctx.system, prompt: ctx.prompt });

    manuscript.write(scene.chapterId, scene.id, result.text);
    const summary = await llm.summarize(result.text);
    outline.setSummary(scene.id, summary);
    outline.setStatus(scene.id, 'written');
    runState.recordScene(projectId, result.usage);

    return { sceneId: scene.id, text: result.text };
  }

  /** 循环写场景，直到没有未写场景或达到 maxScenes */
  async run(projectId: string, opts: RunOptions = {}): Promise<RunSummary> {
    const { runState } = this.deps;
    this.recover(projectId);
    runState.setStatus(projectId, 'running');
    let scenesWritten = 0;
    try {
      while (opts.maxScenes === undefined || scenesWritten < opts.maxScenes) {
        const r = await this.writeNextScene(projectId);
        if (!r) break;
        scenesWritten += 1;
      }
    } finally {
      runState.setStatus(projectId, 'idle');
    }
    return { scenesWritten };
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine/test/engine.test.ts`
Expected: PASS（5 passed）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/engine/src/engine.ts packages/engine/test/engine.test.ts
git commit -m "feat(engine): WritingEngine（生成循环 + 断点续写 + 前情滚动）"
```

---

### Task 5: AnthropicLlmClient（真实实现，无单测）+ 导出

**Files:**
- Create: `packages/engine/src/anthropic-client.ts`
- Create: `packages/engine/src/index.ts`

- [ ] **Step 1: 写 `packages/engine/src/anthropic-client.ts`**

```ts
import Anthropic from '@anthropic-ai/sdk';
import type { LlmClient, GenerateRequest, GenerateResult } from './llm.js';

export interface AnthropicClientConfig {
  /** 主生成模型，默认 claude-opus-4-8（质量优先），env WENMAI_MODEL 可覆盖 */
  model?: string;
  /** 摘要模型，默认 claude-haiku-4-5（省成本），env WENMAI_SUMMARY_MODEL 可覆盖 */
  summaryModel?: string;
  /** 单场景最大输出 token，默认 8000，env WENMAI_MAX_TOKENS 可覆盖 */
  maxTokens?: number;
}

function textOf(content: Array<{ type: string }>): string {
  return content
    .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

export class AnthropicLlmClient implements LlmClient {
  private client: Anthropic;
  private model: string;
  private summaryModel: string;
  private maxTokens: number;

  constructor(config: AnthropicClientConfig = {}) {
    this.client = new Anthropic(); // 读 ANTHROPIC_API_KEY
    this.model = config.model ?? process.env.WENMAI_MODEL ?? 'claude-opus-4-8';
    this.summaryModel = config.summaryModel ?? process.env.WENMAI_SUMMARY_MODEL ?? 'claude-haiku-4-5';
    this.maxTokens = config.maxTokens ?? Number(process.env.WENMAI_MAX_TOKENS ?? 8000);
  }

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    // 流式避免长输出超时；system 用数组 + cache_control 做前缀缓存
    const stream = this.client.messages.stream({
      model: this.model,
      max_tokens: req.maxTokens ?? this.maxTokens,
      thinking: { type: 'adaptive' },
      system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: req.prompt }],
    });
    const msg = await stream.finalMessage();
    return {
      text: textOf(msg.content),
      usage: { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens },
    };
  }

  async summarize(sceneText: string): Promise<string> {
    const msg = await this.client.messages.create({
      model: this.summaryModel,
      max_tokens: 400,
      system: '你是小说编辑。用一到两句中文概括这个场景发生了什么，只输出概括本身，不要前言或解释。',
      messages: [{ role: 'user', content: sceneText }],
    });
    return textOf(msg.content).trim();
  }
}
```

- [ ] **Step 2: 写 `packages/engine/src/index.ts`**

```ts
export type { LlmClient, GenerateRequest, GenerateResult } from './llm.js';
export { assembleSceneContext } from './context.js';
export type { SceneContext, SceneContextInput } from './context.js';
export { RunStateRepo } from './run-state.js';
export type { RunState, RunStatus } from './run-state.js';
export { AnthropicLlmClient } from './anthropic-client.js';
export type { AnthropicClientConfig } from './anthropic-client.js';
export { WritingEngine } from './engine.js';
export type { EngineDeps, RunOptions, RunSummary } from './engine.js';
```

- [ ] **Step 3: 类型检查（含真实客户端，验证 SDK 字段名正确）**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx tsc --noEmit -p packages/engine/tsconfig.json`
Expected: 无类型错误。若 `@anthropic-ai/sdk` 的 `messages.stream` / `thinking` / `cache_control` 类型报错，说明装的 SDK 版本字段不同——按报错调整（如 `thinking` 字段位置或 `system` 块类型），保持行为不变，并在报告里说明改动。

- [ ] **Step 4: 运行全部 engine 测试确保未回归**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine`
Expected: PASS（context 4 + run-state 3 + engine 5 = 12）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/engine/src/anthropic-client.ts packages/engine/src/index.ts
git commit -m "feat(engine): AnthropicLlmClient + 公开导出"
```

---

### Task 6: CLI（装配 + import-outline / write / status）

**Files:**
- Create: `apps/cli/package.json`
- Create: `apps/cli/tsconfig.json`
- Create: `apps/cli/src/main.ts`

- [ ] **Step 1: 写 `apps/cli/package.json`**

```json
{
  "name": "@wenmai/cli",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "bin": { "wenmai": "./dist/main.js" },
  "scripts": {
    "build": "tsc -p tsconfig.json"
  },
  "dependencies": {
    "@wenmai/core": "*",
    "@wenmai/engine": "*"
  }
}
```

- [ ] **Step 2: 写 `apps/cli/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "./dist",
    "rootDir": "./src"
  },
  "include": ["src/**/*"]
}
```

- [ ] **Step 3: 写 `apps/cli/src/main.ts`**

```ts
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  openDb, ProjectRepo, OutlineRepo, ManuscriptStore,
} from '@wenmai/core';
import { WritingEngine, RunStateRepo, AnthropicLlmClient } from '@wenmai/engine';

interface OutlineJson {
  project: { title: string; genre?: string; tone?: string; pov?: string; targetWords?: number };
  acts: Array<{
    title?: string;
    chapters: Array<{
      title?: string;
      scenes: Array<{
        title?: string; beat?: string; location?: string; goal?: string; characterIds?: string[];
      }>;
    }>;
  }>;
}

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      out[key] = val;
    }
  }
  return out;
}

function open(dataDir: string) {
  mkdirSync(dataDir, { recursive: true });
  const db = openDb(join(dataDir, 'wenmai.db'));
  return {
    db,
    projects: new ProjectRepo(db),
    outline: new OutlineRepo(db),
    runState: new RunStateRepo(db),
    manuscript: new ManuscriptStore(join(dataDir, 'manuscript')),
  };
}

function importOutline(dataDir: string, file: string): string {
  const doc = JSON.parse(readFileSync(file, 'utf8')) as OutlineJson;
  const { projects, outline } = open(dataDir);
  const project = projects.create({
    title: doc.project.title,
    genre: doc.project.genre ?? '',
    tone: doc.project.tone ?? '',
    pov: doc.project.pov ?? '',
    targetWords: doc.project.targetWords ?? 0,
  });
  doc.acts.forEach((a, ai) => {
    const act = outline.addAct({ projectId: project.id, order: ai + 1, title: a.title ?? '' });
    a.chapters.forEach((c, ci) => {
      const chapter = outline.addChapter({ actId: act.id, order: ci + 1, title: c.title ?? '' });
      c.scenes.forEach((s, si) => {
        outline.addScene({
          chapterId: chapter.id, order: si + 1, title: s.title ?? '',
          beat: s.beat ?? '', location: s.location ?? '', goal: s.goal ?? '',
          characterIds: s.characterIds ?? [],
        });
      });
    });
  });
  return project.id;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  const dataDir = args.data ?? './data';

  if (cmd === 'import-outline') {
    if (!args.file) throw new Error('缺少 --file <outline.json>');
    const id = importOutline(dataDir, args.file);
    console.log(`已导入大纲，项目 ID: ${id}`);
    return;
  }

  if (cmd === 'write') {
    const ctx = open(dataDir);
    const project = ctx.projects; // 取第一个项目
    const row = ctx.db.prepare(`SELECT id FROM projects ORDER BY created_at LIMIT 1`).get() as { id: string } | undefined;
    if (!row) throw new Error('还没有项目，请先 import-outline');
    const engine = new WritingEngine({ ...ctx, projects: project, llm: new AnthropicLlmClient() });
    const max = args.max ? Number(args.max) : undefined;
    console.log(`开始写作（项目 ${row.id}${max ? `，最多 ${max} 场景` : ''}）…`);
    const summary = await engine.run(row.id, { maxScenes: max });
    console.log(`完成，本次写了 ${summary.scenesWritten} 个场景。`);
    return;
  }

  if (cmd === 'status') {
    const ctx = open(dataDir);
    const row = ctx.db.prepare(`SELECT id FROM projects ORDER BY created_at LIMIT 1`).get() as { id: string } | undefined;
    if (!row) { console.log('还没有项目'); return; }
    const rs = ctx.runState.get(row.id);
    const tree = ctx.outline.getTree(row.id);
    let total = 0, written = 0;
    for (const a of tree.acts) for (const c of a.chapters) for (const s of c.scenes) { total++; if (s.status === 'written') written++; }
    console.log(`项目 ${row.id}｜状态 ${rs.status}｜已写 ${written}/${total} 场景｜token 入${rs.inputTokens}/出${rs.outputTokens}`);
    return;
  }

  console.log('用法：wenmai <import-outline|write|status> --data <dir> [--file <outline.json>] [--max N]');
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
```

- [ ] **Step 4: 安装 + 类型检查 + 构建**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npm install && npx tsc --noEmit -p apps/cli/tsconfig.json`
Expected: 无类型错误。

- [ ] **Step 5: 手动冒烟（无 API key 也能验证 import/status；write 需要 key）**

Run:
```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
mkdir -p /tmp/wenmai-demo
cat > /tmp/wenmai-demo/outline.json <<'JSON'
{ "project": { "title": "雨季", "genre": "文学", "tone": "克制", "pov": "第三人称有限" },
  "acts": [ { "title": "第一幕", "chapters": [ { "title": "启程",
    "scenes": [ { "title": "码头", "beat": "离别", "location": "港口", "goal": "交代分离", "characterIds": ["林"] } ] } ] } ] }
JSON
npx tsx apps/cli/src/main.ts import-outline --data /tmp/wenmai-demo --file /tmp/wenmai-demo/outline.json
npx tsx apps/cli/src/main.ts status --data /tmp/wenmai-demo
```
Expected: import 打印项目 ID；status 打印「已写 0/1 场景｜状态 idle」。（`write` 命令需要 `ANTHROPIC_API_KEY`，本步不强制跑；如已配置 key，可 `npx tsx apps/cli/src/main.ts write --data /tmp/wenmai-demo --max 1` 验证真实生成，然后 `cat /tmp/wenmai-demo/manuscript/**/*.md`。）清理：`rm -rf /tmp/wenmai-demo`。

- [ ] **Step 6: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add apps/cli/package.json apps/cli/tsconfig.json apps/cli/src/main.ts package-lock.json
git commit -m "feat(cli): import-outline / write / status 命令"
```

---

### Task 7: 全量校验

- [ ] **Step 1: 全量测试**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npm test`
Expected: P1 的 16 个 + P2 的 12 个 = 28 个测试全绿。

- [ ] **Step 2: 全量类型检查**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx tsc --noEmit -p packages/core/tsconfig.json && npx tsc --noEmit -p packages/engine/tsconfig.json && npx tsc --noEmit -p apps/cli/tsconfig.json`
Expected: 三个包都无类型错误。

- [ ] **Step 3: 全量构建**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npm run build`
Expected: core / engine / cli 依次构建成功（core 需先构建，因 engine/cli 依赖其 dist 类型；若 workspace 顺序导致 engine 找不到 @wenmai/core 的 dist，先 `npm run build --workspace @wenmai/core` 再 build 其余）。

- [ ] **Step 4: Commit（若前面步骤有微调）**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add -A
git commit -m "chore(engine,cli): P2 全量 test + tsc + build 通过" --allow-empty
```

---

## 验收标准（P2 完成的定义）

- `npm test` 全绿：P1 16 + P2 12（context 4 / run-state 3 / engine 5）。
- 三个包 `tsc --noEmit` 无错误；`npm run build` 全部产出 `dist/`。
- 引擎能力（FakeLlmClient 已验证）：取下一未写场景 → 拼上下文 → 生成 → 写盘 → 摘要 → 标记已写 → 累计运行态；`run` 按序写完/尊重 maxScenes/断点续写（generating 复位）。
- CLI：`import-outline` 从 JSON 建项目+大纲；`status` 显示进度；`write` 用真实 Claude（`ANTHROPIC_API_KEY`）自动写场景（手动验证）。

## 与后续计划的衔接

- P3 RAG 将扩展 `ContextAssembler`：在 `priorSummaries` 之外注入分类检索到的参考块（人物/世界观/文风/桥段），`assembleSceneContext` 增参而非重写。
- P4 操舵将在 `WritingEngine.run` 的循环检查点消费指令队列（directive 改写运行时导向、revise 入修订任务），并用 `RunStateRepo` 承载 active_directives 与 pause 状态。
- P5 worker 将常驻托管 `WritingEngine.run`，并把每场景事件经 SSE/事件总线推给 UI。
