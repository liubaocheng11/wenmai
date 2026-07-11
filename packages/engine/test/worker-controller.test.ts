import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, ProjectRepo, OutlineRepo, ManuscriptStore, type DB } from '@wenmai/core';
import type { LlmClient } from '../src/llm.js';
import { RunStateRepo } from '../src/run-state.js';
import { CommandRepo } from '../src/command.js';
import { EventBus } from '../src/events.js';
import { WritingEngine } from '../src/engine.js';
import { WorkerController } from '../src/worker-controller.js';

class SlowLlm implements LlmClient {
  async generate() { await new Promise((r) => setTimeout(r, 20)); return { text: '正文', usage: { inputTokens: 1, outputTokens: 2 } }; }
  async summarize() { return '摘要'; }
}

const dirs: string[] = [];
afterEach(() => { dirs.forEach((d) => rmSync(d, { recursive: true, force: true })); dirs.length = 0; });

function setup() {
  const db: DB = openDb();
  const projects = new ProjectRepo(db);
  const outline = new OutlineRepo(db);
  const runState = new RunStateRepo(db);
  const commands = new CommandRepo(db);
  const root = mkdtempSync(join(tmpdir(), 'wenmai-wc-')); dirs.push(root);
  const manuscript = new ManuscriptStore(root);
  const bus = new EventBus();
  const engine = new WritingEngine({ db, projects, outline, manuscript, runState, commands, llm: new SlowLlm(), emit: bus.emit });
  const controller = new WorkerController(engine, runState);
  const projectId = projects.create({ title: 'T', genre: '', tone: '', pov: '', targetWords: 0 }).id;
  const act = outline.addAct({ projectId, order: 1, title: '' });
  const chapter = outline.addChapter({ actId: act.id, order: 1, title: '' });
  return { db, outline, runState, bus, engine, controller, projectId, chapter };
}

describe('WorkerController', () => {
  it('start 跑完引擎；status 反映 running 与场景数', async () => {
    const t = setup();
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    expect(t.controller.isRunning()).toBe(false);
    const p = t.controller.start(t.projectId);
    expect(t.controller.isRunning()).toBe(true);
    const res = await p;
    expect(res.started).toBe(true);
    expect(t.controller.isRunning()).toBe(false);
    expect(t.controller.status(t.projectId).scenesWritten).toBe(1);
  });

  it('run-lock：正在跑时再次 start 直接返回 started=false（不并发）', async () => {
    const t = setup();
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    t.outline.addScene({ chapterId: t.chapter.id, order: 2, title: 's2', beat: '', characterIds: [], location: '', goal: '' });
    const first = t.controller.start(t.projectId);
    const second = await t.controller.start(t.projectId);
    expect(second.started).toBe(false);
    await first;
  });

  it('引擎事件经 bus 扇出，可被订阅', async () => {
    const t = setup();
    t.outline.addScene({ chapterId: t.chapter.id, order: 1, title: 's1', beat: '', characterIds: [], location: '', goal: '' });
    const got: string[] = [];
    t.bus.subscribe((e) => got.push(e.type));
    await t.controller.start(t.projectId);
    expect(got).toContain('run_started');
    expect(got).toContain('run_finished');
  });
});
