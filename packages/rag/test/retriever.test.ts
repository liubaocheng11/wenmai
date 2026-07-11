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
    expect(text).toMatch(/文风|情节|人物/);
    expect(text).toContain('冷峻');
  });

  it('空库返回空串（不注入噪声）', async () => {
    const store = new MemoryVectorStore();
    const retriever = new RagRetriever({ embedder: new FakeEmbedder(), store }, { topKPerType: 2 });
    expect(await retriever.retrieve('p1', scene)).toBe('');
  });
});
