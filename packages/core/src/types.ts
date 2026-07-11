export type SceneStatus = 'unwritten' | 'generating' | 'written' | 'revising';

export interface Project {
  id: string;
  title: string;
  genre: string;      // 题材
  tone: string;       // 总基调
  pov: string;        // 默认视角
  targetWords: number;
  createdAt: number;
  updatedAt: number;
}

export interface Act {
  id: string;
  projectId: string;
  order: number;      // 幕序
  title: string;
}

export interface Chapter {
  id: string;
  actId: string;
  order: number;
  title: string;
}

export interface Scene {
  id: string;
  chapterId: string;
  order: number;
  title: string;
  beat: string;            // 节拍描述
  characterIds: string[];  // 涉及人物 id（P1 仅存储，不建 Character 表）
  location: string;
  goal: string;
  status: SceneStatus;
  summary: string;         // 滚动前情摘要
}

/** 大纲树：一次性取出的只读视图 */
export interface OutlineTree {
  acts: Array<Act & { chapters: Array<Chapter & { scenes: Scene[] }> }>;
}

export type NewProject = Omit<Project, 'id' | 'createdAt' | 'updatedAt'>;
export type NewAct = Omit<Act, 'id'>;
export type NewChapter = Omit<Chapter, 'id'>;
export type NewScene = Omit<Scene, 'id' | 'status' | 'summary'> &
  Partial<Pick<Scene, 'status' | 'summary'>>;
