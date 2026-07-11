# P5 worker 进程 + 本地控制 API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让写作引擎能作为常驻进程运行：引擎发出结构化事件（`EngineEvent`），`WorkerController` 用 run-lock 防止并发运行并把事件扇出给订阅者；`apps/worker` 是一个 node:http + SSE 的本地控制服务（`/status`/`/start`/`/steer`/`/events`），PM2 托管。顺带把 `reviseScene` 做成崩溃安全（`revising` 态 + 恢复），并给 `openDb` 加 `busy_timeout` 以支持 worker 与 CLI 并发访问同一 DB。

**Architecture:** 无新库依赖（用 node 内置 http）。可测核心放 `@wenmai/engine`：`EngineEvent`/`EventBus`/`WorkerController`，引擎通过 `EngineDeps.emit?`（可选事件汇）在 `run`/`writeNextScene`/`reviseScene`/`drainCommands` 关键点发事件——**可选字段不破坏现有构造**。`apps/worker` 是薄胶水：装配文件级 DB + 引擎 + 控制器 + HTTP/SSE 路由，PM2 ecosystem 托管；`/start` 走 `WorkerController.start`（异步后台跑，立即返回），`/steer` 走 `CommandRepo.enqueue`，`/events` 订阅 `EventBus` 推 SSE。崩溃安全靠 `OutlineRepo.recoverRevising` + `ManuscriptStore` 正本不动。核心逻辑用 `FakeLlmClient` + 收集型订阅者做确定性单测；HTTP 层是胶水，冒烟 `/status`。

**Tech Stack:** TypeScript (NodeNext ESM), node:http, `@wenmai/core`, `@wenmai/engine`, PM2, vitest, tsx。

---

## 文件结构

```
wenmai/
  packages/core/
    src/db.ts                      # 改：openDb 加 busy_timeout
    src/repositories/outline-repo.ts  # 改：recoverRevising
    test/outline-repo.test.ts      # 追加
  packages/engine/
    src/events.ts                  # 新：EngineEvent + EventBus
    src/engine.ts                  # 改：EngineDeps.emit? + 各点发事件 + reviseScene 崩溃安全 + recover 复位 revising
    src/worker-controller.ts       # 新：WorkerController（run-lock + 订阅扇出 + start/status）
    src/index.ts                   # 改：导出 events/WorkerController
    test/events.test.ts            # 新
    test/engine.test.ts            # 追加事件/revising 用例
    test/worker-controller.test.ts # 新
  apps/worker/
    package.json                   # @wenmai/worker（bin: wenmai-worker）
    tsconfig.json
    src/main.ts                    # node:http + SSE 控制服务
  ecosystem.config.cjs             # PM2 托管配置（根）
```

**职责边界：** `events.ts` 只有类型 + 极简 EventBus；`WorkerController` 只管 run-lock 与订阅扇出，不碰 HTTP；`apps/worker` 只做装配与路由。引擎发事件是可选副作用，不改变既有行为。

---

### Task 1: openDb busy_timeout + 引擎事件汇（core + engine，TDD）

**Files:**
- Modify: `packages/core/src/db.ts`
- Create: `packages/engine/src/events.ts`
- Modify: `packages/engine/src/engine.ts`
- Test: `packages/engine/test/events.test.ts`
- Test: `packages/engine/test/engine.test.ts`（追加）

- [ ] **Step 1: 改 `packages/core/src/db.ts`——`openDb` 加 busy_timeout（在 `foreign_keys` pragma 之后）**

找到 `db.pragma('foreign_keys = ON');` 那行，其后加：
```ts
  db.pragma('busy_timeout = 5000'); // 跨进程(worker+cli)并发写时等锁而非直接失败
```

- [ ] **Step 2: 写 `packages/engine/src/events.ts`**

