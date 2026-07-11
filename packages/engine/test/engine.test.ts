import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  openDb, ProjectRepo, OutlineRepo, ManuscriptStore, type DB,
} from '@wenmai/core';
import type { LlmClient } from '../src/llm.js';
import { RunStateRepo } from '../src/run-state.js';
import { WritingEngine } from '../src/engine.js';

class FakeLlmClient implements LlmClient {
  public generateCalls: string[] = [];
  async generate(req: { system: string; prompt: string }) {
    this.generateCalls.push(req.prompt);
    return { text: `正文-${this.generateCalls.length}`, usage: { inputTokens: 10, outputTokens: 20 } };
  }
  async summarize(text: string) {
    return `摘要(${text})`;
  }
}

function setup() {
  const db: DB = openDb();
  const projects = new ProjectRepo(db);
  const outline = new OutlineRepo(db);
  const runState = new RunStateRepo(db);
  const root = mkdtempSync(join(tmpdir(), 'wenmai-eng-'));
  const manuscript = new ManuscriptStore(root);
  const llm = new FakeLlmClient();
  const engine = new WritingEngine({ db, projects, outline, manuscript, runState, llm });
  const projectId = projects.create({ title: 'T', genre: '', tone: '', pov: '', targetWords: 0 }).id;
  const act = outline.addAct({ projectId, order: 1, title: '' });
  const chapter = outline.addChapter({ actId: act.id, order: 1, title: '' });
  return { db, projects, outline, runState, manuscript, root, llm, engine, projectId, chapter };
}

let cleanup: string[] = [];
afterEach(() => { cleanup.forEach((r) => rmSync(r, { recursive: true, force: true })); cleanup = []; });

describe('WritingEngine', () => {
  it('writeNextScene 生成正文、写盘、写摘要、标记已写、累计运行态', async () => {
    const t = setup(); cleanup.push(t.root);
    const s = t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: 'b', characterIds: [], location: '', goal: '' });

    const r = await t.engine.writeNextScene(t.projectId);
    expect(r?.sceneId).toBe(s.id);
    expect(t.manuscript.read(t.chapter.id, s.id)).toBe('正文-1');
    const written = t.outline.getScene(s.id)!;
    expect(written.status).toBe('written');
    expect(written.summary).toContain('摘要');
    const rs = t.runState.get(t.projectId);
    expect(rs.scenesWritten).toBe(1);
    expect(rs.outputTokens).toBe(20);
  });

  it('writeNextScene 无未写场景时返回 null', async () => {
    const t = setup(); cleanup.push(t.root);
    expect(await t.engine.writeNextScene(t.projectId)).toBeNull();
  });

  it('run 按序写完所有场景', async () => {
    const t = setup(); cleanup.push(t.root);
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    t.outline.addScene({ chapterId: t.chapter.id, order: 2, title: 's2', beat: '', characterIds: [], location: '', goal: '' });

    const summary = await t.engine.run(t.projectId);
    expect(summary.scenesWritten).toBe(2);
    expect(t.runState.get(t.projectId).status).toBe('idle');
    // 第二次生成的 prompt 应含第一场的摘要（前情滚动）
    expect(t.llm.generateCalls[1]).toContain('摘要');
  });

  it('run 尊重 maxScenes 上限', async () => {
    const t = setup(); cleanup.push(t.root);
    for (let i = 1; i <= 3; i++)
      t.outline.addScene({ chapterId: t.chapter.id, order: i, title: `s${i}`, beat: '', characterIds: [], location: '', goal: '' });
    const summary = await t.engine.run(t.projectId, { maxScenes: 2 });
    expect(summary.scenesWritten).toBe(2);
  });

  it('run 启动时把中断的 generating 场景复位为 unwritten（断点续写）', async () => {
    const t = setup(); cleanup.push(t.root);
    const s = t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    t.outline.setStatus(s.id, 'generating'); // 模拟上次崩在半路
    const summary = await t.engine.run(t.projectId);
    expect(summary.scenesWritten).toBe(1);
    expect(t.outline.getScene(s.id)!.status).toBe('written');
  });

  it('run 中途 generate 抛错时 finally 仍把运行态复位为 idle', async () => {
    const t = setup(); cleanup.push(t.root);
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    // 用一个必抛错的 llm 替换引擎依赖
    const boomEngine = new WritingEngine({
      db: t.db, projects: t.projects, outline: t.outline, manuscript: t.manuscript, runState: t.runState,
      llm: {
        async generate() { throw new Error('boom'); },
        async summarize() { return ''; },
      },
    });
    await expect(boomEngine.run(t.projectId)).rejects.toThrow('boom');
    expect(t.runState.get(t.projectId).status).toBe('idle');
  });

  it('注入 retriever 时把参考文本带进生成 prompt', async () => {
    const t = setup(); cleanup.push(t.root);
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '离别', characterIds: [], location: '', goal: '' });
    const withRetriever = new WritingEngine({
      db: t.db, projects: t.projects, outline: t.outline, manuscript: t.manuscript, runState: t.runState,
      llm: t.llm,
      retriever: { async retrieve() { return '【参考素材】\n短句。冷峻。'; } },
    });
    await withRetriever.writeNextScene(t.projectId);
    expect(t.llm.generateCalls[0]).toContain('【参考素材】');
  });
});
