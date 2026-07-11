# P3 RAG 喂养 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现 `packages/rag`：把导入的文学素材切片、按类型分类、向量化、存入向量库，并在写作时按写作意图做分类检索，把参考片段注入生成上下文——让"喂养"真正影响 Claude 的产出。同时把 P2 复审建议的 `recover()` 裸 SQL 重构进 `OutlineRepo.recoverGenerating()`。

**Architecture:** 新包 `@wenmai/rag`（依赖 `@wenmai/core`，**不依赖 `@wenmai/engine`**）。三个可注入抽象——`Embedder`（向量化）、`ChunkClassifier`（分类）、`VectorStore`（存/检索）——单测用确定性 Fake + `MemoryVectorStore`（内存余弦相似度）；生产用 `OllamaEmbedder`(bge-m3) + `LanceVectorStore`（LanceDB，仅 tsc 验证）。`Ingestor` 编排"切片→分类→向量化→入库"；`RagRetriever` 按场景意图分类型检索并格式化成参考文本。引擎解耦：`@wenmai/engine` 定义 `SceneRetriever` 接口，`RagRetriever` 结构化实现它，通过依赖注入接入 `WritingEngine`（engine 不 import rag）。`assembleSceneContext` 增加可选 `references` 参数。

**Tech Stack:** TypeScript (NodeNext ESM), `@wenmai/core`, `@lancedb/lancedb`, Ollama(bge-m3, HTTP), vitest, tsx。

---

## 文件结构

```
wenmai/
  packages/rag/
    package.json                 # @wenmai/rag
    tsconfig.json
    src/
      types.ts                   # ChunkType / Chunk / VectorRecord / SceneQuery
      chunk.ts                   # chunkText（纯函数）
      classify.ts                # ChunkClassifier 接口 + RuleClassifier
      embed.ts                   # Embedder 接口 + OllamaEmbedder
      store.ts                   # VectorStore 接口 + MemoryVectorStore
      lance-store.ts             # LanceVectorStore（生产，仅 tsc）
      ingest.ts                  # Ingestor
      retriever.ts               # RagRetriever（implements SceneRetriever 结构）
      index.ts
    test/
      chunk.test.ts
      classify.test.ts
      store.test.ts
      ingest.test.ts
      retriever.test.ts
  packages/engine/               # 改动：新增 SceneRetriever 接口 + 接入
    src/retriever-port.ts        # SceneRetriever 接口（engine 侧端口）
    src/context.ts               # 加可选 references 参数
    src/engine.ts                # 注入可选 retriever
  packages/core/                 # 改动：OutlineRepo.recoverGenerating
```

**职责边界：** 每个抽象一个文件；`chunk.ts`/`classify.ts`(Rule) 纯逻辑；`embed.ts`/`lance-store.ts` 碰外部服务（不单测）；`ingest.ts`/`retriever.ts` 只依赖注入的抽象。engine 通过 `SceneRetriever` 端口接 rag，二者无直接依赖。

---

### Task 0: rag 包骨架 + 领域类型

**Files:**
- Create: `packages/rag/package.json`
- Create: `packages/rag/tsconfig.json`
- Create: `packages/rag/src/types.ts`

- [ ] **Step 1: 写 `packages/rag/package.json`**

```json
{
  "name": "@wenmai/rag",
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
    "@lancedb/lancedb": "^0.31.0"
  }
}
```

- [ ] **Step 2: 写 `packages/rag/tsconfig.json`**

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

- [ ] **Step 3: 写 `packages/rag/src/types.ts`**

```ts
export type ChunkType = 'character' | 'worldbuilding' | 'style' | 'plot' | 'generic';

export const CHUNK_TYPES: ChunkType[] = ['character', 'worldbuilding', 'style', 'plot', 'generic'];

/** 一段素材切片 */
export interface Chunk {
  id: string;
  projectId: string;
  source: string;   // 素材来源（如文件名）
  type: ChunkType;
  text: string;
}

/** 带向量的切片（入库单元） */
export interface VectorRecord extends Chunk {
  vector: number[];
}

/** 检索命中的切片 + 相似度分 */
export interface RetrievedChunk extends Chunk {
  score: number;
}
```

- [ ] **Step 4: 安装依赖**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npm install`
Expected: 安装成功（本机已验证 0.31.0 可装，约 8s/109 包）。`@lancedb/lancedb` 是原生模块，有 darwin 预编译包。若该版本解析/编译失败，运行 `npm view @lancedb/lancedb version` 用最新可解析版本，并在报告说明；若原生编译在本机彻底失败，仍继续（`LanceVectorStore` 只做 tsc 校验、不在测试中实例化），但报告为 DONE_WITH_CONCERNS。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/rag/package.json packages/rag/tsconfig.json packages/rag/src/types.ts package-lock.json
git commit -m "chore(rag): 包骨架与领域类型"
```

---

### Task 1: 切片 chunkText（TDD）

**Files:**
- Create: `packages/rag/src/chunk.ts`
- Test: `packages/rag/test/chunk.test.ts`

