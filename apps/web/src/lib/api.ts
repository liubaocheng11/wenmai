import type { OutlineTree, SceneDTO, StatusDTO, RevisionsDTO, EngineEventDTO } from './types.js';

const BASE = process.env.NEXT_PUBLIC_WORKER_URL ?? 'http://localhost:4319';

async function j<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`);
  return res.json() as Promise<T>;
}
function post<T>(path: string, body: unknown): Promise<T> {
  return j<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

export const api = {
  status: () => j<StatusDTO>('/status'),
  outline: () => j<OutlineTree>('/outline'),
  scene: (id: string) => j<{ scene: SceneDTO; text: string }>(`/scene?id=${encodeURIComponent(id)}`),
  saveScene: (sceneId: string, text: string) => post<{ saved: boolean }>('/scene/text', { sceneId, text }),
  revisions: (id: string) => j<RevisionsDTO>(`/revisions?id=${encodeURIComponent(id)}`),
  promote: (sceneId: string, revId: string) => post<{ promoted: boolean }>('/promote', { sceneId, revId }),
  ingest: (source: string, text: string) => post<{ ingested: number }>('/ingest', { source, text }),
  start: (maxScenes?: number) => post<{ accepted: boolean }>('/start', maxScenes ? { maxScenes } : {}),
  steer: (type: 'directive' | 'pause' | 'revise', payload: Record<string, unknown>) =>
    post<{ enqueued: string }>('/steer', { type, payload }),
};

export function subscribeEvents(onEvent: (e: EngineEventDTO) => void): () => void {
  const es = new EventSource(`${BASE}/events`);
  es.onmessage = (ev) => { try { onEvent(JSON.parse(ev.data)); } catch { /* ignore */ } };
  return () => es.close();
}
