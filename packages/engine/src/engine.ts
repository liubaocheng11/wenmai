import type {
  DB, ProjectRepo, OutlineRepo, ManuscriptStore, Scene,
} from '@wenmai/core';
import type { LlmClient } from './llm.js';
import type { RunStateRepo } from './run-state.js';
import type { SceneRetriever } from './retriever-port.js';
import { assembleSceneContext } from './context.js';

export interface EngineDeps {
  db: DB;
  projects: ProjectRepo;
  outline: OutlineRepo;
  manuscript: ManuscriptStore;
  runState: RunStateRepo;
  llm: LlmClient;
  /** 可选：RAG 检索端口。注入后，每个场景生成前拉取参考素材。 */
  retriever?: SceneRetriever;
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

  /** 把上次中断留下的 generating 场景复位为 unwritten */
  recover(projectId: string): void {
    this.deps.outline.recoverGenerating(projectId);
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

    const references = this.deps.retriever
      ? await this.deps.retriever.retrieve(projectId, scene)
      : undefined;
    const ctx = assembleSceneContext({
      project,
      scene,
      priorSummaries: this.priorSummaries(projectId),
      references,
    });
    const result = await llm.generate({ system: ctx.system, prompt: ctx.prompt });

    manuscript.write(scene.chapterId, scene.id, result.text);
    const summary = await llm.summarize(result.text);
    outline.setSummary(scene.id, summary);
    outline.setStatus(scene.id, 'written');
    runState.recordScene(projectId, result.usage);

    return { sceneId: scene.id, text: result.text };
  }

  /** 循环写场景，直到没有未写场景或达到 maxScenes */
  async run(projectId: string, opts: RunOptions = {}): Promise<RunSummary> {
    const { runState } = this.deps;
    this.recover(projectId);
    runState.setStatus(projectId, 'running');
    let scenesWritten = 0;
    try {
      while (opts.maxScenes === undefined || scenesWritten < opts.maxScenes) {
        const r = await this.writeNextScene(projectId);
        if (!r) break;
        scenesWritten += 1;
      }
    } finally {
      runState.setStatus(projectId, 'idle');
    }
    return { scenesWritten };
  }
}
