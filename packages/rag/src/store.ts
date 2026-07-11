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
