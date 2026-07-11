import { describe, it, expect } from 'vitest';
import type { Embedder } from '../src/embed.js';
import { MemoryVectorStore } from '../src/store.js';
import { RuleClassifier } from '../src/classify.js';
import { Ingestor } from '../src/ingest.js';

class FakeEmbedder implements Embedder {
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => [t.length, t.charCodeAt(0) || 0]);
  }
}

describe('Ingestor', () => {
  it('切片→分类→向量化→入库，返回入库数', async () => {
    const store = new MemoryVectorStore();
    const ingestor = new Ingestor({ classifier: new RuleClassifier(), embedder: new FakeEmbedder(), store });

    const n = await ingestor.ingest('p1', 'file.txt', '人物：林小满，孤僻。\n\n情节：他揭穿了阴谋。');
    expect(n).toBe(2);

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
