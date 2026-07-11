import { randomUUID } from 'node:crypto';
import type { DB } from '@wenmai/core';

export type CommandType = 'directive' | 'revise' | 'pause';

export interface CommandPayload {
  /** directive: 导向文本 */
  text?: string;
  /** revise: 目标场景 id + 修改指令 */
  sceneId?: string;
  instruction?: string;
  [k: string]: unknown;
}

export interface Command {
  id: string;
  projectId: string;
  source: string;
  type: CommandType;
  payload: CommandPayload;
  status: 'pending' | 'consumed';
  createdAt: number;
  consumedAt: number | null;
}

export interface NewCommand {
  source: string;
  type: CommandType;
  payload: CommandPayload;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  source TEXT NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_commands_pending ON commands(project_id, status, created_at);
`;

function rowToCommand(r: any): Command {
  return {
    id: r.id,
    projectId: r.project_id,
    source: r.source,
    type: r.type,
    payload: JSON.parse(r.payload ?? '{}'),
    status: r.status,
    createdAt: r.created_at,
    consumedAt: r.consumed_at ?? null,
  };
}

/** 操舵指令队列：本地(cli)与远程(feishu,P6)统一入队，引擎在检查点消费。 */
export class CommandRepo {
  constructor(private db: DB) {
    this.db.exec(SCHEMA);
  }

  enqueue(projectId: string, input: NewCommand): Command {
    const cmd: Command = {
      id: randomUUID(),
      projectId,
      source: input.source,
      type: input.type,
      payload: input.payload,
      status: 'pending',
      createdAt: Date.now(),
      consumedAt: null,
    };
    this.db
      .prepare(
        `INSERT INTO commands (id, project_id, source, type, payload, status, created_at, consumed_at)
         VALUES (@id, @project_id, @source, @type, @payload, @status, @created_at, @consumed_at)`
      )
      .run({
        id: cmd.id, project_id: cmd.projectId, source: cmd.source, type: cmd.type,
        payload: JSON.stringify(cmd.payload), status: cmd.status,
        created_at: cmd.createdAt, consumed_at: cmd.consumedAt,
      });
    return cmd;
  }

  nextPending(projectId: string): Command | undefined {
    const row = this.db
      .prepare(`SELECT * FROM commands WHERE project_id = ? AND status = 'pending' ORDER BY created_at, rowid LIMIT 1`)
      .get(projectId);
    return row ? rowToCommand(row) : undefined;
  }

  listPending(projectId: string): Command[] {
    return this.db
      .prepare(`SELECT * FROM commands WHERE project_id = ? AND status = 'pending' ORDER BY created_at, rowid`)
      .all(projectId)
      .map(rowToCommand);
  }

  markConsumed(id: string): void {
    const r = this.db
      .prepare(`UPDATE commands SET status = 'consumed', consumed_at = ? WHERE id = ?`)
      .run(Date.now(), id);
    if (r.changes === 0) throw new Error(`command not found: ${id}`);
  }
}
