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
