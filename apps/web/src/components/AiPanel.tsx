'use client';
import type { StatusDTO, EngineEventDTO, SceneDTO } from '@/lib/types';
export function AiPanel(_: { status: StatusDTO | null; events: EngineEventDTO[]; selected: SceneDTO | null; onChanged: () => void }) {
  return <div className="p-4 text-sm text-gray-400">AI 面板（Task 4）</div>;
}