- [ ] **Step 1: 写失败测试 `packages/rag/test/chunk.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { chunkText } from '../src/chunk.js';

describe('chunkText', () => {
  it('按空行分段', () => {
    const chunks = chunkText('第一段。\n\n第二段。\n\n第三段。', { maxChars: 100 });
    expect(chunks).toEqual(['第一段。', '第二段。', '第三段。']);
  });

  it('把过短的相邻段合并到不超过 maxChars', () => {
    const chunks = chunkText('aaa\n\nbbb\n\ncccccccc', { maxChars: 8 });
    // 'aaa'(3) + 'bbb'(3) 合成一块(=7<=8)；'cccccccc'(9) 自成一块（超也不再拆分本段）
    expect(chunks[0]).toContain('aaa');
    expect(chunks[0]).toContain('bbb');
    expect(chunks[chunks.length - 1]).toContain('cccccccc');
  });

  it('去除空白段并 trim', () => {
    const chunks = chunkText('  甲  \n\n\n\n   \n\n乙', { maxChars: 100 });
    expect(chunks).toEqual(['甲', '乙']);
  });

  it('空输入返回空数组', () => {
    expect(chunkText('   ', { maxChars: 100 })).toEqual([]);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/rag/test/chunk.test.ts`
Expected: FAIL —「Cannot find module '../src/chunk.js'」。

- [ ] **Step 3: 写 `packages/rag/src/chunk.ts`**

```ts
export interface ChunkOptions {
  /** 单块目标最大字符数 */
  maxChars: number;
}

/**
 * 按空行分段，再把相邻小段贪心合并到不超过 maxChars。
 * 单段本身超过 maxChars 时不再切分（保持段落完整）。
 */
export function chunkText(text: string, opts: ChunkOptions): string[] {
  const paras = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const out: string[] = [];
  let buf = '';
  for (const p of paras) {
    if (buf === '') {
      buf = p;
    } else if (buf.length + 1 + p.length <= opts.maxChars) {
      buf = `${buf}\n${p}`;
    } else {
      out.push(buf);
      buf = p;
    }
  }
  if (buf !== '') out.push(buf);
  return out;
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/rag/test/chunk.test.ts`
Expected: PASS（4 passed）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/rag/src/chunk.ts packages/rag/test/chunk.test.ts
git commit -m "feat(rag): chunkText 切片"
```

---

### Task 2: 分类 ChunkClassifier + RuleClassifier（TDD）

**Files:**
- Create: `packages/rag/src/classify.ts`
- Test: `packages/rag/test/classify.test.ts`

- [ ] **Step 1: 写失败测试 `packages/rag/test/classify.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { RuleClassifier } from '../src/classify.js';

