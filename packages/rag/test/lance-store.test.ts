import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LanceVectorStore } from '../src/lance-store.js';
import type { VectorRecord } from '../src/types.js';

const dirs: string[] = [];
afterEach(() => { dirs.forEach((d) => rmSync(d, { recursive: true, force: true })); dirs.length = 0; });

function tmp(): string { const d = mkdtempSync(join(tmpdir(), 'wenmai-lance-')); dirs.push(d); return d; }

function rec(id: string, type: VectorRecord['type'], vector: number[]): VectorRecord {
  return { id, projectId: 'p1', source: 's', type, text: `t-${id}`, vector };
}

describe('LanceVectorStore (real LanceDB round-trip)', () => {
  it('add 后能按向量检索回来（维度一致）', async () => {
    const store = await LanceVectorStore.open(tmp(), { vectorDim: 3 });
    await store.add([
      rec('a', 'style', [1, 0, 0]),
      rec('b', 'plot', [0, 1, 0]),
    ]);
    const hits = await store.search([1, 0, 0], { topK: 2 });
    expect(hits.length).toBe(2);
    expect(hits[0].id).toBe('a'); // 最近的排第一
    expect(hits[0].text).toBe('t-a');
  });

  it('type 过滤只返回该类型', async () => {
    const store = await LanceVectorStore.open(tmp(), { vectorDim: 3 });
    await store.add([
      rec('a', 'style', [1, 0, 0]),
      rec('b', 'plot', [1, 0, 0]),
    ]);
    const hits = await store.search([1, 0, 0], { type: 'plot', topK: 5 });
    expect(hits.map((h) => h.id)).toEqual(['b']);
  });

  it('空表检索返回空数组', async () => {
    const store = await LanceVectorStore.open(tmp(), { vectorDim: 3 });
    expect(await store.search([1, 0, 0], { topK: 3 })).toEqual([]);
  });
});
