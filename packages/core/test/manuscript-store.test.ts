import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ManuscriptStore } from '../src/manuscript-store.js';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'wenmai-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('ManuscriptStore', () => {
  it('写入后能读回同样正文', () => {
    const store = new ManuscriptStore(root);
    store.write('chapter-1', 'scene-1', '雨落在码头。');
    expect(store.read('chapter-1', 'scene-1')).toBe('雨落在码头。');
  });

  it('读不存在的场景返回 undefined', () => {
    const store = new ManuscriptStore(root);
    expect(store.read('c', 's')).toBeUndefined();
  });

  it('overwrite 覆盖旧正文', () => {
    const store = new ManuscriptStore(root);
    store.write('c1', 's1', '旧');
    store.write('c1', 's1', '新');
    expect(store.read('c1', 's1')).toBe('新');
  });

  it('path 返回场景 md 的绝对路径', () => {
    const store = new ManuscriptStore(root);
    expect(store.path('c1', 's1')).toBe(join(root, 'c1', 's1.md'));
  });

  it('writeRevision 写修订版且不动正本，返回递增 revId', () => {
    const store = new ManuscriptStore(root);
    store.write('c1', 's1', '正本');
    const r1 = store.writeRevision('c1', 's1', '修订一');
    const r2 = store.writeRevision('c1', 's1', '修订二');
    expect(r1).toBe('rev-1');
    expect(r2).toBe('rev-2');
    expect(store.read('c1', 's1')).toBe('正本'); // 正本不动
    expect(store.readRevision('c1', 's1', 'rev-1')).toBe('修订一');
    expect(store.readRevision('c1', 's1', 'rev-2')).toBe('修订二');
  });

  it('listRevisions 按序列出全部修订 id', () => {
    const store = new ManuscriptStore(root);
    store.writeRevision('c1', 's1', 'a');
    store.writeRevision('c1', 's1', 'b');
    expect(store.listRevisions('c1', 's1')).toEqual(['rev-1', 'rev-2']);
  });

  it('无修订时 listRevisions 返回空数组', () => {
    const store = new ManuscriptStore(root);
    expect(store.listRevisions('c1', 's1')).toEqual([]);
  });

  it('promoteRevision 把修订内容写成正本', () => {
    const store = new ManuscriptStore(root);
    store.write('c1', 's1', '旧正本');
    store.writeRevision('c1', 's1', '更好的版本');
    store.promoteRevision('c1', 's1', 'rev-1');
    expect(store.read('c1', 's1')).toBe('更好的版本');
  });
});