describe('RuleClassifier', () => {
  const c = new RuleClassifier();

  it('含人物设定关键词 → character', async () => {
    expect(await c.classify('人物：林小满，性格孤僻，二十七岁')).toBe('character');
  });

  it('含世界观关键词 → worldbuilding', async () => {
    expect(await c.classify('这个世界的魔法体系由三条法则支配')).toBe('worldbuilding');
  });

  it('含情节/桥段关键词 → plot', async () => {
    expect(await c.classify('情节：主角在雨夜揭穿了反派的阴谋')).toBe('plot');
  });

  it('含文风标注 → style', async () => {
    expect(await c.classify('文风示例：短句。冷峻。留白。')).toBe('style');
  });

  it('无明显信号 → generic', async () => {
    expect(await c.classify('今天天气不错。')).toBe('generic');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/rag/test/classify.test.ts`
Expected: FAIL —「Cannot find module '../src/classify.js'」。

- [ ] **Step 3: 写 `packages/rag/src/classify.ts`**

```ts
import type { ChunkType } from './types.js';

/** 把一段文本判成一个类型。可注入，便于将来换成 LLM 分类器。 */
export interface ChunkClassifier {
  classify(text: string): Promise<ChunkType>;
}

const RULES: Array<{ type: ChunkType; keywords: string[] }> = [
  { type: 'character', keywords: ['人物', '性格', '角色设定', '主角', '外貌', '身世'] },
  { type: 'worldbuilding', keywords: ['世界观', '设定', '体系', '法则', '地图', '历史', '种族'] },
  { type: 'plot', keywords: ['情节', '桥段', '冲突', '阴谋', '转折', '结局', '揭穿'] },
  { type: 'style', keywords: ['文风', '笔法', '短句', '留白', '风格', '文体'] },
];

/** 关键词规则分类器：确定性、零依赖。命中优先级按 RULES 顺序。 */
export class RuleClassifier implements ChunkClassifier {
  async classify(text: string): Promise<ChunkType> {
    for (const rule of RULES) {
      if (rule.keywords.some((k) => text.includes(k))) return rule.type;
    }
    return 'generic';
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/rag/test/classify.test.ts`
Expected: PASS（5 passed）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/rag/src/classify.ts packages/rag/test/classify.test.ts
git commit -m "feat(rag): ChunkClassifier 接口 + RuleClassifier"
```

---

### Task 3: 向量库 VectorStore + MemoryVectorStore（TDD）

**Files:**
- Create: `packages/rag/src/store.ts`
- Test: `packages/rag/test/store.test.ts`

- [ ] **Step 1: 写失败测试 `packages/rag/test/store.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { MemoryVectorStore } from '../src/store.js';
import type { VectorRecord } from '../src/types.js';

function rec(id: string, type: VectorRecord['type'], vector: number[]): VectorRecord {
  return { id, projectId: 'p1', source: 'src', type, text: `text-${id}`, vector };
}

describe('MemoryVectorStore', () => {
  it('search 按余弦相似度降序返回 topK', async () => {
    const store = new MemoryVectorStore();
    await store.add([
      rec('a', 'generic', [1, 0]),
      rec('b', 'generic', [0.9, 0.1]),
      rec('c', 'generic', [0, 1]),
    ]);
    const hits = await store.search([1, 0], { topK: 2 });
    expect(hits.map((h) => h.id)).toEqual(['a', 'b']);
    expect(hits[0].score).toBeGreaterThanOrEqual(hits[1].score);
  });

  it('type 过滤只返回该类型', async () => {
    const store = new MemoryVectorStore();
    await store.add([
      rec('a', 'style', [1, 0]),
      rec('b', 'plot', [1, 0]),
    ]);
    const hits = await store.search([1, 0], { type: 'plot', topK: 5 });
    expect(hits.map((h) => h.id)).toEqual(['b']);
  });

  it('空库返回空数组', async () => {
    const store = new MemoryVectorStore();
    expect(await store.search([1, 0], { topK: 3 })).toEqual([]);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/rag/test/store.test.ts`
Expected: FAIL —「Cannot find module '../src/store.js'」。

- [ ] **Step 3: 写 `packages/rag/src/store.ts`**

```ts
import type { Chunk, ChunkType, RetrievedChunk, VectorRecord } from './types.js';

export interface SearchOptions {
  type?: ChunkType;
  topK: number;
}

export interface VectorStore {
  add(records: VectorRecord[]): Promise<void>;
  search(vector: number[], opts: SearchOptions): Promise<RetrievedChunk[]>;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** 内存向量库：确定性、零外部依赖，适合测试与小规模本地用。 */
export class MemoryVectorStore implements VectorStore {
  private records: VectorRecord[] = [];

  async add(records: VectorRecord[]): Promise<void> {
    this.records.push(...records);
  }

  async search(vector: number[], opts: SearchOptions): Promise<RetrievedChunk[]> {
    const pool = opts.type ? this.records.filter((r) => r.type === opts.type) : this.records;
    return pool
      .map((r): RetrievedChunk => {
        const { vector: _v, ...chunk } = r;
        void _v;
        return { ...(chunk as Chunk), score: cosine(vector, r.vector) };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, opts.topK);
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/rag/test/store.test.ts`
Expected: PASS（3 passed）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/rag/src/store.ts packages/rag/test/store.test.ts
git commit -m "feat(rag): VectorStore 接口 + MemoryVectorStore"
```

---

### Task 4: Embedder 接口 + Ingestor（TDD，用 Fake）

**Files:**
- Create: `packages/rag/src/embed.ts`
- Create: `packages/rag/src/ingest.ts`
- Test: `packages/rag/test/ingest.test.ts`

- [ ] **Step 1: 写 `packages/rag/src/embed.ts`（接口 + 生产实现；接口本步即用，OllamaEmbedder 仅 tsc）**

```ts
/** 文本向量化。可注入，测试用假实现。 */
export interface Embedder {
  embed(texts: string[]): Promise<number[][]>;
}

export interface OllamaEmbedderConfig {
  /** Ollama 地址，默认 http://localhost:11434 */
  baseUrl?: string;
  /** 模型名，默认 bge-m3 */
  model?: string;
}

/** 通过本地 Ollama 的 bge-m3 做向量化（不出本机）。 */
export class OllamaEmbedder implements Embedder {
  private baseUrl: string;
  private model: string;

  constructor(config: OllamaEmbedderConfig = {}) {
    this.baseUrl = config.baseUrl ?? process.env.WENMAI_OLLAMA_URL ?? 'http://localhost:11434';
    this.model = config.model ?? process.env.WENMAI_EMBED_MODEL ?? 'bge-m3';
  }

  async embed(texts: string[]): Promise<number[][]> {
    const res = await fetch(`${this.baseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: this.model, input: texts }),
    });
    if (!res.ok) throw new Error(`Ollama embed 失败 ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as { embeddings: number[][] };
    if (!data.embeddings || data.embeddings.length !== texts.length) {
      throw new Error('Ollama embed 返回的向量数与输入不符');
    }
    return data.embeddings;
  }
}
```

- [ ] **Step 2: 写失败测试 `packages/rag/test/ingest.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import type { Embedder } from '../src/embed.js';
import { MemoryVectorStore } from '../src/store.js';
import { RuleClassifier } from '../src/classify.js';
import { Ingestor } from '../src/ingest.js';

class FakeEmbedder implements Embedder {
  async embed(texts: string[]): Promise<number[][]> {
    // 每段一个确定性 2 维向量：[长度, 首字符码]
    return texts.map((t) => [t.length, t.charCodeAt(0) || 0]);
  }
}

describe('Ingestor', () => {
  it('切片→分类→向量化→入库，返回入库数', async () => {
    const store = new MemoryVectorStore();
    const ingestor = new Ingestor({ classifier: new RuleClassifier(), embedder: new FakeEmbedder(), store });

    const n = await ingestor.ingest('p1', 'file.txt', '人物：林小满，孤僻。\n\n情节：他揭穿了阴谋。');
    expect(n).toBe(2);

    // 按类型检索能取回
    const chars = await store.search([6, 20], { type: 'character', topK: 5 });
    const plots = await store.search([6, 20], { type: 'plot', topK: 5 });
    expect(chars.length).toBe(1);
    expect(plots.length).toBe(1);
    expect(chars[0].projectId).toBe('p1');
    expect(chars[0].source).toBe('file.txt');
  });

  it('空素材入库 0 段', async () => {
    const store = new MemoryVectorStore();
    const ingestor = new Ingestor({ classifier: new RuleClassifier(), embedder: new FakeEmbedder(), store });
    expect(await ingestor.ingest('p1', 'x', '   \n\n  ')).toBe(0);
  });
});
```

- [ ] **Step 3: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/rag/test/ingest.test.ts`
Expected: FAIL —「Cannot find module '../src/ingest.js'」。

- [ ] **Step 4: 写 `packages/rag/src/ingest.ts`**

```ts
import { randomUUID } from 'node:crypto';
import type { ChunkClassifier } from './classify.js';
import type { Embedder } from './embed.js';
import type { VectorStore } from './store.js';
import type { VectorRecord } from './types.js';
import { chunkText } from './chunk.js';

export interface IngestorDeps {
  classifier: ChunkClassifier;
  embedder: Embedder;
  store: VectorStore;
}

export interface IngestOptions {
  maxChars?: number;
}

/** 编排喂养管线：切片→分类→向量化→入库。返回入库的切片数。 */
export class Ingestor {
  constructor(private deps: IngestorDeps) {}

  async ingest(projectId: string, source: string, text: string, opts: IngestOptions = {}): Promise<number> {
    const pieces = chunkText(text, { maxChars: opts.maxChars ?? 500 });
    if (pieces.length === 0) return 0;

    const types = await Promise.all(pieces.map((p) => this.deps.classifier.classify(p)));
    const vectors = await this.deps.embedder.embed(pieces);

    const records: VectorRecord[] = pieces.map((text, i) => ({
      id: randomUUID(),
      projectId,
      source,
      type: types[i],
      text,
      vector: vectors[i],
    }));
    await this.deps.store.add(records);
    return records.length;
  }
}
```

- [ ] **Step 5: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/rag/test/ingest.test.ts`
Expected: PASS（2 passed）。

- [ ] **Step 6: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/rag/src/embed.ts packages/rag/src/ingest.ts packages/rag/test/ingest.test.ts
git commit -m "feat(rag): Embedder 接口 + OllamaEmbedder + Ingestor 管线"
```

---

### Task 5: RagRetriever（TDD，用 Fake）

**Files:**
- Create: `packages/rag/src/retriever.ts`
- Test: `packages/rag/test/retriever.test.ts`

- [ ] **Step 1: 写失败测试 `packages/rag/test/retriever.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import type { Scene } from '@wenmai/core';
import type { Embedder } from '../src/embed.js';
import { MemoryVectorStore } from '../src/store.js';
import { RagRetriever } from '../src/retriever.js';
import type { VectorRecord } from '../src/types.js';

class FakeEmbedder implements Embedder {
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => [t.length, t.charCodeAt(0) || 0]);
  }
}

const scene: Scene = {
  id: 's1', chapterId: 'c1', order: 1, title: '码头', beat: '离别',
  characterIds: ['林'], location: '港口', goal: '交代分离',
  status: 'unwritten', summary: '',
};

function rec(id: string, type: VectorRecord['type'], text: string): VectorRecord {
  return { id, projectId: 'p1', source: 's', type, text, vector: [text.length, text.charCodeAt(0) || 0] };
}

describe('RagRetriever', () => {
  it('retrieve 返回按类型分组的参考文本，含命中片段', async () => {
    const store = new MemoryVectorStore();
    await store.add([
      rec('a', 'style', '短句。冷峻。'),
      rec('b', 'plot', '雨夜的离别桥段'),
      rec('c', 'character', '林：沉默寡言'),
      rec('d', 'generic', '无关内容'),
    ]);
    const retriever = new RagRetriever({ embedder: new FakeEmbedder(), store }, { topKPerType: 2 });

    const text = await retriever.retrieve('p1', scene);
    expect(text).toContain('参考');
    // 至少命中某些类型标题
    expect(text).toMatch(/文风|情节|人物/);
    expect(text).toContain('冷峻'); // style 命中的原文片段被带出
  });

  it('空库返回空串（不注入噪声）', async () => {
    const store = new MemoryVectorStore();
    const retriever = new RagRetriever({ embedder: new FakeEmbedder(), store }, { topKPerType: 2 });
    expect(await retriever.retrieve('p1', scene)).toBe('');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/rag/test/retriever.test.ts`
Expected: FAIL —「Cannot find module '../src/retriever.js'」。

- [ ] **Step 3: 写 `packages/rag/src/retriever.ts`**

```ts
import type { Scene } from '@wenmai/core';
import type { Embedder } from './embed.js';
import type { VectorStore } from './store.js';
import type { ChunkType, RetrievedChunk } from './types.js';

export interface RetrieverDeps {
  embedder: Embedder;
  store: VectorStore;
}

export interface RetrieverOptions {
  topKPerType?: number;
}

const TYPE_LABEL: Record<Exclude<ChunkType, 'generic'>, string> = {
  style: '文风参考',
  plot: '情节/桥段参考',
  character: '人物设定参考',
  worldbuilding: '世界观参考',
};

// 检索这几类（generic 不主动注入，避免噪声）
const QUERY_TYPES: Array<Exclude<ChunkType, 'generic'>> = ['style', 'plot', 'character', 'worldbuilding'];

/**
 * 按场景意图分类型检索，拼成结构化参考文本。
 * 结构上实现 engine 的 SceneRetriever 端口（retrieve(projectId, scene): Promise<string>）。
 */
export class RagRetriever {
  constructor(private deps: RetrieverDeps, private opts: RetrieverOptions = {}) {}

  private sceneQuery(scene: Scene): string {
    return [scene.beat, scene.goal, scene.location, scene.characterIds.join('、')]
      .filter((s) => s && s.length > 0)
      .join('；');
  }

  async retrieve(projectId: string, scene: Scene): Promise<string> {
    const topK = this.opts.topKPerType ?? 3;
    const [queryVec] = await this.deps.embedder.embed([this.sceneQuery(scene)]);

    const sections: string[] = [];
    for (const type of QUERY_TYPES) {
      const hits: RetrievedChunk[] = await this.deps.store.search(queryVec, { type, topK });
      const scoped = hits.filter((h) => h.projectId === projectId);
      if (scoped.length === 0) continue;
      const body = scoped.map((h, i) => `  ${i + 1}. ${h.text}`).join('\n');
      sections.push(`【${TYPE_LABEL[type]}】\n${body}`);
    }

    if (sections.length === 0) return '';
    return `【参考素材】\n${sections.join('\n\n')}`;
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/rag/test/retriever.test.ts`
Expected: PASS（2 passed）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/rag/src/retriever.ts packages/rag/test/retriever.test.ts
git commit -m "feat(rag): RagRetriever 分类型检索"
```

---

### Task 6: LanceVectorStore（生产，仅 tsc）+ rag 导出

**Files:**
- Create: `packages/rag/src/lance-store.ts`
- Create: `packages/rag/src/index.ts`

- [ ] **Step 1: 写 `packages/rag/src/lance-store.ts`**

```ts
import * as lancedb from '@lancedb/lancedb';
import type { RetrievedChunk, VectorRecord } from './types.js';
import type { SearchOptions, VectorStore } from './store.js';

/**
 * LanceDB 落盘向量库（生产用；不在单测中实例化，仅 tsc 校验）。
 * 表结构：id/project_id/source/type/text/vector。
 */
export class LanceVectorStore implements VectorStore {
  private constructor(private table: lancedb.Table) {}

  /** 打开/创建落盘于 dir 的向量库表 */
  static async open(dir: string, tableName = 'chunks'): Promise<LanceVectorStore> {
    const db = await lancedb.connect(dir);
    const names = await db.tableNames();
    let table: lancedb.Table;
    if (names.includes(tableName)) {
      table = await db.openTable(tableName);
    } else {
      // 用一条占位行确定 schema，然后删掉
      table = await db.createTable(tableName, [
        { id: '__seed__', project_id: '', source: '', type: 'generic', text: '', vector: [0] },
      ]);
      await table.delete("id = '__seed__'");
    }
    return new LanceVectorStore(table);
  }

  async add(records: VectorRecord[]): Promise<void> {
    if (records.length === 0) return;
    await this.table.add(
      records.map((r) => ({
        id: r.id, project_id: r.projectId, source: r.source, type: r.type, text: r.text, vector: r.vector,
      }))
    );
  }

  async search(vector: number[], opts: SearchOptions): Promise<RetrievedChunk[]> {
    let q = this.table.vectorSearch(vector).limit(opts.topK);
    if (opts.type) q = q.where(`type = '${opts.type}'`);
    const rows = (await q.toArray()) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      source: String(row.source),
      type: row.type as RetrievedChunk['type'],
      text: String(row.text),
      score: typeof row._distance === 'number' ? -row._distance : 0,
    }));
  }
}
```

- [ ] **Step 2: 写 `packages/rag/src/index.ts`**

```ts
export * from './types.js';
export { chunkText } from './chunk.js';
export type { ChunkOptions } from './chunk.js';
export { RuleClassifier } from './classify.js';
export type { ChunkClassifier } from './classify.js';
export { OllamaEmbedder } from './embed.js';
export type { Embedder, OllamaEmbedderConfig } from './embed.js';
export { MemoryVectorStore } from './store.js';
export type { VectorStore, SearchOptions } from './store.js';
export { LanceVectorStore } from './lance-store.js';
export { Ingestor } from './ingest.js';
export type { IngestorDeps, IngestOptions } from './ingest.js';
export { RagRetriever } from './retriever.js';
export type { RetrieverDeps, RetrieverOptions } from './retriever.js';
```

- [ ] **Step 3: 类型检查**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx tsc --noEmit -p packages/rag/tsconfig.json`
Expected: 无类型错误。若 `@lancedb/lancedb` 的 API（`connect`/`createTable`/`openTable`/`vectorSearch`/`where`/`toArray`/`Table` 类型）与上面不符，按装到的版本的真实类型最小改动使其编译（保持"打开/创建表、add、按 type 过滤的向量检索"三项行为不变），并在报告说明。

- [ ] **Step 4: 运行 rag 全部测试确认未回归**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/rag`
Expected: PASS（chunk 4 + classify 5 + store 3 + ingest 2 + retriever 2 = 16）。

- [ ] **Step 5: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/rag/src/lance-store.ts packages/rag/src/index.ts
git commit -m "feat(rag): LanceVectorStore + 公开导出"
```

---

### Task 7: core 重构 — OutlineRepo.recoverGenerating（TDD）

**Files:**
- Modify: `packages/core/src/repositories/outline-repo.ts`
- Test: `packages/core/test/outline-repo.test.ts`（追加用例）

- [ ] **Step 1: 在 `packages/core/test/outline-repo.test.ts` 的 `describe('OutlineRepo', ...)` 块末尾追加测试**

```ts
  it('recoverGenerating 把本项目的 generating 场景复位为 unwritten', () => {
    const { outline, projectId } = seed();
    const a = outline.addAct({ projectId, order: 1, title: '' });
    const c = outline.addChapter({ actId: a.id, order: 1, title: '' });
    const s1 = outline.addScene({ chapterId: c.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    const s2 = outline.addScene({ chapterId: c.id, order: 2, title: 's2', beat: '', characterIds: [], location: '', goal: '' });
    outline.setStatus(s1.id, 'generating');
    outline.setStatus(s2.id, 'written');

    outline.recoverGenerating(projectId);
    expect(outline.getScene(s1.id)!.status).toBe('unwritten');
    expect(outline.getScene(s2.id)!.status).toBe('written'); // 不动已写的
  });
```

- [ ] **Step 2: 运行确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/core/test/outline-repo.test.ts`
Expected: FAIL —「outline.recoverGenerating is not a function」。

- [ ] **Step 3: 在 `packages/core/src/repositories/outline-repo.ts` 的 `OutlineRepo` 类里，`setSummary` 方法之后新增方法**

```ts
  /** 把本项目所有 generating 场景复位为 unwritten（用于断点续写恢复） */
  recoverGenerating(projectId: string): void {
    this.db
      .prepare(
        `UPDATE scenes SET status = 'unwritten'
         WHERE status = 'generating' AND chapter_id IN (
           SELECT c.id FROM chapters c JOIN acts a ON a.id = c.act_id WHERE a.project_id = ?
         )`
      )
      .run(projectId);
  }
```

- [ ] **Step 4: 运行确认通过**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/core/test/outline-repo.test.ts`
Expected: PASS（原 6 + 新 1 = 7）。

- [ ] **Step 5: 构建 core（供 engine 消费其 dist 类型）**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npm run build --workspace @wenmai/core`
Expected: 无错误。

- [ ] **Step 6: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/core/src/repositories/outline-repo.ts packages/core/test/outline-repo.test.ts
git commit -m "refactor(core): OutlineRepo.recoverGenerating（从 engine 上移裸 SQL）"
```

---

### Task 8: engine 接入 — SceneRetriever 端口 + context/engine 改造（TDD）

**Files:**
- Create: `packages/engine/src/retriever-port.ts`
- Modify: `packages/engine/src/context.ts`
- Modify: `packages/engine/src/engine.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/test/context.test.ts`（追加）、`packages/engine/test/engine.test.ts`（追加）

- [ ] **Step 1: 写 `packages/engine/src/retriever-port.ts`**

```ts
import type { Scene } from '@wenmai/core';

/**
 * 引擎侧检索端口：由 @wenmai/rag 的 RagRetriever 结构化实现。
 * 返回格式化好的参考文本；无可注入时返回空串。
 */
export interface SceneRetriever {
  retrieve(projectId: string, scene: Scene): Promise<string>;
}
```

- [ ] **Step 2: 追加 context 测试到 `packages/engine/test/context.test.ts`（在 describe 块末尾）**

```ts
  it('传入 references 时 prompt 追加参考段', () => {
    const { prompt } = assembleSceneContext({
      project, scene, priorSummaries: [], references: '【参考素材】\n【文风参考】\n  1. 短句。冷峻。',
    });
    expect(prompt).toContain('【参考素材】');
    expect(prompt).toContain('冷峻');
  });

  it('references 为空串时不追加参考段', () => {
    const { prompt } = assembleSceneContext({ project, scene, priorSummaries: [], references: '' });
    expect(prompt).not.toContain('【参考素材】');
  });
```

- [ ] **Step 3: 改 `packages/engine/src/context.ts`——`SceneContextInput` 增可选 `references`，并在 prompt 注入**

把 `SceneContextInput` 接口改为：
```ts
export interface SceneContextInput {
  project: Project;
  scene: Scene;
  /** 已写场景的摘要，按全局顺序 */
  priorSummaries: string[];
  /** RAG 检索到的参考文本（可选） */
  references?: string;
}
```
在 `assembleSceneContext` 函数体内，`parts.push('请写出这一场景的正文。');` 这一行**之前**插入：
```ts
  if (input.references && input.references.trim().length > 0) {
    parts.push(input.references.trim());
    parts.push('');
  }
```

- [ ] **Step 4: 追加 engine 测试到 `packages/engine/test/engine.test.ts`（在 describe 块末尾）**

```ts
  it('注入 retriever 时把参考文本带进生成 prompt', async () => {
    const t = setup(); cleanup.push(t.root);
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '离别', characterIds: [], location: '', goal: '' });
    const withRetriever = new WritingEngine({
      db: t.db, projects: t.projects, outline: t.outline, manuscript: t.manuscript, runState: t.runState,
      llm: t.llm,
      retriever: { async retrieve() { return '【参考素材】\n短句。冷峻。'; } },
    });
    await withRetriever.writeNextScene(t.projectId);
    expect(t.llm.generateCalls[0]).toContain('【参考素材】');
  });
```
（`t.llm` 是既有的 `FakeLlmClient`，其 `generateCalls` 记录每次 prompt。）

- [ ] **Step 5: 改 `packages/engine/src/engine.ts`**

在文件顶部 import 增加：
```ts
import type { SceneRetriever } from './retriever-port.js';
```
`EngineDeps` 接口增加可选字段：
```ts
  /** 可选：RAG 检索端口。注入后，每个场景生成前拉取参考素材。 */
  retriever?: SceneRetriever;
```
在 `writeNextScene` 里，把
```ts
    const ctx = assembleSceneContext({
      project,
      scene,
      priorSummaries: this.priorSummaries(projectId),
    });
```
改为：
```ts
    const references = this.deps.retriever
      ? await this.deps.retriever.retrieve(projectId, scene)
      : undefined;
    const ctx = assembleSceneContext({
      project,
      scene,
      priorSummaries: this.priorSummaries(projectId),
      references,
    });
```
并把 `recover()` 方法体从裸 SQL 改为委托 core（去掉对 `db` 的裸用）：
```ts
  /** 把上次中断留下的 generating 场景复位为 unwritten */
  recover(projectId: string): void {
    this.deps.outline.recoverGenerating(projectId);
  }
```
（`db` 仍保留在 `EngineDeps` 里，测试与 CLI 已传入；本任务不移除该字段以免扩大改动。）

- [ ] **Step 6: 改 `packages/engine/src/index.ts` 增加端口导出**

在末尾追加：
```ts
export type { SceneRetriever } from './retriever-port.js';
```

- [ ] **Step 7: 运行 engine 全部测试 + tsc**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine && npx tsc --noEmit -p packages/engine/tsconfig.json`
Expected: PASS（context 6 + run-state 3 + engine 15→原 13 + 新 1 = 14... 实际 engine.test 由 13 增至 14；context.test 由 4 增至 6）。合计 engine 包 6+3+14=23 通过；tsc 干净。

- [ ] **Step 8: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add packages/engine/src/retriever-port.ts packages/engine/src/context.ts packages/engine/src/engine.ts packages/engine/src/index.ts packages/engine/test/context.test.ts packages/engine/test/engine.test.ts
git commit -m "feat(engine): SceneRetriever 端口 + references 注入 + recover 委托 core"
```

---

### Task 9: CLI ingest 命令 + 接线检索 + 全量校验

**Files:**
- Modify: `apps/cli/package.json`（加 `@wenmai/rag` 依赖）
- Modify: `apps/cli/src/main.ts`

- [ ] **Step 1: 给 `apps/cli/package.json` 的 dependencies 加一项**

把 dependencies 改为：
```json
  "dependencies": {
    "@wenmai/core": "*",
    "@wenmai/engine": "*",
    "@wenmai/rag": "*"
  }
```

- [ ] **Step 2: 改 `apps/cli/src/main.ts`——加 ingest 命令，并在 write 时接入 RagRetriever（用 LanceDB 落盘 + Ollama 向量化）**

在文件顶部 import 增加：
```ts
import {
  Ingestor, RuleClassifier, OllamaEmbedder, LanceVectorStore, RagRetriever,
} from '@wenmai/rag';
```
在 `main()` 里，`if (cmd === 'import-outline') { ... }` 之后、`if (cmd === 'write')` 之前，插入 ingest 命令：
```ts
  if (cmd === 'ingest') {
    if (!args.file) throw new Error('缺少 --file <素材.txt>');
    const ctx = open(dataDir);
    const row = ctx.db.prepare(`SELECT id FROM projects ORDER BY created_at LIMIT 1`).get() as { id: string } | undefined;
    if (!row) throw new Error('还没有项目，请先 import-outline');
    const store = await LanceVectorStore.open(join(dataDir, 'vectors'));
    const ingestor = new Ingestor({ classifier: new RuleClassifier(), embedder: new OllamaEmbedder(), store });
    const text = readFileSync(args.file, 'utf8');
    const n = await ingestor.ingest(row.id, args.file, text);
    console.log(`已喂养 ${n} 段素材（来源 ${args.file}）。`);
    return;
  }
```
把 `write` 命令块里构造 engine 的那行，从
```ts
    const engine = new WritingEngine({ ...ctx, llm: new AnthropicLlmClient() });
```
改为（接入检索；向量库不存在则不注入 retriever）：
```ts
    let retriever: RagRetriever | undefined;
    try {
      const store = await LanceVectorStore.open(join(dataDir, 'vectors'));
      retriever = new RagRetriever({ embedder: new OllamaEmbedder(), store }, { topKPerType: 3 });
    } catch {
      retriever = undefined; // 没喂养过 / 向量库不可用 → 无参考照常写
    }
    const engine = new WritingEngine({ ...ctx, llm: new AnthropicLlmClient(), retriever });
```
把末尾用法提示行更新为：
```ts
  console.log('用法：wenmai <import-outline|ingest|write|status> --data <dir> [--file <path>] [--max N]');
```

- [ ] **Step 3: 安装 + 类型检查**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npm install && npm run build --workspace @wenmai/rag && npx tsc --noEmit -p apps/cli/tsconfig.json`
Expected: 无类型错误（CLI 消费 rag 的 dist 类型，故先 build rag）。

- [ ] **Step 4: 全量测试 + 三/四包 tsc + 全量 build**

Run:
```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
npm test
npx tsc --noEmit -p packages/core/tsconfig.json && npx tsc --noEmit -p packages/rag/tsconfig.json && npx tsc --noEmit -p packages/engine/tsconfig.json && npx tsc --noEmit -p apps/cli/tsconfig.json
npm run build --workspace @wenmai/core && npm run build --workspace @wenmai/rag && npm run build --workspace @wenmai/engine && npm run build --workspace @wenmai/cli
```
Expected: 测试 = P1 17（含新 recoverGenerating）+ P2 修订后 engine 包（context 6/run-state 3/engine 14=23）+ P3 rag 16 = **56 个**左右全绿；四包 tsc 干净；四包 build 产出 dist。（数字以实际为准；关键是全绿。）

- [ ] **Step 5: 手动冒烟（import + ingest + status 不需 API key；ingest 需本机 Ollama 起 bge-m3）**

Run（仅在本机已 `ollama pull bge-m3` 且 `ollama serve` 时跑 ingest；否则跳过 ingest 步）：
```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
mkdir -p /tmp/wenmai-p3
cat > /tmp/wenmai-p3/outline.json <<'JSON'
{ "project": { "title": "雨季", "tone": "克制" }, "acts": [ { "chapters": [ { "scenes": [ { "title": "码头", "beat": "离别" } ] } ] } ] }
JSON
printf '文风示例：短句。冷峻。留白。\n\n情节：雨夜的离别桥段。' > /tmp/wenmai-p3/material.txt
npx tsx apps/cli/src/main.ts import-outline --data /tmp/wenmai-p3 --file /tmp/wenmai-p3/outline.json
npx tsx apps/cli/src/main.ts ingest --data /tmp/wenmai-p3 --file /tmp/wenmai-p3/material.txt || echo "（ingest 需 Ollama+bge-m3，未起则跳过）"
npx tsx apps/cli/src/main.ts status --data /tmp/wenmai-p3
```
Expected: import 打印项目 ID；ingest（若 Ollama 就绪）打印「已喂养 N 段素材」；status 打印进度。清理：`rm -rf /tmp/wenmai-p3`。

- [ ] **Step 6: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add apps/cli/package.json apps/cli/src/main.ts package-lock.json
git commit -m "feat(cli): ingest 命令 + write 接入 RAG 检索"
```

---

## 验收标准（P3 完成的定义）

- `npm test` 全绿（P1+P2 原有 + P3 新增 rag 16 + core recoverGenerating 1 + engine references/retriever 3 用例）。
- `@wenmai/rag` 四包 tsc 干净；`npm run build` 全部产出 dist。
- 能力（Fake 已验证）：素材切片→分类→向量化→入库；按场景意图分类型检索→拼参考文本；`WritingEngine` 注入 `SceneRetriever` 后把参考带进生成 prompt；无向量库时照常写（优雅降级）。
- 边界干净：`@wenmai/rag` 不依赖 engine；engine 通过 `SceneRetriever` 端口接入，不 import rag；`recover()` 委托 `OutlineRepo.recoverGenerating`。
- CLI：`ingest` 喂养（LanceDB+Ollama bge-m3）；`write` 自动带上参考素材（本机需 Ollama 起 bge-m3 才有真实向量）。

## 与后续计划的衔接

- P4 操舵：directive 可改写检索策略/权重；引擎循环检查点消费指令时可临时切换 retriever 行为。
- 可选增强（非本期）：LLM 分类器替换 RuleClassifier；把手动"钉选"整段原文作为强制 references 注入；scenes 状态拆 `generated`/`summarized` 以支持更细粒度断点。