```ts
export type EngineEvent =
  | { type: 'run_started'; projectId: string }
  | { type: 'scene_started'; projectId: string; sceneId: string; title: string }
  | { type: 'scene_done'; projectId: string; sceneId: string; usage: { inputTokens: number; outputTokens: number } }
  | { type: 'directive_applied'; projectId: string; text: string }
  | { type: 'revised'; projectId: string; sceneId: string; revisionId: string }
  | { type: 'paused'; projectId: string }
  | { type: 'run_finished'; projectId: string; scenesWritten: number };

export type EngineEventListener = (e: EngineEvent) => void;

/** 极简同步事件总线：引擎 emit，订阅者(SSE)接收。 */
export class EventBus {
  private subs = new Set<EngineEventListener>();

  /** 作为 EngineDeps.emit 传给引擎（已绑定 this） */
  emit = (e: EngineEvent): void => {
    for (const fn of this.subs) fn(e);
  };

  subscribe(fn: EngineEventListener): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  get size(): number {
    return this.subs.size;
  }
}
```

- [ ] **Step 3: 写失败测试 `packages/engine/test/events.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { EventBus, type EngineEvent } from '../src/events.js';

describe('EventBus', () => {
  it('emit 扇出给所有订阅者', () => {
    const bus = new EventBus();
    const a: EngineEvent[] = [];
    const b: EngineEvent[] = [];
    bus.subscribe((e) => a.push(e));
    bus.subscribe((e) => b.push(e));
    bus.emit({ type: 'run_started', projectId: 'p1' });
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0].type).toBe('run_started');
  });

  it('取消订阅后不再收到', () => {
    const bus = new EventBus();
    const got: EngineEvent[] = [];
    const off = bus.subscribe((e) => got.push(e));
    off();
    bus.emit({ type: 'paused', projectId: 'p1' });
    expect(got).toHaveLength(0);
    expect(bus.size).toBe(0);
  });
});
```

- [ ] **Step 4: 运行确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine/test/events.test.ts`
Expected: FAIL —「Cannot find module '../src/events.js'」。

- [ ] **Step 5: 改 `packages/engine/src/engine.ts`——加 emit 汇并在各点发事件**

(a) 顶部 import：
```ts
import type { EngineEvent } from './events.js';
```
(b) `EngineDeps` 加可选字段（放末尾）：
```ts
  /** 可选：事件汇。设置后引擎在关键点发出 EngineEvent。 */
  emit?: (e: EngineEvent) => void;
```
(c) 类里加一个私有辅助（在构造函数之后）：
```ts
  private fire(e: EngineEvent): void {
    this.deps.emit?.(e);
  }
```
(d) `writeNextScene`：在 `outline.setStatus(scene.id, 'generating');` 之后发 `scene_started`；在 `runState.recordScene(...)` 之后、`return` 之前发 `scene_done`：
```ts
    outline.setStatus(scene.id, 'generating');
    this.fire({ type: 'scene_started', projectId, sceneId: scene.id, title: scene.title });
```
```ts
    runState.recordScene(projectId, result.usage);
    this.fire({ type: 'scene_done', projectId, sceneId: scene.id, usage: result.usage });

    return { sceneId: scene.id, text: result.text };
```
(e) `run`：在 `runState.setStatus(projectId, 'running');` 之后发 `run_started`；在 `return { scenesWritten }` 之前发 `run_finished`：
```ts
    runState.setStatus(projectId, 'running');
    this.fire({ type: 'run_started', projectId });
```
```ts
    this.fire({ type: 'run_finished', projectId, scenesWritten });
    return { scenesWritten };
```
（注意：`run_finished` 放在 `finally` 之后、`return` 之前，即函数体最后。）
(f) `drainCommands`：directive 分支成功加导向后发 `directive_applied`；pause 分支发 `paused`：
```ts
      if (cmd.type === 'directive') {
        if (cmd.payload.text) {
          runState.addDirective(projectId, cmd.payload.text);
          this.fire({ type: 'directive_applied', projectId, text: cmd.payload.text });
        } else console.warn(`[steer] 跳过空 directive 指令 ${cmd.id}`);
        commands.markConsumed(cmd.id);
      }
```
```ts
      } else if (cmd.type === 'pause') {
        commands.markConsumed(cmd.id);
        runState.setStatus(projectId, 'paused');
        this.fire({ type: 'paused', projectId });
        return true;
      }
```
(g) `reviseScene`：在 `manuscript.writeRevision(...)` 得到 revisionId 之后发 `revised`（Task 2 会再加 revising 态，这里先发事件）：
```ts
    const revisionId = manuscript.writeRevision(scene.chapterId, sceneId, result.text);
    runState.recordRevision(projectId, result.usage);
    this.fire({ type: 'revised', projectId, sceneId, revisionId });
    return { revisionId, text: result.text };
