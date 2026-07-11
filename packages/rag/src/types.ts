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
