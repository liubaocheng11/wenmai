import type { Scene } from '@wenmai/core';

/**
 * 引擎侧检索端口：由 @wenmai/rag 的 RagRetriever 结构化实现。
 * 返回格式化好的参考文本；无可注入时返回空串。
 */
export interface SceneRetriever {
  retrieve(projectId: string, scene: Scene): Promise<string>;
}
