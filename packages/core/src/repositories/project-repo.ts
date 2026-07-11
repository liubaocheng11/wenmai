import { randomUUID } from 'node:crypto';
import type { DB } from '../db.js';
import type { Project, NewProject } from '../types.js';
import { rowToProject } from '../mappers.js';

export class ProjectRepo {
  constructor(private db: DB) {}

  create(input: NewProject): Project {
    const now = Date.now();
    const project: Project = { id: randomUUID(), createdAt: now, updatedAt: now, ...input };
    this.db
      .prepare(
        `INSERT INTO projects (id, title, genre, tone, pov, target_words, created_at, updated_at)
         VALUES (@id, @title, @genre, @tone, @pov, @target_words, @created_at, @updated_at)`
      )
      .run({
        id: project.id, title: project.title, genre: project.genre, tone: project.tone,
        pov: project.pov, target_words: project.targetWords,
        created_at: project.createdAt, updated_at: project.updatedAt,
      });
    return project;
  }

  get(id: string): Project | undefined {
    const row = this.db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id);
    return row ? rowToProject(row) : undefined;
  }

  update(id: string, patch: Partial<NewProject>): Project {
    const current = this.get(id);
    if (!current) throw new Error(`project not found: ${id}`);
    const next: Project = { ...current, ...patch, updatedAt: Date.now() };
    this.db
      .prepare(
        `UPDATE projects SET title=@title, genre=@genre, tone=@tone, pov=@pov,
         target_words=@target_words, updated_at=@updated_at WHERE id=@id`
      )
      .run({
        id: next.id, title: next.title, genre: next.genre, tone: next.tone, pov: next.pov,
        target_words: next.targetWords, updated_at: next.updatedAt,
      });
    return next;
  }
}
