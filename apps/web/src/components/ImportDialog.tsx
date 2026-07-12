'use client';
import { useState } from 'react';
import { api } from '@/lib/api';

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const [source, setSource] = useState('');
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true); setMsg(null);
    try { const r = await api.ingest(source.trim() || 'web', text); setMsg(`已喂养 ${r.ingested} 段素材`); setText(''); }
    catch (e) { setMsg(String(e)); } finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 bg-black/60 grid place-items-center z-50" onClick={onClose}>
      <div className="bg-[#161a21] rounded-lg w-[560px] max-w-[90vw] p-5" onClick={(e) => e.stopPropagation()}>
        <div className="text-gray-200 font-medium mb-3">喂养文学素材</div>
        <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="来源标签(可选，如「红楼梦」)"
          className="w-full bg-white/5 rounded px-3 py-2 mb-2 outline-none text-sm" />
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="粘贴范文/设定/桥段…（会自动切片、分类、向量化入库）"
          className="w-full h-56 bg-white/5 rounded px-3 py-2 outline-none text-sm resize-none" />
        {msg && <div className="text-xs text-sky-300 mt-2">{msg}</div>}
        <div className="flex justify-end gap-2 mt-3">
          <button onClick={onClose} className="px-3 py-1 rounded bg-white/10 hover:bg-white/20 text-sm">关闭</button>
          <button disabled={busy || !text.trim()} onClick={submit}
            className="px-3 py-1 rounded bg-emerald-600/80 hover:bg-emerald-600 disabled:opacity-40 text-sm">{busy ? '喂养中…' : '喂养'}</button>
        </div>
      </div>
    </div>
  );
}
