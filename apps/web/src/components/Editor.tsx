'use client';
import { useEffect, useState } from 'react';
import type { SceneDTO } from '@/lib/types';
import { api } from '@/lib/api';

export function Editor({ scene, text, onSaved }: {
  scene: SceneDTO | null; text: string; onSaved: () => void;
}) {
  const [draft, setDraft] = useState(text);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setDraft(text); }, [text, scene?.id]);

  if (!scene) return <div className="grid place-items-center h-full text-gray-500">← 选择一个场景</div>;

  async function save() {
    if (!scene) return;
    setSaving(true);
    try { await api.saveScene(scene.id, draft); onSaved(); } finally { setSaving(false); }
  }

  return (
    <div className="flex flex-col h-full">
      <div className="px-4 py-2 border-b border-white/10 flex items-center justify-between">
        <div className="text-sm text-gray-300">《{scene.title || scene.id.slice(0, 6)}》<span className="text-gray-500 ml-2">{scene.beat}</span></div>
        <button onClick={save} disabled={saving || draft === text}
          className="text-xs px-3 py-1 rounded bg-emerald-600/80 hover:bg-emerald-600 disabled:opacity-40">
          {saving ? '保存中…' : '保存手改'}
        </button>
      </div>
      <textarea value={draft} onChange={(e) => setDraft(e.target.value)}
        placeholder="（此场景尚无正文——用右侧「开始写作」让 AI 铺开，或直接在此手写）"
        className="flex-1 w-full resize-none bg-transparent p-5 leading-8 text-[15px] outline-none" />
    </div>
  );
}
