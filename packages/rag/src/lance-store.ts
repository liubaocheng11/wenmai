import * as lancedb from '@lancedb/lancedb';
import type { RetrievedChunk, VectorRecord } from './types.js';
import type { SearchOptions, VectorStore } from './store.js';

/**
 * LanceDB 落盘向量库（生产用；不在单测中实例化，仅 tsc 校验）。
 * 表结构：id/project_id/source/type/text/vector。
 */
export class LanceVectorStore implements VectorStore {
  private constructor(private table: lancedb.Table) {}

  /** 打开/创建落盘于 dir 的向量库表。vectorDim 必须与 embedder 输出维度一致（bge-m3=1024）。 */
  static async open(
    dir: string,
    opts: { tableName?: string; vectorDim?: number } = {}
  ): Promise<LanceVectorStore> {
    const tableName = opts.tableName ?? 'chunks';
    const vectorDim = opts.vectorDim ?? 1024; // bge-m3 输出 1024 维
    const db = await lancedb.connect(dir);
    const names = await db.tableNames();
    let table: lancedb.Table;
    if (names.includes(tableName)) {
      table = await db.openTable(tableName);
    } else {
      // 用一条占位行确定 schema（向量维度由 vectorDim 决定），然后删掉
      table = await db.createTable(tableName, [
        {
          id: '__seed__', project_id: '', source: '', type: 'generic', text: '',
          vector: Array.from({ length: vectorDim }, () => 0),
        },
      ]);
      await table.delete("id = '__seed__'");
    }
    return new LanceVectorStore(table);
  }

  async add(records: VectorRecord[]): Promise<void> {
    if (records.length === 0) return;
    await this.table.add(
      records.map((r) => ({
        id: r.id, project_id: r.projectId, source: r.source, type: r.type, text: r.text, vector: r.vector,
      }))
    );
  }

  async search(vector: number[], opts: SearchOptions): Promise<RetrievedChunk[]> {
    let q = this.table.vectorSearch(vector).limit(opts.topK);
    if (opts.type) q = q.where(`type = '${opts.type}'`);
    const rows = (await q.toArray()) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      source: String(row.source),
      type: row.type as RetrievedChunk['type'],
      text: String(row.text),
      score: typeof row._distance === 'number' ? -row._distance : 0,
    }));
  }
}
