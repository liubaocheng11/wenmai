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
