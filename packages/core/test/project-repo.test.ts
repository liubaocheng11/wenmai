import { describe, it, expect } from 'vitest';
import { openDb } from '../src/db.js';
import { ProjectRepo } from '../src/repositories/project-repo.js';

describe('ProjectRepo', () => {
  it('create 返回带 id/时间戳的项目并可 get 回来', () => {
    const repo = new ProjectRepo(openDb());
    const p = repo.create({ title: '测试书', genre: '奇幻', tone: '暗黑', pov: '第三人称有限', targetWords: 120000 });
    expect(p.id).toMatch(/[0-9a-f-]{36}/);
    expect(p.createdAt).toBeGreaterThan(0);
    const got = repo.get(p.id);
    expect(got?.title).toBe('测试书');
    expect(got?.targetWords).toBe(120000);
  });

  it('get 不存在返回 undefined', () => {
    const repo = new ProjectRepo(openDb());
    expect(repo.get('nope')).toBeUndefined();
  });

  it('update 修改字段并推进 updatedAt', () => {
    const repo = new ProjectRepo(openDb());
    const p = repo.create({ title: 'A', genre: '', tone: '', pov: '', targetWords: 0 });
    const updated = repo.update(p.id, { tone: '轻快' });
    expect(updated.tone).toBe('轻快');
    expect(updated.updatedAt).toBeGreaterThanOrEqual(p.updatedAt);
  });
});
