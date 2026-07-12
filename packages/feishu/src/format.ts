import type { EngineEvent } from '@wenmai/engine';

/**
 * EngineEvent → 飞书文案。返回 null 表示不推送（降噪：run_started/scene_done 太频繁）。
 */
export function formatEvent(e: EngineEvent): string | null {
  switch (e.type) {
    case 'scene_started':
      return `✍️ 正在写：《${e.title || e.sceneId}》`;
    case 'directive_applied':
      return `🎚 已应用导向：${e.text}`;
    case 'revised':
      return `🔧 场景 ${e.sceneId} 已生成修订版 ${e.revisionId}`;
    case 'paused':
      return '⏸ 已暂停（发 /写 可继续）';
    case 'run_finished':
      return `✅ 本轮完成，写了 ${e.scenesWritten} 个场景`;
    case 'error':
      return `⚠️ 出错：${e.message}`;
    case 'run_started':
    case 'scene_done':
      return null;
  }
}