```

- [ ] **Step 6: 在 `packages/engine/test/engine.test.ts` 的 `describe('WritingEngine', ...)` 末尾追加事件用例**

```ts
  it('run 发出 run_started/scene_started/scene_done/run_finished 事件', async () => {
    const t = setup(); cleanup.push(t.root);
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    const events: any[] = [];
    const engine = new (t.engine.constructor as any)({
      db: t.db, projects: t.projects, outline: t.outline, manuscript: t.manuscript,
      runState: t.runState, commands: t.commands, llm: t.llm,
      emit: (e: any) => events.push(e),
    });
    await engine.run(t.projectId);
    const types = events.map((e) => e.type);
    expect(types).toContain('run_started');
    expect(types).toContain('scene_started');
    expect(types).toContain('scene_done');
    expect(types).toContain('run_finished');
    expect(events.find((e) => e.type === 'run_finished').scenesWritten).toBe(1);
  });
```
（用 `t.engine.constructor` 拿到 `WritingEngine` 构造器，避免再 import；也可直接 `import { WritingEngine }` 后 `new WritingEngine({...})`——二者皆可，实现者择一。）

- [ ] **Step 7: 运行确认通过 + 全 engine 测试**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine`
Expected: events 2 + 既有 30 + 新 engine 事件 1 = 33 通过。既有用例（未传 emit）不受影响。

- [ ] **Step 8: 构建 core（供下游）+ Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
npm run build --workspace @wenmai/core
git add packages/core/src/db.ts packages/engine/src/events.ts packages/engine/src/engine.ts packages/engine/test/events.test.ts packages/engine/test/engine.test.ts
git commit -m "feat(engine): EngineEvent/EventBus + 引擎发事件 + openDb busy_timeout"
```

---

### Task 2: reviseScene 崩溃安全（core + engine，TDD）

**Files:**
- Modify: `packages/core/src/repositories/outline-repo.ts`
- Modify: `packages/engine/src/engine.ts`
- Test: `packages/core/test/outline-repo.test.ts`（追加）
- Test: `packages/engine/test/engine.test.ts`（追加）

- [ ] **Step 1: 在 `packages/core/test/outline-repo.test.ts` 的 describe 块末尾追加**

```ts
  it('recoverRevising 把 revising 场景复位为 written', () => {
    const { outline, projectId } = seed();
    const a = outline.addAct({ projectId, order: 1, title: '' });
    const c = outline.addChapter({ actId: a.id, order: 1, title: '' });
    const s = outline.addScene({ chapterId: c.id, order: 1, title: 's', beat: '', characterIds: [], location: '', goal: '' });
    outline.setStatus(s.id, 'revising');
    outline.recoverRevising(projectId);
    expect(outline.getScene(s.id)!.status).toBe('written');
  });
```

- [ ] **Step 2: 运行确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/core/test/outline-repo.test.ts`
Expected: FAIL —「recoverRevising is not a function」。

- [ ] **Step 3: 在 `packages/core/src/repositories/outline-repo.ts` 的 `recoverGenerating` 方法之后追加**

```ts
  /** 把本项目所有 revising 场景复位为 written（修订中断恢复，正本本就完好） */
  recoverRevising(projectId: string): void {
    this.db
      .prepare(
        `UPDATE scenes SET status = 'written'
         WHERE status = 'revising' AND chapter_id IN (
           SELECT c.id FROM chapters c JOIN acts a ON a.id = c.act_id WHERE a.project_id = ?
         )`
      )
      .run(projectId);
  }
```

- [ ] **Step 4: 运行确认通过 + build core**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/core/test/outline-repo.test.ts && npm run build --workspace @wenmai/core`
Expected: PASS（原 7 + 新 1 = 8）；build 无错。

- [ ] **Step 5: 在 `packages/engine/test/engine.test.ts` 的 describe 块末尾追加**

```ts
  it('reviseScene 期间置 revising，完成后回到 written', async () => {
    const t = setup(); cleanup.push(t.root);
    const s = t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    await t.engine.writeNextScene(t.projectId); // 正本 written
    await t.engine.reviseScene(t.projectId, s.id, '改改');
    expect(t.outline.getScene(s.id)!.status).toBe('written'); // 完成后回到 written
  });

  it('recover 复位中断的 revising 场景', async () => {
    const t = setup(); cleanup.push(t.root);
    const s = t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    await t.engine.writeNextScene(t.projectId);
    t.outline.setStatus(s.id, 'revising'); // 模拟修订中途崩溃
    t.engine.recover(t.projectId);
    expect(t.outline.getScene(s.id)!.status).toBe('written');
  });
