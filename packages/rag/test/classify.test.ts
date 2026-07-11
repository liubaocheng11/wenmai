import { describe, it, expect } from 'vitest';
import { RuleClassifier } from '../src/classify.js';

describe('RuleClassifier', () => {
  const c = new RuleClassifier();

  it('含人物设定关键词 → character', async () => {
    expect(await c.classify('人物：林小满，性格孤僻，二十七岁')).toBe('character');
  });

  it('含世界观关键词 → worldbuilding', async () => {
    expect(await c.classify('这个世界的魔法体系由三条法则支配')).toBe('worldbuilding');
  });

  it('含情节/桥段关键词 → plot', async () => {
    expect(await c.classify('情节：主角在雨夜揭穿了反派的阴谋')).toBe('plot');
  });

  it('含文风标注 → style', async () => {
    expect(await c.classify('文风示例：短句。冷峻。留白。')).toBe('style');
  });

  it('无明显信号 → generic', async () => {
    expect(await c.classify('今天天气不错。')).toBe('generic');
  });
});
