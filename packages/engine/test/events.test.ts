import { describe, it, expect } from 'vitest';
import { EventBus, type EngineEvent } from '../src/events.js';

describe('EventBus', () => {
  it('emit 扇出给所有订阅者', () => {
    const bus = new EventBus();
    const a: EngineEvent[] = [];
    const b: EngineEvent[] = [];
    bus.subscribe((e) => a.push(e));
    bus.subscribe((e) => b.push(e));
    bus.emit({ type: 'run_started', projectId: 'p1' });
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0].type).toBe('run_started');
  });

  it('取消订阅后不再收到', () => {
    const bus = new EventBus();
    const got: EngineEvent[] = [];
    const off = bus.subscribe((e) => got.push(e));
    off();
    bus.emit({ type: 'paused', projectId: 'p1' });
    expect(got).toHaveLength(0);
    expect(bus.size).toBe(0);
  });
});
