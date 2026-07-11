import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  openDb, ProjectRepo, OutlineRepo, ManuscriptStore, type DB,
} from '@wenmai/core';
import type { LlmClient } from '../src/llm.js';
import { RunStateRepo } from '../src/run-state.js';
import { CommandRepo } from '../src/command.js';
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
  const commands = new CommandRepo(db);
  const root = mkdtempSync(join(tmpdir(), 'wenmai-eng-'));
  const manuscript = new ManuscriptStore(root);
  const llm = new FakeLlmClient();
  const engine = new WritingEngine({ db, projects, outline, manuscript, runState, commands, llm });
  const projectId = projects.create({ title: 'T', genre: '', tone: '', pov: '', targetWords: 0 }).id;
  const act = outline.addAct({ projectId, order: 1, title: '' });
  const chapter = outline.addChapter({ actId: act.id, order: 1, title: '' });
  return { db, projects, outline, runState, commands, manuscript, root, llm, engine, projectId, chapter };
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
      commands: t.commands,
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
      commands: t.commands,
      llm: t.llm,
      retriever: { async retrieve() { return '【参考素材】\n短句。冷峻。'; } },
    });
    await withRetriever.writeNextScene(t.projectId);
    expect(t.llm.generateCalls[0]).toContain('【参考素材】');
  });

  it('run 前排空 directive 指令，后续场景带上导向', async () => {
    const t = setup(); cleanup.push(t.root);
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    t.commands.enqueue(t.projectId, { source: 'cli', type: 'directive', payload: { text: '整体基调转暗' } });

    await t.engine.run(t.projectId);
    expect(t.llm.generateCalls[0]).toContain('整体基调转暗');
    expect(t.runState.getDirectives(t.projectId)).toEqual(['整体基调转暗']);
    expect(t.commands.listPending(t.projectId)).toHaveLength(0);
  });

  it('run 遇 pause 指令置 paused 并停循环（不写场景）', async () => {
    const t = setup(); cleanup.push(t.root);
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    t.commands.enqueue(t.projectId, { source: 'cli', type: 'pause', payload: {} });

    const summary = await t.engine.run(t.projectId);
    expect(summary.scenesWritten).toBe(0);
    expect(t.runState.get(t.projectId).status).toBe('paused');
    expect(t.outline.nextUnwrittenScene(t.projectId)?.title).toBe('s1');
  });

  it('reviseScene 生成修订版且不覆盖正本，两版并存', async () => {
    const t = setup(); cleanup.push(t.root);
    const s = t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    await t.engine.writeNextScene(t.projectId);
    const before = t.manuscript.read(t.chapter.id, s.id);

    const rev = await t.engine.reviseScene(t.projectId, s.id, '加一段冲突');
    expect(rev.revisionId).toBe('rev-1');
    expect(t.manuscript.read(t.chapter.id, s.id)).toBe(before);
    expect(t.manuscript.readRevision(t.chapter.id, s.id, 'rev-1')).toBe(rev.text);
    expect(t.llm.generateCalls[1]).toContain('加一段冲突');
  });

  it('run 排空 revise 指令→产出修订版', async () => {
    const t = setup(); cleanup.push(t.root);
    const s = t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    await t.engine.run(t.projectId);
    t.commands.enqueue(t.projectId, { source: 'cli', type: 'revise', payload: { sceneId: s.id, instruction: '改结尾' } });
    await t.engine.run(t.projectId);
    expect(t.manuscript.listRevisions(t.chapter.id, s.id)).toEqual(['rev-1']);
    expect(t.commands.listPending(t.projectId)).toHaveLength(0);
  });

  it('run 遇未知类型指令不死循环（消费掉继续）', async () => {
    const t = setup(); cleanup.push(t.root);
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    // 直接塞一条未知类型的指令（绕过 CommandRepo 的类型约束）
    t.commands.enqueue(t.projectId, { source: 'cli', type: 'resume' as unknown as 'pause', payload: {} });

    const summary = await t.engine.run(t.projectId); // 不应挂起
    expect(summary.scenesWritten).toBe(1); // 未知指令被消费后照常写场景
    expect(t.commands.listPending(t.projectId)).toHaveLength(0);
  });

  it('reviseScene 期间置 revising，完成后回到 written', async () => {
    const t = setup(); cleanup.push(t.root);
    const s = t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    await t.engine.writeNextScene(t.projectId); // 正本 written
    await t.engine.reviseScene(t.projectId, s.id, '改改');
    expect(t.outline.getScene(s.id)!.status).toBe('written'); // 完成后回到 written
  });

  it('recover 复位中断的 revising 场景', async () => {
    const t = setup(); cleanup.push(t.root);
    const s = t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    await t.engine.writeNextScene(t.projectId);
    t.outline.setStatus(s.id, 'revising'); // 模拟修订中途崩溃
    t.engine.recover(t.projectId);
    expect(t.outline.getScene(s.id)!.status).toBe('written');
  });

  it('run 中 llm 抛错时发 error 与 run_finished 事件并抛出', async () => {
    const t = setup(); cleanup.push(t.root);
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    const events: any[] = [];
    const engine = new WritingEngine({
      db: t.db, projects: t.projects, outline: t.outline, manuscript: t.manuscript,
      runState: t.runState, commands: t.commands,
      llm: { async generate() { throw new Error('boom'); }, async summarize() { return ''; } },
      emit: (e: any) => events.push(e),
    });
    await expect(engine.run(t.projectId)).rejects.toThrow('boom');
    const types = events.map((e) => e.type);
    expect(types).toContain('error');
    expect(types).toContain('run_finished');
  });

  it('run 消费掉 sceneId 无效的 revise 指令（不死循环/不残留）', async () => {
    const t = setup(); cleanup.push(t.root);
    t.commands.enqueue(t.projectId, { source: 'cli', type: 'revise', payload: { sceneId: 'nope', instruction: 'x' } });
    const summary = await t.engine.run(t.projectId);
    expect(summary.scenesWritten).toBe(0);
    expect(t.commands.listPending(t.projectId)).toHaveLength(0);
  });

  it('run 发出 run_started/scene_started/scene_done/run_finished 事件', async () => {
    const t = setup(); cleanup.push(t.root);
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    const events: any[] = [];
    const engine = new WritingEngine({
      db: t.db, projects: t.projects, outline: t.outline, manuscript: t.manuscript,
      runState: t.runState, commands: t.commands, llm: t.llm,
      emit: (e: any) => events.push(e),
    });
    await engine.run(t.projectId);
    const types = events.map((e) => e.type);
    expect(types).toContain('run_started');
    expect(types).toContain('scene_started');
    expect(types).toContain('scene_done');
    expect(types).toContain('run_finished');
    expect(events.find((e) => e.type === 'run_finished').scenesWritten).toBe(1);
  });
});
