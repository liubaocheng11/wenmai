import { randomUUID } from 'node:crypto';
import type { DB } from '../db.js';
import type {
  Act, Chapter, Scene, SceneStatus, OutlineTree,
  NewAct, NewChapter, NewScene,
} from '../types.js';
import { rowToAct, rowToChapter, rowToScene, sceneToRow } from '../mappers.js';

export class OutlineRepo {
  constructor(private db: DB) {}

  addAct(input: NewAct): Act {
    const act: Act = { id: randomUUID(), ...input };
    this.db
      .prepare(`INSERT INTO acts (id, project_id, ord, title) VALUES (@id, @project_id, @ord, @title)`)
      .run({ id: act.id, project_id: act.projectId, ord: act.order, title: act.title });
    return act;
  }

  addChapter(input: NewChapter): Chapter {
    const ch: Chapter = { id: randomUUID(), ...input };
    this.db
      .prepare(`INSERT INTO chapters (id, act_id, ord, title) VALUES (@id, @act_id, @ord, @title)`)
      .run({ id: ch.id, act_id: ch.actId, ord: ch.order, title: ch.title });
    return ch;
  }

  addScene(input: NewScene): Scene {
    const scene: Scene = {
      id: randomUUID(),
      ...input,
      status: input.status ?? 'unwritten',
      summary: input.summary ?? '',
    };
    this.db
      .prepare(
        `INSERT INTO scenes (id, chapter_id, ord, title, beat, character_ids, location, goal, status, summary)
         VALUES (@id, @chapter_id, @ord, @title, @beat, @character_ids, @location, @goal, @status, @summary)`
      )
      .run(sceneToRow(scene));
    return scene;
  }

  getScene(id: string): Scene | undefined {
    const row = this.db.prepare(`SELECT * FROM scenes WHERE id = ?`).get(id);
    return row ? rowToScene(row) : undefined;
  }

  setStatus(sceneId: string, status: SceneStatus): void {
    const r = this.db.prepare(`UPDATE scenes SET status = ? WHERE id = ?`).run(status, sceneId);
    if (r.changes === 0) throw new Error(`scene not found: ${sceneId}`);
  }

  setSummary(sceneId: string, summary: string): void {
    const r = this.db.prepare(`UPDATE scenes SET summary = ? WHERE id = ?`).run(summary, sceneId);
    if (r.changes === 0) throw new Error(`scene not found: ${sceneId}`);
  }

  /** 把本项目所有 generating 场景复位为 unwritten（用于断点续写恢复） */
  recoverGenerating(projectId: string): void {
    this.db
      .prepare(
        `UPDATE scenes SET status = 'unwritten'
         WHERE status = 'generating' AND chapter_id IN (
           SELECT c.id FROM chapters c JOIN acts a ON a.id = c.act_id WHERE a.project_id = ?
         )`
      )
      .run(projectId);
  }

  /** 把本项目所有 revising 场景复位为 written（修订中断恢复，正本本就完好） */
  recoverRevising(projectId: string): void {
    this.db
      .prepare(
        `UPDATE scenes SET status = 'written'
         WHERE status = 'revising' AND chapter_id IN (
           SELECT c.id FROM chapters c JOIN acts a ON a.id = c.act_id WHERE a.project_id = ?
         )`
      )
      .run(projectId);
  }

  /** 一次性构建大纲树，各级按 ord 升序 */
  getTree(projectId: string): OutlineTree {
    const stmtActs = this.db.prepare(`SELECT * FROM acts WHERE project_id = ? ORDER BY ord`);
    const stmtChapters = this.db.prepare(`SELECT * FROM chapters WHERE act_id = ? ORDER BY ord`);
    const stmtScenes = this.db.prepare(`SELECT * FROM scenes WHERE chapter_id = ? ORDER BY ord`);
    const acts = stmtActs.all(projectId).map(rowToAct);
    return {
      acts: acts.map((act) => {
        const chapters = stmtChapters.all(act.id).map(rowToChapter);
        return {
          ...act,
          chapters: chapters.map((ch) => ({
            ...ch,
            scenes: stmtScenes.all(ch.id).map(rowToScene),
          })),
        };
      }),
    };
  }

  /** 按 幕.ord -> 章.ord -> 场景.ord 全局顺序，返回第一个 unwritten 场景 */
  nextUnwrittenScene(projectId: string): Scene | undefined {
    const row = this.db
      .prepare(
        `SELECT s.* FROM scenes s
         JOIN chapters c ON c.id = s.chapter_id
         JOIN acts a ON a.id = c.act_id
         WHERE a.project_id = ? AND s.status = 'unwritten'
         ORDER BY a.ord, c.ord, s.ord
         LIMIT 1`
      )
      .get(projectId);
    return row ? rowToScene(row) : undefined;
  }
}
