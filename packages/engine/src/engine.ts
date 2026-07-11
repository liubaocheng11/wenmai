import type {
  DB, ProjectRepo, OutlineRepo, ManuscriptStore, Scene,
} from '@wenmai/core';
import type { LlmClient } from './llm.js';
import type { RunStateRepo } from './run-state.js';
import type { SceneRetriever } from './retriever-port.js';
import type { CommandRepo, Command } from './command.js';
import { assembleSceneContext } from './context.js';
import type { EngineEvent } from './events.js';

export interface EngineDeps {
  db: DB;
  projects: ProjectRepo;
  outline: OutlineRepo;
  manuscript: ManuscriptStore;
  runState: RunStateRepo;
  /** 操舵指令队列 */
  commands: CommandRepo;
  llm: LlmClient;
  /** 可选：RAG 检索端口。注入后，每个场景生成前拉取参考素材。 */
  retriever?: SceneRetriever;
  /** 可选：事件汇。设置后引擎在关键点发出 EngineEvent。 */
  emit?: (e: EngineEvent) => void;
}

export interface RunOptions {
  /** 本次最多写多少个场景；缺省写到没有未写场景为止 */
  maxScenes?: number;
}

export interface RunSummary {
  scenesWritten: number;
}

export class WritingEngine {
  constructor(private deps: EngineDeps) {}

  private fire(e: EngineEvent): void {
    this.deps.emit?.(e);
  }

  /** 把上次中断留下的 generating/revising 场景复位 */
  recover(projectId: string): void {
    this.deps.outline.recoverGenerating(projectId);
    this.deps.outline.recoverRevising(projectId);
  }

  /** 收集已写场景的摘要，按全局顺序（作为前情） */
  private priorSummaries(projectId: string): string[] {
    const tree = this.deps.outline.getTree(projectId);
    const out: string[] = [];
    for (const act of tree.acts)
      for (const ch of act.chapters)
        for (const s of ch.scenes)
          if (s.status === 'written' && s.summary) out.push(s.summary);
    return out;
  }

  /** 写下一个未写场景；没有则返回 null */
  async writeNextScene(projectId: string): Promise<{ sceneId: string; text: string } | null> {
    const { outline, projects, manuscript, runState, llm } = this.deps;
    const scene: Scene | undefined = outline.nextUnwrittenScene(projectId);
    if (!scene) return null;

    const project = projects.get(projectId);
    if (!project) throw new Error(`project not found: ${projectId}`);

    outline.setStatus(scene.id, 'generating');
    this.fire({ type: 'scene_started', projectId, sceneId: scene.id, title: scene.title });

    const references = this.deps.retriever
      ? await this.deps.retriever.retrieve(projectId, scene)
      : undefined;
    const ctx = assembleSceneContext({
      project,
      scene,
      priorSummaries: this.priorSummaries(projectId),
      references,
      directives: this.deps.runState.getDirectives(projectId),
    });
    const result = await llm.generate({ system: ctx.system, prompt: ctx.prompt });

    manuscript.write(scene.chapterId, scene.id, result.text);
    const summary = await llm.summarize(result.text);
    outline.setSummary(scene.id, summary);
    outline.setStatus(scene.id, 'written');
    runState.recordScene(projectId, result.usage);
    this.fire({ type: 'scene_done', projectId, sceneId: scene.id, usage: result.usage });

    return { sceneId: scene.id, text: result.text };
  }

  /** 对已写场景做定向修改：生成修订版并"两版并存"（不覆盖正本）。 */
  async reviseScene(
    projectId: string,
    sceneId: string,
    instruction: string
  ): Promise<{ revisionId: string; text: string }> {
    const { outline, projects, manuscript, runState, llm } = this.deps;
    const scene = outline.getScene(sceneId);
    if (!scene) throw new Error(`scene not found: ${sceneId}`);
    const project = projects.get(projectId);
    if (!project) throw new Error(`project not found: ${projectId}`);

    const current = manuscript.read(scene.chapterId, sceneId) ?? '';
    outline.setStatus(sceneId, 'revising');
    const ctx = assembleSceneContext({
      project,
      scene,
      priorSummaries: this.priorSummaries(projectId),
      directives: runState.getDirectives(projectId),
    });
    const prompt =
      `${ctx.prompt}\n\n【已有正文】\n${current}\n\n【修改要求】\n${instruction}\n\n` +
      '请基于修改要求重写这一场景的正文（只输出正文）。';
    const result = await llm.generate({ system: ctx.system, prompt });
    const revisionId = manuscript.writeRevision(scene.chapterId, sceneId, result.text);
    outline.setStatus(sceneId, 'written');
    runState.recordRevision(projectId, result.usage);
    this.fire({ type: 'revised', projectId, sceneId, revisionId });
    return { revisionId, text: result.text };
  }

  /** 消费本项目全部 pending 指令。返回 true 表示应停止循环（遇 pause）。 */
  private async drainCommands(projectId: string): Promise<boolean> {
    const { commands, runState } = this.deps;
    let cmd: Command | undefined;
    while ((cmd = commands.nextPending(projectId))) {
      if (cmd.type === 'directive') {
        if (cmd.payload.text) {
          runState.addDirective(projectId, cmd.payload.text);
          this.fire({ type: 'directive_applied', projectId, text: cmd.payload.text });
        } else console.warn(`[steer] 跳过空 directive 指令 ${cmd.id}`);
        commands.markConsumed(cmd.id);
      } else if (cmd.type === 'revise') {
        if (cmd.payload.sceneId && cmd.payload.instruction) {
          try {
            await this.reviseScene(projectId, cmd.payload.sceneId, cmd.payload.instruction);
          } catch (e) {
            console.error(`[steer] revise 失败（场景 ${cmd.payload.sceneId}）：`, e instanceof Error ? e.message : e);
          }
        } else {
          console.warn(`[steer] 跳过畸形 revise 指令 ${cmd.id}（缺 sceneId 或 instruction）`);
        }
        commands.markConsumed(cmd.id);
      } else if (cmd.type === 'pause') {
        commands.markConsumed(cmd.id);
        runState.setStatus(projectId, 'paused');
        this.fire({ type: 'paused', projectId });
        return true;
      } else {
        // 未知类型：消费掉以避免死循环（P5 常驻时尤其重要）
        console.warn(`[steer] 跳过未知指令类型 ${JSON.stringify(cmd.type)} ${cmd.id}`);
        commands.markConsumed(cmd.id);
      }
    }
    return false;
  }

  /** 循环写场景，直到没有未写场景或达到 maxScenes */
  async run(projectId: string, opts: RunOptions = {}): Promise<RunSummary> {
    const { runState } = this.deps;
    this.recover(projectId);
    runState.setStatus(projectId, 'running');
    this.fire({ type: 'run_started', projectId });
    let scenesWritten = 0;
    try {
      while (opts.maxScenes === undefined || scenesWritten < opts.maxScenes) {
        const stop = await this.drainCommands(projectId);
        if (stop) break;
        const r = await this.writeNextScene(projectId);
        if (!r) break;
        scenesWritten += 1;
      }
    } catch (e) {
      this.fire({ type: 'error', projectId, message: e instanceof Error ? e.message : String(e) });
      throw e;
    } finally {
      if (runState.get(projectId).status !== 'paused') {
        runState.setStatus(projectId, 'idle');
      }
      this.fire({ type: 'run_finished', projectId, scenesWritten });
    }
    return { scenesWritten };
  }
}
