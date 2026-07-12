'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { OutlineTree, SceneDTO, StatusDTO, EngineEventDTO } from '@/lib/types';
import { api, subscribeEvents } from '@/lib/api';
import { SceneTree } from '@/components/SceneTree';
import { Editor } from '@/components/Editor';
import { AiPanel } from '@/components/AiPanel';
import { ImportDialog } from '@/components/ImportDialog';
import { RevisionDiff } from '@/components/RevisionDiff';

export default function Page() {
  const [tree, setTree] = useState<OutlineTree | null>(null);
  const [status, setStatus] = useState<StatusDTO | null>(null);
  const [selected, setSelected] = useState<SceneDTO | null>(null);
  const [sceneText, setSceneText] = useState('');
  const [events, setEvents] = useState<EngineEventDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [showDiff, setShowDiff] = useState(false);

  const refreshOutline = useCallback(async () => {
    try { setTree(await api.outline()); } catch (e) { setError(String(e)); }
  }, []);
  const refreshStatus = useCallback(async () => {
    try { setStatus(await api.status()); } catch { /* worker 未起 */ }
  }, []);
  const loadScene = useCallback(async (s: SceneDTO) => {
    setSelected(s); selectedRef.current = s.id;
    try { const r = await api.scene(s.id); setSceneText(r.text); setSelected(r.scene); }
    catch (e) { setError(String(e)); }
  }, []);
  const reloadSelected = useCallback(async () => {
    const id = selectedRef.current; if (!id) return;
    try { const r = await api.scene(id); setSceneText(r.text); setSelected(r.scene); } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    void refreshOutline(); void refreshStatus();
    const off = subscribeEvents((e) => {
      setEvents((prev) => [...prev.slice(-200), e]);
      if (e.type === 'scene_done' || e.type === 'run_finished' || e.type === 'revised' || e.type === 'paused') {
        void refreshOutline(); void refreshStatus();
        if (e.type === 'scene_done' && e.sceneId === selectedRef.current) void reloadSelected();
      }
      if (e.type === 'scene_started' && e.sceneId === selectedRef.current) void reloadSelected();
    });
    const t = setInterval(refreshStatus, 5000);
    return () => { off(); clearInterval(t); };
  }, [refreshOutline, refreshStatus, reloadSelected]);

  return (
    <div className="flex flex-col h-screen">
      <header className="flex items-center gap-3 px-4 h-11 border-b border-white/10 shrink-0">
        <span className="font-semibold text-gray-100">文脉 · 写作台</span>
        <button onClick={() => setShowImport(true)} className="text-xs px-3 py-1 rounded bg-white/10 hover:bg-white/20">导入素材</button>
        <button onClick={() => setShowDiff(true)} disabled={!selected}
          className="text-xs px-3 py-1 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40">修订对照</button>
      </header>
      <main className="grid flex-1 min-h-0" style={{ gridTemplateColumns: '260px 1fr 340px' }}>
        <aside className="border-r border-white/10 min-h-0 flex flex-col">
          <div className="px-3 py-2 text-sm font-semibold text-gray-200 border-b border-white/10">场景</div>
          <SceneTree tree={tree} selectedId={selected?.id ?? null} onSelect={loadScene} />
        </aside>
        <section className="min-h-0 flex flex-col">
          {error && <div className="bg-red-900/40 text-red-200 text-xs px-4 py-1">{error}</div>}
          <Editor scene={selected} text={sceneText} onSaved={reloadSelected} />
        </section>
        <aside className="border-l border-white/10 min-h-0">
          <AiPanel status={status} events={events} selected={selected}
            onChanged={() => { void refreshOutline(); void refreshStatus(); void reloadSelected(); }} />
        </aside>
      </main>
      {showImport && <ImportDialog onClose={() => setShowImport(false)} />}
      {showDiff && selected && <RevisionDiff scene={selected} onClose={() => setShowDiff(false)} onPromoted={reloadSelected} />}
    </div>
  );
}
