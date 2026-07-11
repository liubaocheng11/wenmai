import { describe, it, expect } from 'vitest';
import { openDb } from '../src/db.js';
import { ProjectRepo } from '../src/repositories/project-repo.js';
import { OutlineRepo } from '../src/repositories/outline-repo.js';

function seed() {
  const db = openDb();
  const projectId = new ProjectRepo(db).create({
    title: 'A', genre: '', tone: '', pov: '', targetWords: 0,
  }).id;
  return { db, outline: new OutlineRepo(db), projectId };
}

describe('OutlineRepo', () => {
  it('按序构建 幕->章->场景 树', () => {
    const { outline, projectId } = seed();
    const act = outline.addAct({ projectId, order: 1, title: '第一幕' });
    const ch = outline.addChapter({ actId: act.id, order: 1, title: '第一章' });
    outline.addScene({ chapterId: ch.id, order: 2, title: '场景二', beat: 'b2', characterIds: [], location: '', goal: '' });
    outline.addScene({ chapterId: ch.id, order: 1, title: '场景一', beat: 'b1', characterIds: ['x'], location: '', goal: '' });

    const tree = outline.getTree(projectId);
    expect(tree.acts).toHaveLength(1);
    expect(tree.acts[0].chapters[0].scenes.map((s) => s.title)).toEqual(['场景一', '场景二']);
    expect(tree.acts[0].chapters[0].scenes[0].characterIds).toEqual(['x']);
  });

  it('新场景默认 status=unwritten', () => {
    const { outline, projectId } = seed();
    const act = outline.addAct({ projectId, order: 1, title: '' });
    const ch = outline.addChapter({ actId: act.id, order: 1, title: '' });
    const s = outline.addScene({ chapterId: ch.id, order: 1, title: 's', beat: '', characterIds: [], location: '', goal: '' });
    expect(s.status).toBe('unwritten');
  });

  it('nextUnwrittenScene 按 幕->章->场景 全局顺序返回第一个未写场景', () => {
    const { outline, projectId } = seed();
    const a1 = outline.addAct({ projectId, order: 1, title: '' });
    const c1 = outline.addChapter({ actId: a1.id, order: 1, title: '' });
    const s1 = outline.addScene({ chapterId: c1.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    const s2 = outline.addScene({ chapterId: c1.id, order: 2, title: 's2', beat: '', characterIds: [], location: '', goal: '' });

    expect(outline.nextUnwrittenScene(projectId)?.id).toBe(s1.id);
    outline.setStatus(s1.id, 'written');
    expect(outline.nextUnwrittenScene(projectId)?.id).toBe(s2.id);
    outline.setStatus(s2.id, 'written');
    expect(outline.nextUnwrittenScene(projectId)).toBeUndefined();
  });

  it('setSummary 写入摘要', () => {
    const { outline, projectId } = seed();
    const a = outline.addAct({ projectId, order: 1, title: '' });
    const c = outline.addChapter({ actId: a.id, order: 1, title: '' });
    const s = outline.addScene({ chapterId: c.id, order: 1, title: 's', beat: '', characterIds: [], location: '', goal: '' });
    outline.setSummary(s.id, '本场景摘要');
    expect(outline.getScene(s.id)?.summary).toBe('本场景摘要');
  });

  it('setStatus 对不存在的场景抛错', () => {
    const { outline } = seed();
    expect(() => outline.setStatus('missing', 'written')).toThrow(/scene not found/);
  });

  it('setSummary 对不存在的场景抛错', () => {
    const { outline } = seed();
    expect(() => outline.setSummary('missing', 'x')).toThrow(/scene not found/);
  });

  it('recoverGenerating 把本项目的 generating 场景复位为 unwritten', () => {
    const { outline, projectId } = seed();
    const a = outline.addAct({ projectId, order: 1, title: '' });
    const c = outline.addChapter({ actId: a.id, order: 1, title: '' });
    const s1 = outline.addScene({ chapterId: c.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    const s2 = outline.addScene({ chapterId: c.id, order: 2, title: 's2', beat: '', characterIds: [], location: '', goal: '' });
    outline.setStatus(s1.id, 'generating');
    outline.setStatus(s2.id, 'written');

    outline.recoverGenerating(projectId);
    expect(outline.getScene(s1.id)!.status).toBe('unwritten');
    expect(outline.getScene(s2.id)!.status).toBe('written'); // 不动已写的
  });

  it('recoverRevising 把 revising 场景复位为 written', () => {
    const { outline, projectId } = seed();
    const a = outline.addAct({ projectId, order: 1, title: '' });
    const c = outline.addChapter({ actId: a.id, order: 1, title: '' });
    const s = outline.addScene({ chapterId: c.id, order: 1, title: 's', beat: '', characterIds: [], location: '', goal: '' });
    outline.setStatus(s.id, 'revising');
    outline.recoverRevising(projectId);
    expect(outline.getScene(s.id)!.status).toBe('written');
  });
});