```

- [ ] **Step 6: 改 `packages/engine/src/engine.ts`**

(a) `reviseScene`：在 `const current = manuscript.read(...)` 之后、生成之前，置 revising；在 `writeRevision` 之后置回 written。即把方法体改成：
```ts
    const current = manuscript.read(scene.chapterId, sceneId) ?? '';
    outline.setStatus(sceneId, 'revising');
    const ctx = assembleSceneContext({
      project,
      scene,
      priorSummaries: this.priorSummaries(projectId),
      directives: runState.getDirectives(projectId),
    });
    const prompt =
      `${ctx.prompt}\n\n【已有正文】\n${current}\n\n【修改要求】\n${instruction}\n\n` +
      '请基于修改要求重写这一场景的正文（只输出正文）。';
    const result = await llm.generate({ system: ctx.system, prompt });
    const revisionId = manuscript.writeRevision(scene.chapterId, sceneId, result.text);
    outline.setStatus(sceneId, 'written');
    runState.recordRevision(projectId, result.usage);
    this.fire({ type: 'revised', projectId, sceneId, revisionId });
    return { revisionId, text: result.text };
```
（注意 `outline` 已从 `this.deps` 解构，若 `reviseScene` 里没解构 `outline` 则改用 `this.deps.outline`。）
(b) `recover` 方法加一行复位 revising：
```ts
  recover(projectId: string): void {
    this.deps.outline.recoverGenerating(projectId);
    this.deps.outline.recoverRevising(projectId);
  }
```

- [ ] **Step 7: 运行确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine packages/core/test/outline-repo.test.ts`
Expected: 全绿。

- [ ] **Step 8: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/core/src/repositories/outline-repo.ts packages/core/test/outline-repo.test.ts packages/engine/src/engine.ts packages/engine/test/engine.test.ts
git commit -m "feat(core,engine): reviseScene 崩溃安全（revising 态 + recoverRevising）"
```

---

### Task 3: EventBus 接引擎 + WorkerController（engine，TDD）

**Files:**
- Create: `packages/engine/src/worker-controller.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/test/worker-controller.test.ts`

- [ ] **Step 1: 写失败测试 `packages/engine/test/worker-controller.test.ts`**

```ts
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, ProjectRepo, OutlineRepo, ManuscriptStore, type DB } from '@wenmai/core';
import type { LlmClient } from '../src/llm.js';
import { RunStateRepo } from '../src/run-state.js';
import { CommandRepo } from '../src/command.js';
import { EventBus } from '../src/events.js';
import { WritingEngine } from '../src/engine.js';
import { WorkerController } from '../src/worker-controller.js';

class SlowLlm implements LlmClient {
  async generate() { await new Promise((r) => setTimeout(r, 20)); return { text: '正文', usage: { inputTokens: 1, outputTokens: 2 } }; }
  async summarize() { return '摘要'; }
}

const dirs: string[] = [];
afterEach(() => { dirs.forEach((d) => rmSync(d, { recursive: true, force: true })); dirs.length = 0; });

function setup() {
  const db: DB = openDb();
  const projects = new ProjectRepo(db);
  const outline = new OutlineRepo(db);
  const runState = new RunStateRepo(db);
  const commands = new CommandRepo(db);
  const root = mkdtempSync(join(tmpdir(), 'wenmai-wc-')); dirs.push(root);
  const manuscript = new ManuscriptStore(root);
  const bus = new EventBus();
  const engine = new WritingEngine({ db, projects, outline, manuscript, runState, commands, llm: new SlowLlm(), emit: bus.emit });
  const controller = new WorkerController(engine, runState);
  const projectId = projects.create({ title: 'T', genre: '', tone: '', pov: '', targetWords: 0 }).id;
  const act = outline.addAct({ projectId, order: 1, title: '' });
  const chapter = outline.addChapter({ actId: act.id, order: 1, title: '' });
  return { db, outline, runState, bus, engine, controller, projectId, chapter };
}

