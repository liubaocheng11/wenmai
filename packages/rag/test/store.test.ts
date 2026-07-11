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
