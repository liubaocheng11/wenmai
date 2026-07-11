# P1 地基 + core 领域层 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 搭好 wenmai 的 pnpm monorepo 地基，并实现 `packages/core`：领域模型 + SQLite 元数据仓库 + 文件系统正文存储，使得可以创建项目、维护大纲树（幕-章-场景）、读写场景正文并查询下一个未写场景。

**Architecture:** TypeScript + pnpm workspaces monorepo。`packages/core` 用 better-sqlite3 存元数据（projects/acts/chapters/scenes），正文以 markdown 文件落盘（`ManuscriptStore`）。仓库类（Repo）封装 SQL，行用 snake_case、领域对象用 camelCase，中间用 mapper 转换。测试用 vitest + 内存 SQLite（`:memory:`）。

**Tech Stack:** TypeScript (NodeNext ESM), pnpm workspaces, better-sqlite3, vitest, tsx。

---

## 文件结构

```
wenmai/
  package.json                      # 根：workspaces + 脚本
  pnpm-workspace.yaml
  tsconfig.base.json                # 共享编译配置
  vitest.config.ts                  # 根 vitest 配置（覆盖所有包）
  .gitignore
  packages/core/
    package.json
    tsconfig.json
    src/
      types.ts                      # 领域类型
      db.ts                         # openDb() + schema
      mappers.ts                    # row <-> 领域对象
      repositories/
        project-repo.ts             # ProjectRepo
        outline-repo.ts             # OutlineRepo（幕/章/场景 + 树 + nextUnwritten）
      manuscript-store.ts           # ManuscriptStore（正文 md 落盘）
      index.ts                      # 公开导出
    test/
      project-repo.test.ts
      outline-repo.test.ts
      manuscript-store.test.ts
```

**职责边界：** `db.ts` 只管连接与建表；`mappers.ts` 只管字段转换；每个 Repo 一个聚合根；`ManuscriptStore` 只碰文件系统，不碰 SQLite。`core` 不依赖 Claude / 飞书 / 网络。

---

### Task 0: monorepo 脚手架

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `vitest.config.ts`
- Create: `.gitignore`

- [ ] **Step 1: 写根 `package.json`**

```json
{
  "name": "wenmai",
  "private": true,
  "type": "module",
  "packageManager": "pnpm@9.0.0",
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc -b --noEmit || pnpm -r exec tsc --noEmit",
    "build": "pnpm -r run build"
  },
  "devDependencies": {
    "typescript": "^5.5.0",
    "vitest": "^2.0.0",
    "tsx": "^4.16.0",
    "@types/node": "^20.14.0"
  }
}
```

- [ ] **Step 2: 写 `pnpm-workspace.yaml`**

```yaml
packages:
  - "packages/*"
  - "apps/*"
```

- [ ] **Step 3: 写 `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2022"],
    "strict": true,
    "declaration": true,
    "sourceMap": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true
  }
}
```

- [ ] **Step 4: 写 `vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/test/**/*.test.ts'],
    environment: 'node',
  },
});
```

- [ ] **Step 5: 写 `.gitignore`**

```gitignore
node_modules/
dist/
*.tsbuildinfo
.DS_Store
data/
*.db
*.db-wal
*.db-shm
.env
.env.local
```

- [ ] **Step 6: 安装依赖**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm install`
Expected: 安装成功，生成 `pnpm-lock.yaml` 和 `node_modules/`。

- [ ] **Step 7: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add package.json pnpm-workspace.yaml tsconfig.base.json vitest.config.ts .gitignore pnpm-lock.yaml
git commit -m "chore: monorepo 脚手架 (pnpm workspaces + vitest + ts)"
```

---

### Task 1: core 包骨架 + 领域类型

**Files:**
- Create: `packages/core/package.json`
- Create: `packages/core/tsconfig.json`
- Create: `packages/core/src/types.ts`
- Create: `packages/core/src/index.ts`

- [ ] **Step 1: 写 `packages/core/package.json`**

```json
{
  "name": "@wenmai/core",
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
    "better-sqlite3": "^11.1.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.0"
  }
}
```

- [ ] **Step 2: 写 `packages/core/tsconfig.json`**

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

- [ ] **Step 3: 写 `packages/core/src/types.ts`**

