export type FeishuIntent =
  | { kind: 'directive'; text: string }
  | { kind: 'pause' }
  | { kind: 'status' }
  | { kind: 'start'; maxScenes?: number }
  | { kind: 'revise'; sceneId: string; instruction: string }
  | { kind: 'help' }
  | { kind: 'unknown'; raw: string };

/**
 * 混合解析：斜杠开头=精确命令，否则整条当全局导向。
 * /写 [N] · /暂停 · /状态 · /改 <场景id> <要求> · /帮助
 */
export function parseIntent(raw: string): FeishuIntent {
  const text = raw.trim();
  if (text.length === 0) return { kind: 'unknown', raw };

  if (!text.startsWith('/')) return { kind: 'directive', text };

  const firstSpace = text.search(/\s/);
  const cmd = firstSpace === -1 ? text : text.slice(0, firstSpace);
  const rest = firstSpace === -1 ? '' : text.slice(firstSpace + 1).trim();

  switch (cmd) {
    case '/写': {
      const n = Number(rest);
      return rest && Number.isInteger(n) && n > 0 ? { kind: 'start', maxScenes: n } : { kind: 'start' };
    }
    case '/暂停':
      return { kind: 'pause' };
    case '/状态':
      return { kind: 'status' };
    case '/帮助':
    case '/help':
      return { kind: 'help' };
    case '/改': {
      const sp = rest.search(/\s/);
      if (sp === -1) return { kind: 'help' };
      const sceneId = rest.slice(0, sp);
      const instruction = rest.slice(sp + 1).trim();
      if (!sceneId || !instruction) return { kind: 'help' };
      return { kind: 'revise', sceneId, instruction };
    }
    default:
      return { kind: 'help' };
  }
}

/** 帮助文案（bridge 回执用） */
export const HELP_TEXT =
  '【文脉·飞书操舵】\n' +
  '· 直接发一句话＝全局导向（如「整体基调转暗」「慢一点」）\n' +
  '· /写 [N]　开始写作（可选最多 N 个场景）\n' +
  '· /暂停　暂停当前写作\n' +
  '· /状态　查看进度\n' +
  '· /改 <场景id> <修改要求>　对某场景出修订版\n' +
  '· /帮助　显示本说明';
