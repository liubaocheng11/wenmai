'use client';
import { useEffect, useState } from 'react';
import type { SceneDTO, RevisionsDTO } from '@/lib/types';
import { api } from '@/lib/api';

export function RevisionDiff({ scene, onClose, onPromoted }: {
  scene: SceneDTO; onClose: () => void; onPromoted: () => void;
}) {
  const [data, setData] = useState<RevisionsDTO | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void api.revisions(scene.id).then(setData).catch(() => setData({ canonical: '', revisions: [] })); }, [scene.id]);

  async function promote(revId: string) {
    setBusy(true);
    try { await api.promote(scene.id, revId); onPromoted(); onClose(); } finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 bg-black/60 grid place-items-center z-50" onClick={onClose}>
      <div className="bg-[#161a21] rounded-lg w-[900px] max-w-[95vw] h-[70vh] p-5 flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="text-gray-200 font-medium mb-3">修订对照 · 《{scene.title || scene.id.slice(0, 6)}》</div>
        {!data ? <div className="text-gray-500 text-sm">加载中…</div> : data.revisions.length === 0 ? (
          <div className="text-gray-500 text-sm">此场景暂无修订版（用右侧「出修订版」生成）。</div>
        ) : (
          <div className="flex-1 min-h-0 grid gap-3 overflow-hidden" style={{ gridTemplateColumns: `repeat(${data.revisions.length + 1}, 1fr)` }}>
            <div className="min-h-0 overflow-y-auto bg-white/5 rounded p-3">
              <div className="text-xs text-gray-400 mb-2 sticky top-0">正本（当前）</div>
              <pre className="whitespace-pre-wrap text-[13px] leading-6 text-gray-200">{data.canonical || '（空）'}</pre>
            </div>
            {data.revisions.map((r) => (
              <div key={r.revId} className="min-h-0 overflow-y-auto bg-white/5 rounded p-3 flex flex-col">
                <div className="text-xs text-sky-300 mb-2 flex items-center justify-between sticky top-0">
                  <span>{r.revId}</span>
                  <button disabled={busy} onClick={() => promote(r.revId)}
                    className="px-2 py-0.5 rounded bg-emerald-600/80 hover:bg-emerald-600 disabled:opacity-40">设为正本</button>
                </div>
                <pre className="whitespace-pre-wrap text-[13px] leading-6 text-gray-200">{r.text}</pre>
              </div>
            ))}
          </div>
        )}
        <div className="flex justify-end mt-3"><button onClick={onClose} className="px-3 py-1 rounded bg-white/10 hover:bg-white/20 text-sm">关闭</button></div>
      </div>
    </div>
  );
}
