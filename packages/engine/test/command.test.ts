import { describe, it, expect } from 'vitest';
import { openDb } from '@wenmai/core';
import { CommandRepo } from '../src/command.js';

describe('CommandRepo', () => {
  it('enqueue 返回 pending 指令带 id/时间戳', () => {
    const repo = new CommandRepo(openDb());
    const c = repo.enqueue('p1', { source: 'cli', type: 'directive', payload: { text: '转暗' } });
    expect(c.id).toMatch(/[0-9a-f-]{36}/);
    expect(c.status).toBe('pending');
    expect(c.type).toBe('directive');
    expect(c.payload.text).toBe('转暗');
    expect(c.createdAt).toBeGreaterThan(0);
  });

  it('nextPending 取最早的未消费指令；markConsumed 后不再取到', () => {
    const repo = new CommandRepo(openDb());
    const a = repo.enqueue('p1', { source: 'cli', type: 'directive', payload: { text: 'A' } });
    repo.enqueue('p1', { source: 'cli', type: 'pause', payload: {} });
    expect(repo.nextPending('p1')?.id).toBe(a.id);
    repo.markConsumed(a.id);
    expect(repo.nextPending('p1')?.type).toBe('pause');
  });

  it('listPending 只列本项目未消费指令，按序', () => {
    const repo = new CommandRepo(openDb());
    repo.enqueue('p1', { source: 'cli', type: 'directive', payload: { text: '1' } });
    repo.enqueue('p2', { source: 'cli', type: 'directive', payload: { text: 'x' } });
    repo.enqueue('p1', { source: 'cli', type: 'directive', payload: { text: '2' } });
    expect(repo.listPending('p1').map((c) => c.payload.text)).toEqual(['1', '2']);
  });

  it('nextPending 空队列返回 undefined', () => {
    const repo = new CommandRepo(openDb());
    expect(repo.nextPending('p1')).toBeUndefined();
  });
});
