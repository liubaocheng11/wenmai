import { describe, it, expect } from 'vitest';
import { parseIntent } from '../src/intent.js';

describe('parseIntent（混合解析）', () => {
  it('裸文本 → directive', () => {
    expect(parseIntent('整体基调转暗')).toEqual({ kind: 'directive', text: '整体基调转暗' });
  });
  it('首尾空白裸文本仍是 directive（trim）', () => {
    expect(parseIntent('  慢一点  ')).toEqual({ kind: 'directive', text: '慢一点' });
  });
  it('空/纯空白 → unknown', () => {
    expect(parseIntent('   ').kind).toBe('unknown');
  });
  it('/写 3 → start maxScenes 3', () => {
    expect(parseIntent('/写 3')).toEqual({ kind: 'start', maxScenes: 3 });
  });
  it('/写（无数字）→ start 无上限', () => {
    expect(parseIntent('/写')).toEqual({ kind: 'start' });
  });
  it('/暂停 → pause', () => {
    expect(parseIntent('/暂停')).toEqual({ kind: 'pause' });
  });
  it('/状态 → status', () => {
    expect(parseIntent('/状态')).toEqual({ kind: 'status' });
  });
  it('/帮助 → help', () => {
    expect(parseIntent('/帮助').kind).toBe('help');
  });
  it('/改 <场景id> <要求...> → revise', () => {
    expect(parseIntent('/改 sc_123 加一段冲突并收尾')).toEqual({
      kind: 'revise', sceneId: 'sc_123', instruction: '加一段冲突并收尾',
    });
  });
  it('/改 缺要求 → help（提示语法）', () => {
    expect(parseIntent('/改 sc_123').kind).toBe('help');
  });
});
