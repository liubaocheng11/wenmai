import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openDb, ProjectRepo, OutlineRepo, ManuscriptStore } from '@wenmai/core';
import {
  WritingEngine, RunStateRepo, CommandRepo, AnthropicLlmClient, EventBus, WorkerController,
  type CommandType, type CommandPayload,
} from '@wenmai/engine';
import { LanceVectorStore, RagRetriever, OllamaEmbedder, Ingestor, RuleClassifier } from '@wenmai/rag';

const DATA = process.env.WENMAI_DATA ?? './data';
const PORT = Number(process.env.WENMAI_PORT ?? 4319);

mkdirSync(DATA, { recursive: true });
const db = openDb(join(DATA, 'wenmai.db'));
const projects = new ProjectRepo(db);
const outline = new OutlineRepo(db);
const runState = new RunStateRepo(db);
const commands = new CommandRepo(db);
const manuscript = new ManuscriptStore(join(DATA, 'manuscript'));
const bus = new EventBus();

async function makeRetriever() {
  try {
    const embedder = new OllamaEmbedder();
    await embedder.embed(['probe']);
    const store = await LanceVectorStore.open(join(DATA, 'vectors'));
    return new RagRetriever({ embedder, store }, { topKPerType: 3 });
  } catch {
    return undefined;
  }
}

function firstProjectId(): string | undefined {
  const row = db.prepare(`SELECT id FROM projects ORDER BY created_at LIMIT 1`).get() as { id: string } | undefined;
  return row?.id;
}

function json(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

async function main() {
  const retriever = await makeRetriever();
  const engine = new WritingEngine({ db, projects, outline, manuscript, runState, commands, llm: new AnthropicLlmClient(), retriever, emit: bus.emit });
  const controller = new WorkerController(engine, runState);

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
    const pid = firstProjectId();

    // CORS（本地 Web UI 跨源访问）
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    res.setHeader('access-control-allow-headers', 'content-type');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    if (req.method === 'GET' && url.pathname === '/status') {
      if (!pid) return json(res, 404, { error: '还没有项目，请先用 CLI import-outline' });
      return json(res, 200, controller.status(pid));
    }

    if (req.method === 'POST' && url.pathname === '/start') {
      if (!pid) return json(res, 404, { error: '还没有项目' });
      const body = await readBody(req);
      void controller.start(pid, body.maxScenes ? { maxScenes: Number(body.maxScenes) } : {})
        .catch((e) => console.error('[worker] run error:', e instanceof Error ? e.message : e));
      return json(res, 202, { accepted: true, running: controller.isRunning() });
    }

    if (req.method === 'POST' && url.pathname === '/steer') {
      if (!pid) return json(res, 404, { error: '还没有项目' });
      const body = await readBody(req) as { type: CommandType; payload?: CommandPayload };
      if (!body.type) return json(res, 400, { error: '缺少 type' });
      const c = commands.enqueue(pid, { source: 'api', type: body.type, payload: body.payload ?? {} });
      return json(res, 200, { enqueued: c.id });
    }

    if (req.method === 'GET' && url.pathname === '/outline') {
      if (!pid) return json(res, 404, { error: '还没有项目' });
      return json(res, 200, outline.getTree(pid));
    }

    if (req.method === 'GET' && url.pathname === '/scene') {
      const id = url.searchParams.get('id') ?? '';
      const scene = outline.getScene(id);
      if (!scene) return json(res, 404, { error: '场景不存在' });
      return json(res, 200, { scene, text: manuscript.read(scene.chapterId, scene.id) ?? '' });
    }

    if (req.method === 'POST' && url.pathname === '/scene/text') {
      const body = await readBody(req) as { sceneId?: string; text?: string };
      const scene = body.sceneId ? outline.getScene(body.sceneId) : undefined;
      if (!scene) return json(res, 404, { error: '场景不存在' });
      manuscript.write(scene.chapterId, scene.id, body.text ?? '');
      return json(res, 200, { saved: true });
    }

    if (req.method === 'GET' && url.pathname === '/revisions') {
      const id = url.searchParams.get('id') ?? '';
      const scene = outline.getScene(id);
      if (!scene) return json(res, 404, { error: '场景不存在' });
      const revisions = manuscript.listRevisions(scene.chapterId, scene.id).map((revId) => ({
        revId,
        text: manuscript.readRevision(scene.chapterId, scene.id, revId) ?? '',
      }));
      return json(res, 200, { canonical: manuscript.read(scene.chapterId, scene.id) ?? '', revisions });
    }

    if (req.method === 'POST' && url.pathname === '/promote') {
      const body = await readBody(req) as { sceneId?: string; revId?: string };
      const scene = body.sceneId ? outline.getScene(body.sceneId) : undefined;
      if (!scene || !body.revId) return json(res, 400, { error: '缺少 sceneId/revId 或场景不存在' });
      try {
        manuscript.promoteRevision(scene.chapterId, scene.id, body.revId);
      } catch (e) {
        return json(res, 400, { error: e instanceof Error ? e.message : 'promote 失败' });
      }
      return json(res, 200, { promoted: true });
    }

    if (req.method === 'POST' && url.pathname === '/ingest') {
      if (!pid) return json(res, 404, { error: '还没有项目' });
      const body = await readBody(req) as { source?: string; text?: string };
      if (!body.text) return json(res, 400, { error: '缺少 text' });
      try {
        const embedder = new OllamaEmbedder();
        const store = await LanceVectorStore.open(join(DATA, 'vectors'));
        const ingestor = new Ingestor({ classifier: new RuleClassifier(), embedder, store });
        const n = await ingestor.ingest(pid, body.source ?? 'web', body.text);
        return json(res, 200, { ingested: n });
      } catch (e) {
        return json(res, 503, { error: `喂养失败（Ollama/向量库不可用）：${e instanceof Error ? e.message : e}` });
      }
    }

    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      const off = bus.subscribe((e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
      req.on('close', () => off());
      return;
    }

    json(res, 404, { error: 'not found' });
  };

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error('[worker] request error:', e instanceof Error ? e.message : e);
      if (!res.headersSent) json(res, 500, { error: 'internal server error' });
    });
  });

  server.listen(PORT, () => {
    console.log(`wenmai worker 已启动：http://localhost:${PORT}  (数据目录 ${DATA})`);
  });

  const shutdown = () => { server.close(); db.close(); process.exit(0); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