```ts
export type SceneStatus = 'unwritten' | 'generating' | 'written' | 'revising';

export interface Project {
  id: string;
  title: string;
  genre: string;      // 题材
  tone: string;       // 总基调
  pov: string;        // 默认视角
  targetWords: number;
  createdAt: number;
  updatedAt: number;
}

export interface Act {
  id: string;
  projectId: string;
  order: number;      // 幕序
  title: string;
}

export interface Chapter {
  id: string;
  actId: string;
  order: number;
  title: string;
}

export interface Scene {
  id: string;
  chapterId: string;
  order: number;
  title: string;
  beat: string;            // 节拍描述
  characterIds: string[];  // 涉及人物 id（P1 仅存储，不建 Character 表）
  location: string;
  goal: string;
  status: SceneStatus;
  summary: string;         // 滚动前情摘要
}

/** 大纲树：一次性取出的只读视图 */
export interface OutlineTree {
  acts: Array<Act & { chapters: Array<Chapter & { scenes: Scene[] }> }>;
}

export type NewProject = Omit<Project, 'id' | 'createdAt' | 'updatedAt'>;
export type NewAct = Omit<Act, 'id'>;
export type NewChapter = Omit<Chapter, 'id'>;
export type NewScene = Omit<Scene, 'id' | 'status' | 'summary'> &
  Partial<Pick<Scene, 'status' | 'summary'>>;
```

- [ ] **Step 4: 写 `packages/core/src/index.ts`（先只导出类型）**

```ts
export * from './types.js';
```

- [ ] **Step 5: 安装 core 依赖**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm install`
Expected: `@wenmai/core` 的 better-sqlite3 被安装（会编译原生模块，需几秒）。

- [ ] **Step 6: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/core/package.json packages/core/tsconfig.json packages/core/src/types.ts packages/core/src/index.ts pnpm-lock.yaml
git commit -m "feat(core): 包骨架与领域类型"
```

---

### Task 2: 数据库连接与 schema

**Files:**
- Create: `packages/core/src/db.ts`
- Test: `packages/core/test/db.test.ts`