describe('WorkerController', () => {
  it('start 跑完引擎；status 反映 running 与场景数', async () => {
    const t = setup();
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    expect(t.controller.isRunning()).toBe(false);
    const p = t.controller.start(t.projectId);
    expect(t.controller.isRunning()).toBe(true); // 已在跑
    const res = await p;
    expect(res.started).toBe(true);
    expect(t.controller.isRunning()).toBe(false);
    expect(t.controller.status(t.projectId).scenesWritten).toBe(1);
  });

  it('run-lock：正在跑时再次 start 直接返回 started=false（不并发）', async () => {
    const t = setup();
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    t.outline.addScene({ chapterId: t.chapter.id, order: 2, title: 's2', beat: '', characterIds: [], location: '', goal: '' });
    const first = t.controller.start(t.projectId);
    const second = await t.controller.start(t.projectId); // 立即返回
    expect(second.started).toBe(false);
    await first;
  });

  it('引擎事件经 bus 扇出，可被订阅', async () => {
    const t = setup();
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    const got: string[] = [];
    t.bus.subscribe((e) => got.push(e.type));
    await t.controller.start(t.projectId);
    expect(got).toContain('run_started');
    expect(got).toContain('run_finished');
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine/test/worker-controller.test.ts`
Expected: FAIL —「Cannot find module '../src/worker-controller.js'」。

- [ ] **Step 3: 写 `packages/engine/src/worker-controller.ts`**

```ts
import type { RunStateRepo, RunState } from './run-state.js';
import type { WritingEngine, RunOptions } from './engine.js';

export interface ControllerStatus extends RunState {
  running: boolean;
}

/**
 * 常驻进程的引擎控制器：run-lock 保证同一时刻只有一个 run 在跑。
 * 事件扇出由传给引擎的 EventBus 负责，本控制器只管运行生命周期。
 */
export class WorkerController {
  private running = false;

  constructor(private engine: WritingEngine, private runState: RunStateRepo) {}

  isRunning(): boolean {
    return this.running;
  }

  /** 启动一次写作；若已在跑，直接返回 started=false（不并发）。 */
  async start(projectId: string, opts?: RunOptions): Promise<{ started: boolean; scenesWritten?: number }> {
    if (this.running) return { started: false };
    this.running = true;
    try {
      const summary = await this.engine.run(projectId, opts ?? {});
      return { started: true, scenesWritten: summary.scenesWritten };
    } finally {
      this.running = false;
    }
  }

  status(projectId: string): ControllerStatus {
    return { running: this.running, ...this.runState.get(projectId) };
  }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine/test/worker-controller.test.ts`
Expected: PASS（3 passed）。

- [ ] **Step 5: 改 `packages/engine/src/index.ts` 追加导出**

```ts
export { EventBus } from './events.js';
export type { EngineEvent, EngineEventListener } from './events.js';
export { WorkerController } from './worker-controller.js';
export type { ControllerStatus } from './worker-controller.js';
```

- [ ] **Step 6: 全 engine 测试 + tsc + Commit**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine && npx tsc --noEmit -p packages/engine/tsconfig.json`
Expected: 全绿；tsc 干净。
```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/engine/src/worker-controller.ts packages/engine/src/index.ts packages/engine/test/worker-controller.test.ts
git commit -m "feat(engine): WorkerController（run-lock + 事件扇出）"
```

---

### Task 4: apps/worker 控制服务（HTTP + SSE）+ PM2

**Files:**
- Create: `apps/worker/package.json`
- Create: `apps/worker/tsconfig.json`
- Create: `apps/worker/src/main.ts`
- Create: `ecosystem.config.cjs`

- [ ] **Step 1: 写 `apps/worker/package.json`**

```json
{
  "name": "@wenmai/worker",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "bin": { "wenmai-worker": "./dist/main.js" },
  "scripts": {
    "build": "tsc -p tsconfig.json"
  },
  "dependencies": {
    "@wenmai/core": "*",
    "@wenmai/engine": "*",
    "@wenmai/rag": "*"
  }
}
```

- [ ] **Step 2: 写 `apps/worker/tsconfig.json`**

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

- [ ] **Step 3: 写 `apps/worker/src/main.ts`**

```ts
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openDb, ProjectRepo, OutlineRepo, ManuscriptStore } from '@wenmai/core';
import {
  WritingEngine, RunStateRepo, CommandRepo, AnthropicLlmClient, EventBus, WorkerController,
  type CommandType, type CommandPayload,
} from '@wenmai/engine';
import { LanceVectorStore, RagRetriever, OllamaEmbedder } from '@wenmai/rag';

const DATA = process.env.WENMAI_DATA ?? './data';
const PORT = Number(process.env.WENMAI_PORT ?? 4319);

mkdirSync(DATA, { recursive: true });
const db = openDb(join(DATA, 'wenmai.db'));
const projects = new ProjectRepo(db);
const outline = new OutlineRepo(db);
const runState = new RunStateRepo(db);
const commands = new CommandRepo(db);
const manuscript = new ManuscriptStore(join(DATA, 'manuscript'));
const bus = new EventBus();

async function makeRetriever() {
  try {
    const embedder = new OllamaEmbedder();
    await embedder.embed(['probe']);
    const store = await LanceVectorStore.open(join(DATA, 'vectors'));
    return new RagRetriever({ embedder, store }, { topKPerType: 3 });
  } catch {
    return undefined;
  }
}

function firstProjectId(): string | undefined {
  const row = db.prepare(`SELECT id FROM projects ORDER BY created_at LIMIT 1`).get() as { id: string } | undefined;
  return row?.id;
}

function json(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

async function main() {
  const retriever = await makeRetriever();
  const engine = new WritingEngine({ db, projects, outline, manuscript, runState, commands, llm: new AnthropicLlmClient(), retriever, emit: bus.emit });
  const controller = new WorkerController(engine, runState);

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
    const pid = firstProjectId();

    if (req.method === 'GET' && url.pathname === '/status') {
      if (!pid) return json(res, 404, { error: '还没有项目，请先用 CLI import-outline' });
      return json(res, 200, controller.status(pid));
    }

    if (req.method === 'POST' && url.pathname === '/start') {
      if (!pid) return json(res, 404, { error: '还没有项目' });
      const body = await readBody(req);
      // 后台启动，立即返回（不 await）
      void controller.start(pid, body.maxScenes ? { maxScenes: Number(body.maxScenes) } : {});
      return json(res, 202, { accepted: true, running: controller.isRunning() });
    }

    if (req.method === 'POST' && url.pathname === '/steer') {
      if (!pid) return json(res, 404, { error: '还没有项目' });
      const body = await readBody(req) as { type: CommandType; payload?: CommandPayload };
      if (!body.type) return json(res, 400, { error: '缺少 type' });
      const c = commands.enqueue(pid, { source: 'api', type: body.type, payload: body.payload ?? {} });
      return json(res, 200, { enqueued: c.id });
    }

    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      const off = bus.subscribe((e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
      req.on('close', () => off());
      return;
    }

    json(res, 404, { error: 'not found' });
  });

  server.listen(PORT, () => {
    console.log(`wenmai worker 已启动：http://localhost:${PORT}  (数据目录 ${DATA})`);
  });

  const shutdown = () => { server.close(); db.close(); process.exit(0); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
```

- [ ] **Step 4: 写根 `ecosystem.config.cjs`**

```js
// PM2 托管：pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: 'wenmai-worker',
      script: './apps/worker/dist/main.js',
      cwd: __dirname,
      env: {
        WENMAI_DATA: './data',
        WENMAI_PORT: '4319',
        // ANTHROPIC_API_KEY / WENMAI_MODEL 等由外部环境注入
      },
      autorestart: true,
      max_restarts: 5,
    },
  ],
};
```

- [ ] **Step 5: 安装 + build 上游 + tsc worker**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npm install && npm run build --workspace @wenmai/core && npm run build --workspace @wenmai/engine && npm run build --workspace @wenmai/rag && npx tsc --noEmit -p apps/worker/tsconfig.json`
Expected: 无类型错误。

- [ ] **Step 6: 手动冒烟 `/status`（不需 API key；后台起 worker，curl 后杀掉）**

Run:
```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
mkdir -p /tmp/wenmai-p5
cat > /tmp/wenmai-p5/outline.json <<'JSON'
{ "project": { "title": "雨季", "tone": "克制" }, "acts": [ { "chapters": [ { "scenes": [ { "title": "码头", "beat": "离别" } ] } ] } ] }
JSON
npx tsx apps/cli/src/main.ts import-outline --data /tmp/wenmai-p5 --file /tmp/wenmai-p5/outline.json
WENMAI_DATA=/tmp/wenmai-p5 WENMAI_PORT=4321 npx tsx apps/worker/src/main.ts &
WPID=$!
sleep 2
echo "--- /status ---"; curl -s http://localhost:4321/status
echo; echo "--- /steer directive ---"; curl -s -X POST http://localhost:4321/steer -H 'content-type: application/json' -d '{"type":"directive","payload":{"text":"转暗"}}'
echo; kill $WPID 2>/dev/null; rm -rf /tmp/wenmai-p5
```
Expected: `/status` 返回含 `"running":false` 与 `"scenesWritten":0` 的 JSON；`/steer` 返回 `{"enqueued":"<uuid>"}`。（不测 `/start`——需 API key。）worker 打印启动行。若端口占用换一个。

- [ ] **Step 7: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add apps/worker/package.json apps/worker/tsconfig.json apps/worker/src/main.ts ecosystem.config.cjs package-lock.json
git commit -m "feat(worker): node:http 控制服务(/status /start /steer /events SSE) + PM2 ecosystem"
```

---

### Task 5: 全量校验

- [ ] **Step 1: 全量测试**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npm test`
Expected: 全绿（P4 的 70 + events 2 + engine 事件/revising 3 + core recoverRevising 1 + worker-controller 3 = ~79；数字以实际为准，关键全绿）。

- [ ] **Step 2: 五包 tsc**

Run:
```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
npx tsc --noEmit -p packages/core/tsconfig.json && npx tsc --noEmit -p packages/rag/tsconfig.json && npx tsc --noEmit -p packages/engine/tsconfig.json && npx tsc --noEmit -p apps/cli/tsconfig.json && npx tsc --noEmit -p apps/worker/tsconfig.json
```
Expected: 全部干净。

- [ ] **Step 3: 全量 build**

Run:
```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
npm run build --workspace @wenmai/core && npm run build --workspace @wenmai/rag && npm run build --workspace @wenmai/engine && npm run build --workspace @wenmai/cli && npm run build --workspace @wenmai/worker
```
Expected: 五包全部产出 dist。

- [ ] **Step 4: Commit（若有微调）**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add -A
git commit -m "chore(p5): 全量 test + tsc + build 通过" --allow-empty
```

---

## 验收标准（P5 完成的定义）

- `npm test` 全绿（新增：events 2 + engine 事件+revising 3 + core recoverRevising 1 + worker-controller 3）。
- 五包 tsc 干净；`npm run build` 全部产出 dist。
- 能力（Fake 已验证）：引擎在关键点发 `EngineEvent`；`EventBus` 扇出；`WorkerController` run-lock 防并发、`status` 反映运行态；`reviseScene` 崩溃安全（revising 态 + recover 复位）。
- worker：`node:http` 控制服务 `/status`（JSON）/`/start`（后台跑）/`/steer`（入队）/`/events`（SSE）；PM2 `ecosystem.config.cjs` 可托管；`openDb` busy_timeout 支持 worker 与 CLI 并发。
- 边界干净：`EventBus`/`WorkerController` 在 engine 可测；worker 仅胶水；引擎发事件为可选副作用不改既有行为。

## 与后续计划的衔接

- P6 飞书：飞书长连接监听器把消息映射成 `CommandRepo.enqueue(source='feishu')`；并可订阅 `EventBus` 把进度/片段用 im API 推回飞书——复用本期事件与队列。
- P7 Web UI：Next.js 前端调 worker 的 `/status`/`/start`/`/steer`，并用 EventSource 接 `/events` 做实时进度与正文流。
- 留待增强：`/events` 断线重连补发（last-event-id）；多项目路由（当前单项目）；worker 内 revise 完整事件流（scene 级 token 汇总）。
