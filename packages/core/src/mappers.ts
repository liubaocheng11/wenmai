import type { Project, Act, Chapter, Scene } from './types.js';

export function rowToProject(r: any): Project {
  return {
    id: r.id, title: r.title, genre: r.genre, tone: r.tone, pov: r.pov,
    targetWords: r.target_words, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

export function rowToAct(r: any): Act {
  return { id: r.id, projectId: r.project_id, order: r.ord, title: r.title };
}

export function rowToChapter(r: any): Chapter {
  return { id: r.id, actId: r.act_id, order: r.ord, title: r.title };
}

export function rowToScene(r: any): Scene {
  return {
    id: r.id, chapterId: r.chapter_id, order: r.ord, title: r.title, beat: r.beat,
    characterIds: JSON.parse(r.character_ids || '[]'),
    location: r.location, goal: r.goal,
    status: r.status, summary: r.summary,
  };
}

export function sceneToRow(s: Scene) {
  return {
    id: s.id, chapter_id: s.chapterId, ord: s.order, title: s.title, beat: s.beat,
    character_ids: JSON.stringify(s.characterIds),
    location: s.location, goal: s.goal, status: s.status, summary: s.summary,
  };
}
