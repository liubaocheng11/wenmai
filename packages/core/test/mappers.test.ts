import { describe, it, expect } from 'vitest';
import { rowToScene, sceneToRow } from '../src/mappers.js';

describe('scene mappers', () => {
  it('row(snake) -> Scene(camel)，characterIds 从 JSON 解析', () => {
    const row = {
      id: 's1', chapter_id: 'c1', ord: 2, title: '雨夜', beat: '离别',
      character_ids: '["a","b"]', location: '码头', goal: '交代分手',
      status: 'written', summary: '两人在雨中告别',
    };
    const scene = rowToScene(row);
    expect(scene).toEqual({
      id: 's1', chapterId: 'c1', order: 2, title: '雨夜', beat: '离别',
      characterIds: ['a', 'b'], location: '码头', goal: '交代分手',
      status: 'written', summary: '两人在雨中告别',
    });
  });

  it('Scene(camel) -> row(snake)，characterIds 序列化为 JSON', () => {
    const row = sceneToRow({
      id: 's1', chapterId: 'c1', order: 2, title: '雨夜', beat: '离别',
      characterIds: ['a', 'b'], location: '码头', goal: '交代分手',
      status: 'written', summary: '两人在雨中告别',
    });
    expect(row.chapter_id).toBe('c1');
    expect(row.ord).toBe(2);
    expect(row.character_ids).toBe('["a","b"]');
  });
});