- [ ] **Step 1: 写失败测试 `packages/core/test/db.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { openDb } from '../src/db.js';

describe('openDb', () => {
  it('创建全部表并开启外键', () => {
    const db = openDb();
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`)
      .all()
      .map((r: any) => r.name);
    expect(tables).toEqual(expect.arrayContaining(['acts', 'chapters', 'projects', 'scenes']));
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm vitest run packages/core/test/db.test.ts`
Expected: FAIL —「Cannot find module '../src/db.js'」。

- [ ] **Step 3: 写 `packages/core/src/db.ts`**

```ts
import Database from 'better-sqlite3';

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  genre TEXT NOT NULL DEFAULT '',
  tone TEXT NOT NULL DEFAULT '',
  pov TEXT NOT NULL DEFAULT '',
  target_words INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS acts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS chapters (
  id TEXT PRIMARY KEY,
  act_id TEXT NOT NULL REFERENCES acts(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS scenes (
  id TEXT PRIMARY KEY,
  chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  beat TEXT NOT NULL DEFAULT '',
  character_ids TEXT NOT NULL DEFAULT '[]',
  location TEXT NOT NULL DEFAULT '',
  goal TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unwritten',
  summary TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_acts_project ON acts(project_id, ord);
CREATE INDEX IF NOT EXISTS idx_chapters_act ON chapters(act_id, ord);
CREATE INDEX IF NOT EXISTS idx_scenes_chapter ON scenes(chapter_id, ord);
`;

export function openDb(path = ':memory:'): DB {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm vitest run packages/core/test/db.test.ts`
Expected: PASS（1 passed）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/core/src/db.ts packages/core/test/db.test.ts
git commit -m "feat(core): SQLite 连接与 schema"
```

---

### Task 3: 字段映射 mappers

**Files:**
- Create: `packages/core/src/mappers.ts`
- Test: `packages/core/test/mappers.test.ts`

- [ ] **Step 1: 写失败测试 `packages/core/test/mappers.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { rowToScene, sceneToRow } from '../src/mappers.js';

describe('scene mappers', () => {
  it('row(snake) -> Scene(camel)，characterIds 从 JSON 解析', () => {
    const row = {
      id: 's1', chapter_id: 'c1', ord: 2, title: '雨夜', beat: '离别',
      character_ids: '["a","b"]', location: '码头', goal: '交代分手',
      status: 'written', summary: '两人在雨中告别',
    };
    const scene = rowToScene(row);
    expect(scene).toEqual({
      id: 's1', chapterId: 'c1', order: 2, title: '雨夜', beat: '离别',
      characterIds: ['a', 'b'], location: '码头', goal: '交代分手',
      status: 'written', summary: '两人在雨中告别',
    });
  });

  it('Scene(camel) -> row(snake)，characterIds 序列化为 JSON', () => {
    const row = sceneToRow({
      id: 's1', chapterId: 'c1', order: 2, title: '雨夜', beat: '离别',
      characterIds: ['a', 'b'], location: '码头', goal: '交代分手',
      status: 'written', summary: '两人在雨中告别',
    });
    expect(row.chapter_id).toBe('c1');
    expect(row.ord).toBe(2);
    expect(row.character_ids).toBe('["a","b"]');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm vitest run packages/core/test/mappers.test.ts`
Expected: FAIL —「Cannot find module '../src/mappers.js'」。

- [ ] **Step 3: 写 `packages/core/src/mappers.ts`**

```ts
import type { Project, Act, Chapter, Scene } from './types.js';

export function rowToProject(r: any): Project {
  return {
    id: r.id, title: r.title, genre: r.genre, tone: r.tone, pov: r.pov,
    targetWords: r.target_words, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

export function rowToAct(r: any): Act {
  return { id: r.id, projectId: r.project_id, order: r.ord, title: r.title };
}

export function rowToChapter(r: any): Chapter {
  return { id: r.id, actId: r.act_id, order: r.ord, title: r.title };
}

export function rowToScene(r: any): Scene {
  return {
    id: r.id, chapterId: r.chapter_id, order: r.ord, title: r.title, beat: r.beat,
    characterIds: JSON.parse(r.character_ids || '[]'),
    location: r.location, goal: r.goal,
    status: r.status, summary: r.summary,
  };
}

export function sceneToRow(s: Scene) {
  return {
    id: s.id, chapter_id: s.chapterId, ord: s.order, title: s.title, beat: s.beat,
    character_ids: JSON.stringify(s.characterIds),
    location: s.location, goal: s.goal, status: s.status, summary: s.summary,
  };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm vitest run packages/core/test/mappers.test.ts`
Expected: PASS（2 passed）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/core/src/mappers.ts packages/core/test/mappers.test.ts
git commit -m "feat(core): 行/领域对象字段映射"
```

---

### Task 4: ProjectRepo

**Files:**
- Create: `packages/core/src/repositories/project-repo.ts`
- Test: `packages/core/test/project-repo.test.ts`

- [ ] **Step 1: 写失败测试 `packages/core/test/project-repo.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { openDb } from '../src/db.js';
import { ProjectRepo } from '../src/repositories/project-repo.js';

describe('ProjectRepo', () => {
  it('create 返回带 id/时间戳的项目并可 get 回来', () => {
    const repo = new ProjectRepo(openDb());
    const p = repo.create({ title: '测试书', genre: '奇幻', tone: '暗黑', pov: '第三人称有限', targetWords: 120000 });
    expect(p.id).toMatch(/[0-9a-f-]{36}/);
    expect(p.createdAt).toBeGreaterThan(0);
    const got = repo.get(p.id);
    expect(got?.title).toBe('测试书');
    expect(got?.targetWords).toBe(120000);
  });

  it('get 不存在返回 undefined', () => {
    const repo = new ProjectRepo(openDb());
    expect(repo.get('nope')).toBeUndefined();
  });

  it('update 修改字段并推进 updatedAt', () => {
    const repo = new ProjectRepo(openDb());
    const p = repo.create({ title: 'A', genre: '', tone: '', pov: '', targetWords: 0 });
    const updated = repo.update(p.id, { tone: '轻快' });
    expect(updated.tone).toBe('轻快');
    expect(updated.updatedAt).toBeGreaterThanOrEqual(p.updatedAt);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm vitest run packages/core/test/project-repo.test.ts`
Expected: FAIL —「Cannot find module '../src/repositories/project-repo.js'」。

- [ ] **Step 3: 写 `packages/core/src/repositories/project-repo.ts`**

```ts
import { randomUUID } from 'node:crypto';
import type { DB } from '../db.js';
import type { Project, NewProject } from '../types.js';
import { rowToProject } from '../mappers.js';

export class ProjectRepo {
  constructor(private db: DB) {}

  create(input: NewProject): Project {
    const now = Date.now();
    const project: Project = { id: randomUUID(), createdAt: now, updatedAt: now, ...input };
    this.db
      .prepare(
        `INSERT INTO projects (id, title, genre, tone, pov, target_words, created_at, updated_at)
         VALUES (@id, @title, @genre, @tone, @pov, @target_words, @created_at, @updated_at)`
      )
      .run({
        id: project.id, title: project.title, genre: project.genre, tone: project.tone,
        pov: project.pov, target_words: project.targetWords,
        created_at: project.createdAt, updated_at: project.updatedAt,
      });
    return project;
  }

  get(id: string): Project | undefined {
    const row = this.db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id);
    return row ? rowToProject(row) : undefined;
  }

  update(id: string, patch: Partial<NewProject>): Project {
    const current = this.get(id);
    if (!current) throw new Error(`project not found: ${id}`);
    const next: Project = { ...current, ...patch, updatedAt: Date.now() };
    this.db
      .prepare(
        `UPDATE projects SET title=@title, genre=@genre, tone=@tone, pov=@pov,
         target_words=@target_words, updated_at=@updated_at WHERE id=@id`
      )
      .run({
        id: next.id, title: next.title, genre: next.genre, tone: next.tone, pov: next.pov,
        target_words: next.targetWords, updated_at: next.updatedAt,
      });
    return next;
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm vitest run packages/core/test/project-repo.test.ts`
Expected: PASS（3 passed）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/core/src/repositories/project-repo.ts packages/core/test/project-repo.test.ts
git commit -m "feat(core): ProjectRepo（create/get/update）"
```

---

### Task 5: OutlineRepo（幕/章/场景 + 树 + nextUnwritten）

**Files:**
- Create: `packages/core/src/repositories/outline-repo.ts`
- Test: `packages/core/test/outline-repo.test.ts`

- [ ] **Step 1: 写失败测试 `packages/core/test/outline-repo.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { openDb } from '../src/db.js';
import { ProjectRepo } from '../src/repositories/project-repo.js';
import { OutlineRepo } from '../src/repositories/outline-repo.js';

function seed() {
  const db = openDb();
  const projectId = new ProjectRepo(db).create({
    title: 'A', genre: '', tone: '', pov: '', targetWords: 0,
  }).id;
  return { db, outline: new OutlineRepo(db), projectId };
}

describe('OutlineRepo', () => {
  it('按序构建 幕->章->场景 树', () => {
    const { outline, projectId } = seed();
    const act = outline.addAct({ projectId, order: 1, title: '第一幕' });
    const ch = outline.addChapter({ actId: act.id, order: 1, title: '第一章' });
    outline.addScene({ chapterId: ch.id, order: 2, title: '场景二', beat: 'b2', characterIds: [], location: '', goal: '' });
    outline.addScene({ chapterId: ch.id, order: 1, title: '场景一', beat: 'b1', characterIds: ['x'], location: '', goal: '' });

    const tree = outline.getTree(projectId);
    expect(tree.acts).toHaveLength(1);
    expect(tree.acts[0].chapters[0].scenes.map((s) => s.title)).toEqual(['场景一', '场景二']);
    expect(tree.acts[0].chapters[0].scenes[0].characterIds).toEqual(['x']);
  });

  it('新场景默认 status=unwritten', () => {
    const { outline, projectId } = seed();
    const act = outline.addAct({ projectId, order: 1, title: '' });
    const ch = outline.addChapter({ actId: act.id, order: 1, title: '' });
    const s = outline.addScene({ chapterId: ch.id, order: 1, title: 's', beat: '', characterIds: [], location: '', goal: '' });
    expect(s.status).toBe('unwritten');
  });

  it('nextUnwrittenScene 按 幕->章->场景 全局顺序返回第一个未写场景', () => {
    const { outline, projectId } = seed();
    const a1 = outline.addAct({ projectId, order: 1, title: '' });
    const c1 = outline.addChapter({ actId: a1.id, order: 1, title: '' });
    const s1 = outline.addScene({ chapterId: c1.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    const s2 = outline.addScene({ chapterId: c1.id, order: 2, title: 's2', beat: '', characterIds: [], location: '', goal: '' });

    expect(outline.nextUnwrittenScene(projectId)?.id).toBe(s1.id);
    outline.setStatus(s1.id, 'written');
    expect(outline.nextUnwrittenScene(projectId)?.id).toBe(s2.id);
    outline.setStatus(s2.id, 'written');
    expect(outline.nextUnwrittenScene(projectId)).toBeUndefined();
  });

  it('setSummary 写入摘要', () => {
    const { outline, projectId } = seed();
    const a = outline.addAct({ projectId, order: 1, title: '' });
    const c = outline.addChapter({ actId: a.id, order: 1, title: '' });
    const s = outline.addScene({ chapterId: c.id, order: 1, title: 's', beat: '', characterIds: [], location: '', goal: '' });
    outline.setSummary(s.id, '本场景摘要');
    expect(outline.getScene(s.id)?.summary).toBe('本场景摘要');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm vitest run packages/core/test/outline-repo.test.ts`
Expected: FAIL —「Cannot find module '../src/repositories/outline-repo.js'」。

- [ ] **Step 3: 写 `packages/core/src/repositories/outline-repo.ts`**

```ts
import { randomUUID } from 'node:crypto';
import type { DB } from '../db.js';
import type {
  Act, Chapter, Scene, SceneStatus, OutlineTree,
  NewAct, NewChapter, NewScene,
} from '../types.js';
import { rowToAct, rowToChapter, rowToScene, sceneToRow } from '../mappers.js';

export class OutlineRepo {
  constructor(private db: DB) {}

  addAct(input: NewAct): Act {
    const act: Act = { id: randomUUID(), ...input };
    this.db
      .prepare(`INSERT INTO acts (id, project_id, ord, title) VALUES (@id, @project_id, @ord, @title)`)
      .run({ id: act.id, project_id: act.projectId, ord: act.order, title: act.title });
    return act;
  }

  addChapter(input: NewChapter): Chapter {
    const ch: Chapter = { id: randomUUID(), ...input };
    this.db
      .prepare(`INSERT INTO chapters (id, act_id, ord, title) VALUES (@id, @act_id, @ord, @title)`)
      .run({ id: ch.id, act_id: ch.actId, ord: ch.order, title: ch.title });
    return ch;
  }

  addScene(input: NewScene): Scene {
    const scene: Scene = {
      id: randomUUID(),
      ...input,
      status: input.status ?? 'unwritten',
      summary: input.summary ?? '',
    };
    this.db
      .prepare(
        `INSERT INTO scenes (id, chapter_id, ord, title, beat, character_ids, location, goal, status, summary)
         VALUES (@id, @chapter_id, @ord, @title, @beat, @character_ids, @location, @goal, @status, @summary)`
      )
      .run(sceneToRow(scene));
    return scene;
  }

  getScene(id: string): Scene | undefined {
    const row = this.db.prepare(`SELECT * FROM scenes WHERE id = ?`).get(id);
    return row ? rowToScene(row) : undefined;
  }

  setStatus(sceneId: string, status: SceneStatus): void {
    this.db.prepare(`UPDATE scenes SET status = ? WHERE id = ?`).run(status, sceneId);
  }

  setSummary(sceneId: string, summary: string): void {
    this.db.prepare(`UPDATE scenes SET summary = ? WHERE id = ?`).run(summary, sceneId);
  }

  /** 一次性构建大纲树，各级按 ord 升序 */
  getTree(projectId: string): OutlineTree {
    const acts = this.db
      .prepare(`SELECT * FROM acts WHERE project_id = ? ORDER BY ord`)
      .all(projectId)
      .map(rowToAct);
    return {
      acts: acts.map((act) => {
        const chapters = this.db
          .prepare(`SELECT * FROM chapters WHERE act_id = ? ORDER BY ord`)
          .all(act.id)
          .map(rowToChapter);
        return {
          ...act,
          chapters: chapters.map((ch) => ({
            ...ch,
            scenes: this.db
              .prepare(`SELECT * FROM scenes WHERE chapter_id = ? ORDER BY ord`)
              .all(ch.id)
              .map(rowToScene),
          })),
        };
      }),
    };
  }

  /** 按 幕.ord -> 章.ord -> 场景.ord 全局顺序，返回第一个 unwritten 场景 */
  nextUnwrittenScene(projectId: string): Scene | undefined {
    const row = this.db
      .prepare(
        `SELECT s.* FROM scenes s
         JOIN chapters c ON c.id = s.chapter_id
         JOIN acts a ON a.id = c.act_id
         WHERE a.project_id = ? AND s.status = 'unwritten'
         ORDER BY a.ord, c.ord, s.ord
         LIMIT 1`
      )
      .get(projectId);
    return row ? rowToScene(row) : undefined;
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm vitest run packages/core/test/outline-repo.test.ts`
Expected: PASS（4 passed）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/core/src/repositories/outline-repo.ts packages/core/test/outline-repo.test.ts
git commit -m "feat(core): OutlineRepo（幕/章/场景 + 树 + nextUnwritten）"
```

---

### Task 6: ManuscriptStore（正文 markdown 落盘）

**Files:**
- Create: `packages/core/src/manuscript-store.ts`
- Test: `packages/core/test/manuscript-store.test.ts`

- [ ] **Step 1: 写失败测试 `packages/core/test/manuscript-store.test.ts`**

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ManuscriptStore } from '../src/manuscript-store.js';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'wenmai-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('ManuscriptStore', () => {
  it('写入后能读回同样正文', () => {
    const store = new ManuscriptStore(root);
    store.write('chapter-1', 'scene-1', '雨落在码头。');
    expect(store.read('chapter-1', 'scene-1')).toBe('雨落在码头。');
  });

  it('读不存在的场景返回 undefined', () => {
    const store = new ManuscriptStore(root);
    expect(store.read('c', 's')).toBeUndefined();
  });

  it('overwrite 覆盖旧正文', () => {
    const store = new ManuscriptStore(root);
    store.write('c1', 's1', '旧');
    store.write('c1', 's1', '新');
    expect(store.read('c1', 's1')).toBe('新');
  });

  it('path 返回场景 md 的绝对路径', () => {
    const store = new ManuscriptStore(root);
    expect(store.path('c1', 's1')).toBe(join(root, 'c1', 's1.md'));
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm vitest run packages/core/test/manuscript-store.test.ts`
Expected: FAIL —「Cannot find module '../src/manuscript-store.js'」。

- [ ] **Step 3: 写 `packages/core/src/manuscript-store.ts`**

```ts
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 正文以 markdown 落盘：<root>/<chapterId>/<sceneId>.md */
export class ManuscriptStore {
  constructor(private root: string) {}

  path(chapterId: string, sceneId: string): string {
    return join(this.root, chapterId, `${sceneId}.md`);
  }

  write(chapterId: string, sceneId: string, text: string): void {
    const p = this.path(chapterId, sceneId);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text, 'utf8');
  }

  read(chapterId: string, sceneId: string): string | undefined {
    const p = this.path(chapterId, sceneId);
    return existsSync(p) ? readFileSync(p, 'utf8') : undefined;
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm vitest run packages/core/test/manuscript-store.test.ts`
Expected: PASS（4 passed）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/core/src/manuscript-store.ts packages/core/test/manuscript-store.test.ts
git commit -m "feat(core): ManuscriptStore（正文 md 落盘）"
```

---

### Task 7: 公开导出 + 全量校验

**Files:**
- Modify: `packages/core/src/index.ts`

- [ ] **Step 1: 更新 `packages/core/src/index.ts` 导出全部公开 API**

```ts
export * from './types.js';
export { openDb } from './db.js';
export type { DB } from './db.js';
export { ProjectRepo } from './repositories/project-repo.js';
export { OutlineRepo } from './repositories/outline-repo.js';
export { ManuscriptStore } from './manuscript-store.js';
```

- [ ] **Step 2: 运行全部测试**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm test`
Expected: 所有测试 PASS（db + mappers + project-repo + outline-repo + manuscript-store）。

- [ ] **Step 3: 类型检查**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm -C packages/core exec tsc --noEmit`
Expected: 无类型错误。

- [ ] **Step 4: 构建 core**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && pnpm -C packages/core run build`
Expected: 生成 `packages/core/dist/`，无错误。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/core/src/index.ts
git commit -m "feat(core): 公开导出并通过 test + tsc + build"
```

---

## 验收标准（P1 完成的定义）

- `pnpm test` 全绿：db / mappers / ProjectRepo / OutlineRepo / ManuscriptStore。
- `pnpm -C packages/core exec tsc --noEmit` 无错误。
- `pnpm -C packages/core run build` 产出 `dist/`。
- 可通过 `@wenmai/core` 导入：`openDb / ProjectRepo / OutlineRepo / ManuscriptStore` 及全部类型。
- 能力：创建项目 → 建幕/章/场景大纲树 → 查询 `nextUnwrittenScene` → 写读场景正文 → 标记状态/写摘要。这是 P2 写作引擎的存储底座。

## 与后续计划的衔接

- P2 引擎将消费 `OutlineRepo.nextUnwrittenScene`、`ManuscriptStore.write`、`OutlineRepo.setStatus/setSummary`。
- P3 RAG 的设定库（Character/Worldbuilding/StyleSample/PlotDevice）表在其计划内新增；P1 的 `scenes.character_ids` 仅存储 id 字符串，届时对接。
- run_state（运行态/断点）表在 P2 引擎计划内定义，不属于 P1。
