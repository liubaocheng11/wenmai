'use client';
import type { OutlineTree, SceneDTO, SceneStatus } from '@/lib/types';

const DOT: Record<SceneStatus, string> = {
  unwritten: 'bg-gray-500', generating: 'bg-amber-400 animate-pulse',
  written: 'bg-emerald-500', revising: 'bg-sky-400 animate-pulse',
};

export function SceneTree({ tree, selectedId, onSelect }: {
  tree: OutlineTree | null; selectedId: string | null; onSelect: (s: SceneDTO) => void;
}) {
  if (!tree) return <div className="p-4 text-sm text-gray-400">加载大纲…</div>;
  return (
    <div className="overflow-y-auto h-full p-3 text-sm">
      {tree.acts.map((act) => (
        <div key={act.id} className="mb-3">
          <div className="text-gray-400 font-medium mb-1">{act.title || '（幕）'}</div>
          {act.chapters.map((ch) => (
            <div key={ch.id} className="mb-2 pl-2">
              <div className="text-gray-300 mb-1">{ch.title || '（章）'}</div>
              {ch.scenes.map((s) => (
                <button key={s.id} onClick={() => onSelect(s)}
                  className={`flex items-center gap-2 w-full text-left px-2 py-1 rounded hover:bg-white/5 ${selectedId === s.id ? 'bg-white/10' : ''}`}>
                  <span className={`inline-block w-2 h-2 rounded-full ${DOT[s.status]}`} />
                  <span className="truncate">{s.title || s.beat || s.id.slice(0, 6)}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
