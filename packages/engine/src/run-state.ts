import type { DB } from '@wenmai/core';

// 'paused' 预留给 P4 操舵（暂停/恢复指令），P2 引擎循环尚未设置它
export type RunStatus = 'idle' | 'running' | 'paused';

export interface RunState {
  projectId: string;
  status: RunStatus;
  scenesWritten: number;
  inputTokens: number;
  outputTokens: number;
  directives: string[];
  updatedAt: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS run_state (
  project_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'idle',
  scenes_written INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  directives TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL DEFAULT 0
);
`;

function rowToRunState(r: any): RunState {
  return {
    projectId: r.project_id,
    status: r.status,
    scenesWritten: r.scenes_written,
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
    directives: JSON.parse(r.directives ?? '[]'),
    updatedAt: r.updated_at,
  };
}

export class RunStateRepo {
  constructor(private db: DB) {
    this.db.exec(SCHEMA);
    // 兼容 P2/P3 已建的旧 run_state 表：补列（重复添加会抛错，吞掉）
    try {
      this.db.exec(`ALTER TABLE run_state ADD COLUMN directives TEXT NOT NULL DEFAULT '[]'`);
    } catch (e: unknown) {
      // 仅吞"列已存在"，其它错误(锁库/磁盘满/语法)应暴露
      if (!(e instanceof Error) || !e.message.includes('duplicate column name')) throw e;
    }
  }

  /** 取运行态；不存在则惰性建默认行并返回 */
  get(projectId: string): RunState {
    const row = this.db.prepare(`SELECT * FROM run_state WHERE project_id = ?`).get(projectId);
    if (row) return rowToRunState(row);
    this.db
      .prepare(`INSERT INTO run_state (project_id, updated_at) VALUES (?, ?)`)
      .run(projectId, Date.now());
    return rowToRunState(
      this.db.prepare(`SELECT * FROM run_state WHERE project_id = ?`).get(projectId)
    );
  }

  setStatus(projectId: string, status: RunStatus): void {
    this.get(projectId); // 确保行存在
    this.db
      .prepare(`UPDATE run_state SET status = ?, updated_at = ? WHERE project_id = ?`)
      .run(status, Date.now(), projectId);
  }

  /** 记一个已写场景：场景数 +1，累加 token */
  recordScene(projectId: string, usage: { inputTokens: number; outputTokens: number }): void {
    this.get(projectId);
    this.db
      .prepare(
        `UPDATE run_state
         SET scenes_written = scenes_written + 1,
             input_tokens = input_tokens + ?,
             output_tokens = output_tokens + ?,
             updated_at = ?
         WHERE project_id = ?`
      )
      .run(usage.inputTokens, usage.outputTokens, Date.now(), projectId);
  }

  /** 记一次修订：只累加 token，不增加 scenes_written */
  recordRevision(projectId: string, usage: { inputTokens: number; outputTokens: number }): void {
    this.get(projectId);
    this.db
      .prepare(
        `UPDATE run_state
         SET input_tokens = input_tokens + ?,
             output_tokens = output_tokens + ?,
             updated_at = ?
         WHERE project_id = ?`
      )
      .run(usage.inputTokens, usage.outputTokens, Date.now(), projectId);
  }

  addDirective(projectId: string, text: string): void {
    const cur = this.getDirectives(projectId);
    cur.push(text);
    this.db
      .prepare(`UPDATE run_state SET directives = ?, updated_at = ? WHERE project_id = ?`)
      .run(JSON.stringify(cur), Date.now(), projectId);
  }

  getDirectives(projectId: string): string[] {
    return this.get(projectId).directives;
  }
}
