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
});
