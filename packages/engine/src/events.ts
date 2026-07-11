export type EngineEvent =
  | { type: 'run_started'; projectId: string }
  | { type: 'scene_started'; projectId: string; sceneId: string; title: string }
  | { type: 'scene_done'; projectId: string; sceneId: string; usage: { inputTokens: number; outputTokens: number } }
  | { type: 'directive_applied'; projectId: string; text: string }
  | { type: 'revised'; projectId: string; sceneId: string; revisionId: string }
  | { type: 'paused'; projectId: string }
  | { type: 'run_finished'; projectId: string; scenesWritten: number }
  | { type: 'error'; projectId: string; message: string };

export type EngineEventListener = (e: EngineEvent) => void;

/** 极简同步事件总线：引擎 emit，订阅者(SSE)接收。 */
export class EventBus {
  private subs = new Set<EngineEventListener>();

  /** 作为 EngineDeps.emit 传给引擎（已绑定 this） */
  emit = (e: EngineEvent): void => {
    for (const fn of [...this.subs]) fn(e);
  };

  subscribe(fn: EngineEventListener): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  get size(): number {
    return this.subs.size;
  }
}
