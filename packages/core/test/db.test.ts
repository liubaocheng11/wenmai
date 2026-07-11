import { describe, it, expect } from 'vitest';
import { openDb } from '../src/db.js';

describe('openDb', () => {
  it('创建全部表并开启外键', () => {
    const db = openDb();
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`)
      .all()
      .map((r: any) => r.name);
    expect(tables).toEqual(expect.arrayContaining(['acts', 'chapters', 'projects', 'scenes']));
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });
});
