import { describe, it, expect } from 'vitest';
import type { Project, Scene } from '@wenmai/core';
import { assembleSceneContext } from '../src/context.js';

const project: Project = {
  id: 'p1', title: '雨季', genre: '文学', tone: '克制', pov: '第三人称有限',
  targetWords: 80000, createdAt: 1, updatedAt: 1,
};

const scene: Scene = {
  id: 's2', chapterId: 'c1', order: 2, title: '码头', beat: '离别',
  characterIds: ['林', '陈'], location: '港口', goal: '交代两人分离',
  status: 'unwritten', summary: '',
};

describe('assembleSceneContext', () => {
  it('system 含项目圣经与"只输出正文"约束', () => {
    const { system } = assembleSceneContext({ project, scene, priorSummaries: [] });
    expect(system).toContain('雨季');
    expect(system).toContain('克制');
    expect(system).toContain('第三人称有限');
    expect(system).toMatch(/只输出正文|不要.*(前言|解释|meta)/);
  });

  it('prompt 含本场景节拍/目标/地点/人物', () => {
    const { prompt } = assembleSceneContext({ project, scene, priorSummaries: [] });
    expect(prompt).toContain('离别');
    expect(prompt).toContain('交代两人分离');
    expect(prompt).toContain('港口');
    expect(prompt).toContain('林');
    expect(prompt).toContain('陈');
  });

  it('有前情摘要时 prompt 含之，且按序', () => {
    const { prompt } = assembleSceneContext({
      project, scene, priorSummaries: ['第一场：两人相遇', '第二场：起了争执'],
    });
    const iFirst = prompt.indexOf('两人相遇');
    const iSecond = prompt.indexOf('起了争执');
    expect(iFirst).toBeGreaterThan(-1);
    expect(iSecond).toBeGreaterThan(iFirst);
  });

  it('无前情摘要时不崩且不含"前情"段标题', () => {
    const { prompt } = assembleSceneContext({ project, scene, priorSummaries: [] });
    expect(prompt).not.toContain('【前情提要】');
  });

  it('传入 references 时 prompt 追加参考段', () => {
    const { prompt } = assembleSceneContext({
      project, scene, priorSummaries: [], references: '【参考素材】\n【文风参考】\n  1. 短句。冷峻。',
    });
    expect(prompt).toContain('【参考素材】');
    expect(prompt).toContain('冷峻');
  });

  it('references 为空串时不追加参考段', () => {
    const { prompt } = assembleSceneContext({ project, scene, priorSummaries: [], references: '' });
    expect(prompt).not.toContain('【参考素材】');
  });

  it('传入 directives 时 prompt 追加导向段', () => {
    const { prompt } = assembleSceneContext({
      project, scene, priorSummaries: [], directives: ['整体基调转暗', '放慢节奏'],
    });
    expect(prompt).toContain('【全局导向】');
    expect(prompt).toContain('整体基调转暗');
    expect(prompt).toContain('放慢节奏');
  });

  it('directives 为空数组时不追加导向段', () => {
    const { prompt } = assembleSceneContext({ project, scene, priorSummaries: [], directives: [] });
    expect(prompt).not.toContain('【全局导向】');
  });
});
