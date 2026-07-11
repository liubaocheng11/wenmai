import type { RunStateRepo, RunState } from './run-state.js';
import type { WritingEngine, RunOptions } from './engine.js';

export interface ControllerStatus extends RunState {
  running: boolean;
}

/**
 * 常驻进程的引擎控制器：run-lock 保证同一时刻只有一个 run 在跑。
 * 事件扇出由传给引擎的 EventBus 负责，本控制器只管运行生命周期。
 */
export class WorkerController {
  private running = false;

  constructor(private engine: WritingEngine, private runState: RunStateRepo) {}

  isRunning(): boolean {
    return this.running;
  }

  /** 启动一次写作；若已在跑，直接返回 started=false（不并发）。 */
  async start(projectId: string, opts?: RunOptions): Promise<{ started: boolean; scenesWritten?: number }> {
    if (this.running) return { started: false };
    this.running = true;
    try {
      const summary = await this.engine.run(projectId, opts ?? {});
      return { started: true, scenesWritten: summary.scenesWritten };
    } finally {
      this.running = false;
    }
  }

  status(projectId: string): ControllerStatus {
    return { running: this.running, ...this.runState.get(projectId) };
  }
}
