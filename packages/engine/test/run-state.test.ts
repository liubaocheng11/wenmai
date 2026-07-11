import { describe, it, expect } from 'vitest';
import { openDb } from '@wenmai/core';
import { RunStateRepo } from '../src/run-state.js';

describe('RunStateRepo', () => {
  it('首次 get 返回 idle 且计数为 0（惰性建默认）', () => {
    const repo = new RunStateRepo(openDb());
    const rs = repo.get('p1');
    expect(rs.status).toBe('idle');
    expect(rs.scenesWritten).toBe(0);
    expect(rs.inputTokens).toBe(0);
    expect(rs.outputTokens).toBe(0);
  });

  it('setStatus 持久化', () => {
    const repo = new RunStateRepo(openDb());
    repo.setStatus('p1', 'running');
    expect(repo.get('p1').status).toBe('running');
  });

  it('recordScene 累加场景数与 token', () => {
    const repo = new RunStateRepo(openDb());
    repo.recordScene('p1', { inputTokens: 100, outputTokens: 200 });
    repo.recordScene('p1', { inputTokens: 50, outputTokens: 80 });
    const rs = repo.get('p1');
    expect(rs.scenesWritten).toBe(2);
    expect(rs.inputTokens).toBe(150);
    expect(rs.outputTokens).toBe(280);
  });

  it('directives 默认空数组', () => {
    const repo = new RunStateRepo(openDb());
    expect(repo.get('p1').directives).toEqual([]);
  });

  it('recordRevision 只加 token 不加场景数', () => {
    const repo = new RunStateRepo(openDb());
    repo.recordScene('p1', { inputTokens: 10, outputTokens: 20 });
    repo.recordRevision('p1', { inputTokens: 5, outputTokens: 7 });
    const rs = repo.get('p1');
    expect(rs.scenesWritten).toBe(1); // 修订不增场景数
    expect(rs.inputTokens).toBe(15);
    expect(rs.outputTokens).toBe(27);
  });

  it('addDirective 追加并持久化，getDirectives 取回', () => {
    const repo = new RunStateRepo(openDb());
    repo.addDirective('p1', '整体基调转暗');
    repo.addDirective('p1', '放慢节奏');
    expect(repo.getDirectives('p1')).toEqual(['整体基调转暗', '放慢节奏']);
    expect(repo.get('p1').directives).toEqual(['整体基调转暗', '放慢节奏']);
  });
});
