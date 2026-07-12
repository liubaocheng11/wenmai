import { describe, it, expect } from 'vitest';
import type { EngineEvent } from '@wenmai/engine';
import { formatEvent } from '../src/format.js';

function fmt(e: EngineEvent): string | null {
  return formatEvent(e);
}

describe('formatEvent', () => {
  it('scene_started 含场景标题', () => {
    expect(fmt({ type: 'scene_started', projectId: 'p', sceneId: 's', title: '码头' })).toContain('码头');
  });
  it('run_finished 含场景数', () => {
    expect(fmt({ type: 'run_finished', projectId: 'p', scenesWritten: 3 })).toContain('3');
  });
  it('directive_applied 含导向文本', () => {
    expect(fmt({ type: 'directive_applied', projectId: 'p', text: '转暗' })).toContain('转暗');
  });
  it('paused/revised/error 都有文案', () => {
    expect(fmt({ type: 'paused', projectId: 'p' })).toBeTruthy();
    expect(fmt({ type: 'revised', projectId: 'p', sceneId: 's', revisionId: 'rev-1' })).toContain('rev-1');
    expect(fmt({ type: 'error', projectId: 'p', message: '炸了' })).toContain('炸了');
  });
  it('scene_done / run_started 返回 null（不推送噪声）', () => {
    expect(fmt({ type: 'scene_done', projectId: 'p', sceneId: 's', usage: { inputTokens: 1, outputTokens: 2 } })).toBeNull();
    expect(fmt({ type: 'run_started', projectId: 'p' })).toBeNull();
  });
});
