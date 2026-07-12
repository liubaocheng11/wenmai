'use client';
import { useState } from 'react';
import type { StatusDTO, EngineEventDTO, SceneDTO } from '@/lib/types';
import { api } from '@/lib/api';

const EVENT_LABEL: Record<string, (e: EngineEventDTO) => string> = {
  run_started: () => '▶️ 开始写作',
  scene_started: (e) => `✍️ 正在写：${e.title ?? e.sceneId ?? ''}`,
  scene_done: () => '· 场景完成',
  directive_applied: (e) => `🎚 导向：${e.text ?? ''}`,
  revised: (e) => `🔧 修订版 ${e.revisionId ?? ''}`,
  paused: () => '⏸ 已暂停',
  run_finished: (e) => `✅ 本轮完成（${e.scenesWritten ?? 0} 场景）`,
  error: (e) => `⚠️ ${e.message ?? '出错'}`,
};

export function AiPanel({ status, events, selected, onChanged }: {
  status: StatusDTO | null; events: EngineEventDTO[]; selected: SceneDTO | null; onChanged: () => void;
}) {
  const [maxScenes, setMaxScenes] = useState('');
  const [directive, setDirective] = useState('');
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function run<T>(fn: () => Promise<T>) {
    setBusy(true); setErr(null);
    try { await fn(); onChanged(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-col h-full text-sm">
      <div className="px-4 py-3 border-b border-white/10">
        <div className="flex items-center gap-2">
          <span className={`inline-block w-2 h-2 rounded-full ${status?.running ? 'bg-amber-400 animate-pulse' : 'bg-gray-500'}`} />
          <span className="text-gray-200">{status?.running ? '写作中' : '空闲'}</span>
          <span className="text-gray-500 ml-auto">已写 {status?.scenesWritten ?? 0} 场景</span>
        </div>
        <div className="text-xs text-gray-500 mt-1">token 入 {status?.inputTokens ?? 0} / 出 {status?.outputTokens ?? 0}</div>
        {!!status?.directives?.length && (
          <div className="text-xs text-sky-300 mt-1">活跃导向：{status.directives.join('；')}</div>
        )}
      </div>

      {err && <div className="bg-red-900/40 text-red-200 text-xs px-4 py-1">{err}</div>}

      <div className="px-4 py-3 border-b border-white/10 space-y-2">
        <div className="flex gap-2">
          <input value={maxScenes} onChange={(e) => setMaxScenes(e.target.value)} inputMode="numeric"
            placeholder="场景数(空=写到底)" className="flex-1 bg-white/5 rounded px-2 py-1 outline-none" />
          <button disabled={busy} onClick={() => run(() => api.start(maxScenes ? Number(maxScenes) : undefined))}
            className="px-3 py-1 rounded bg-emerald-600/80 hover:bg-emerald-600 disabled:opacity-40">开始</button>
          <button disabled={busy} onClick={() => run(() => api.steer('pause', {}))}
            className="px-3 py-1 rounded bg-white/10 hover:bg-white/20">暂停</button>
        </div>
      </div>

      <div className="px-4 py-3 border-b border-white/10 space-y-2">
        <div className="text-gray-400 text-xs">全局导向（持久，影响后续生成）</div>
        <div className="flex gap-2">
          <input value={directive} onChange={(e) => setDirective(e.target.value)}
            placeholder="如：整体基调转暗" className="flex-1 bg-white/5 rounded px-2 py-1 outline-none" />
          <button disabled={busy || !directive.trim()}
            onClick={() => run(async () => { await api.steer('directive', { text: directive.trim() }); setDirective(''); })}
            className="px-3 py-1 rounded bg-sky-700/80 hover:bg-sky-700 disabled:opacity-40">发送</button>
        </div>
      </div>

      <div className="px-4 py-3 border-b border-white/10 space-y-2">
        <div className="text-gray-400 text-xs">修订选中场景{selected ? `：${selected.title || selected.id.slice(0, 6)}` : '（先在左侧选一个）'}</div>
        <div className="flex gap-2">
          <input value={instruction} onChange={(e) => setInstruction(e.target.value)} disabled={!selected}
            placeholder="如：加一段冲突并收尾" className="flex-1 bg-white/5 rounded px-2 py-1 outline-none disabled:opacity-40" />
          <button disabled={busy || !selected || !instruction.trim()}
            onClick={() => run(async () => {
              if (!selected) return;
              await api.steer('revise', { sceneId: selected.id, instruction: instruction.trim() });
              setInstruction('');
            })}
            className="px-3 py-1 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40">出修订版</button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
        <div className="text-gray-400 text-xs mb-2">实时进度</div>
        <div className="space-y-1">
          {events.length === 0 && <div className="text-gray-600 text-xs">（暂无事件）</div>}
          {events.slice().reverse().map((e, i) => (
            <div key={events.length - i} className="text-xs text-gray-300">
              {(EVENT_LABEL[e.type]?.(e)) ?? e.type}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
