import { describe, it, expect } from 'vitest';
import { chunkText } from '../src/chunk.js';

describe('chunkText', () => {
  it('按空行分段', () => {
    const chunks = chunkText('第一段。\n\n第二段。\n\n第三段。', { maxChars: 100 });
    expect(chunks).toEqual(['第一段。', '第二段。', '第三段。']);
  });

  it('把过短的相邻段合并到不超过 maxChars', () => {
    const chunks = chunkText('aaa\n\nbbb\n\ncccccccc', { maxChars: 8 });
    expect(chunks[0]).toContain('aaa');
    expect(chunks[0]).toContain('bbb');
    expect(chunks[chunks.length - 1]).toContain('cccccccc');
  });

  it('去除空白段并 trim', () => {
    const chunks = chunkText('  甲  \n\n\n\n   \n\n乙', { maxChars: 100 });
    expect(chunks).toEqual(['甲', '乙']);
  });

  it('空输入返回空数组', () => {
    expect(chunkText('   ', { maxChars: 100 })).toEqual([]);
  });
});
