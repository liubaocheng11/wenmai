export type SceneStatus = 'unwritten' | 'generating' | 'written' | 'revising';

export interface SceneDTO {
  id: string; chapterId: string; order: number; title: string;
  beat: string; characterIds: string[]; location: string; goal: string;
  status: SceneStatus; summary: string;
}
export interface ChapterDTO { id: string; order: number; title: string; scenes: SceneDTO[] }
export interface ActDTO { id: string; order: number; title: string; chapters: ChapterDTO[] }
export interface OutlineTree { acts: ActDTO[] }

export interface StatusDTO {
  running: boolean; status: string; scenesWritten: number;
  inputTokens: number; outputTokens: number; directives: string[];
}

export interface RevisionsDTO {
  canonical: string;
  revisions: Array<{ revId: string; text: string }>;
}

export interface EngineEventDTO {
  type: 'run_started' | 'scene_started' | 'scene_done' | 'directive_applied' | 'revised' | 'paused' | 'run_finished' | 'error';
  projectId?: string; sceneId?: string; title?: string; text?: string;
  revisionId?: string; scenesWritten?: number; message?: string;
}
