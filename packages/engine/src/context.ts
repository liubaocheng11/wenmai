import type { Project, Scene } from '@wenmai/core';

export interface SceneContextInput {
  project: Project;
  scene: Scene;
  /** 已写场景的摘要，按全局顺序 */
  priorSummaries: string[];
  /** RAG 检索到的参考文本（可选） */
  references?: string;
  /** 活跃的全局导向指令（可选） */
  directives?: string[];
}

export interface SceneContext {
  system: string;
  prompt: string;
}

export function assembleSceneContext(input: SceneContextInput): SceneContext {
  const { project, scene, priorSummaries } = input;

  const system = [
    `你是一位小说家，正在创作长篇小说《${project.title}》。`,
    `题材：${project.genre || '未指定'}。`,
    `总基调：${project.tone || '未指定'}。`,
    `叙事视角：${project.pov || '未指定'}。`,
    '要求：只输出这一场景的正文，不要前言、解释、标题或任何 meta 说明。保持风格与基调一致。',
  ].join('\n');

  const parts: string[] = [];
  if (priorSummaries.length > 0) {
    parts.push('【前情提要】');
    priorSummaries.forEach((s, i) => parts.push(`${i + 1}. ${s}`));
    parts.push('');
  }
  if (input.directives && input.directives.length > 0) {
    parts.push('【全局导向】（贯穿全篇，务必遵守）');
    input.directives.forEach((d, i) => parts.push(`${i + 1}. ${d}`));
    parts.push('');
  }
  parts.push('【本场景】');
  if (scene.title) parts.push(`标题：${scene.title}`);
  parts.push(`节拍：${scene.beat || '（未指定）'}`);
  parts.push(`目标：${scene.goal || '（未指定）'}`);
  parts.push(`地点：${scene.location || '（未指定）'}`);
  parts.push(`涉及人物：${scene.characterIds.length ? scene.characterIds.join('、') : '（未指定）'}`);
  parts.push('');
  if (input.references && input.references.trim().length > 0) {
    parts.push(input.references.trim());
    parts.push('');
  }
  parts.push('请写出这一场景的正文。');

  return { system, prompt: parts.join('\n') };
}
