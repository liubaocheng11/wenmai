import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  openDb, ProjectRepo, OutlineRepo, ManuscriptStore,
} from '@wenmai/core';
import { WritingEngine, RunStateRepo, AnthropicLlmClient } from '@wenmai/engine';
import {
  Ingestor, RuleClassifier, OllamaEmbedder, LanceVectorStore, RagRetriever,
} from '@wenmai/rag';

interface OutlineJson {
  project: { title: string; genre?: string; tone?: string; pov?: string; targetWords?: number };
  acts: Array<{
    title?: string;
    chapters: Array<{
      title?: string;
      scenes: Array<{
        title?: string; beat?: string; location?: string; goal?: string; characterIds?: string[];
      }>;
    }>;
  }>;
}

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      out[key] = val;
    }
  }
  return out;
}

function open(dataDir: string) {
  mkdirSync(dataDir, { recursive: true });
  const db = openDb(join(dataDir, 'wenmai.db'));
  return {
    db,
    projects: new ProjectRepo(db),
    outline: new OutlineRepo(db),
    runState: new RunStateRepo(db),
    manuscript: new ManuscriptStore(join(dataDir, 'manuscript')),
  };
}

function importOutline(dataDir: string, file: string): string {
  const doc = JSON.parse(readFileSync(file, 'utf8')) as OutlineJson;
  const { projects, outline } = open(dataDir);
  const project = projects.create({
    title: doc.project.title,
    genre: doc.project.genre ?? '',
    tone: doc.project.tone ?? '',
    pov: doc.project.pov ?? '',
    targetWords: doc.project.targetWords ?? 0,
  });
  doc.acts.forEach((a, ai) => {
    const act = outline.addAct({ projectId: project.id, order: ai + 1, title: a.title ?? '' });
    a.chapters.forEach((c, ci) => {
      const chapter = outline.addChapter({ actId: act.id, order: ci + 1, title: c.title ?? '' });
      c.scenes.forEach((s, si) => {
        outline.addScene({
          chapterId: chapter.id, order: si + 1, title: s.title ?? '',
          beat: s.beat ?? '', location: s.location ?? '', goal: s.goal ?? '',
          characterIds: s.characterIds ?? [],
        });
      });
    });
  });
  return project.id;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  const dataDir = args.data ?? './data';

  if (cmd === 'import-outline') {
    if (!args.file) throw new Error('缺少 --file <outline.json>');
    const id = importOutline(dataDir, args.file);
    console.log(`已导入大纲，项目 ID: ${id}`);
    return;
  }

  if (cmd === 'ingest') {
    if (!args.file) throw new Error('缺少 --file <素材.txt>');
    const ctx = open(dataDir);
    const row = ctx.db.prepare(`SELECT id FROM projects ORDER BY created_at LIMIT 1`).get() as { id: string } | undefined;
    if (!row) throw new Error('还没有项目，请先 import-outline');
    const store = await LanceVectorStore.open(join(dataDir, 'vectors'));
    const ingestor = new Ingestor({ classifier: new RuleClassifier(), embedder: new OllamaEmbedder(), store });
    const text = readFileSync(args.file, 'utf8');
    const n = await ingestor.ingest(row.id, args.file, text);
    console.log(`已喂养 ${n} 段素材（来源 ${args.file}）。`);
    return;
  }

  if (cmd === 'write') {
    const ctx = open(dataDir);
    const row = ctx.db.prepare(`SELECT id FROM projects ORDER BY created_at LIMIT 1`).get() as { id: string } | undefined;
    if (!row) throw new Error('还没有项目，请先 import-outline');
    let retriever: RagRetriever | undefined;
    try {
      const embedder = new OllamaEmbedder();
      await embedder.embed(['probe']); // 探测 Ollama 是否可用（不可用则降级）
      const store = await LanceVectorStore.open(join(dataDir, 'vectors'));
      retriever = new RagRetriever({ embedder, store }, { topKPerType: 3 });
    } catch {
      retriever = undefined;
      console.log('（提示：RAG 检索不可用——Ollama 或向量库未就绪，将无参考素材直接写作）');
    }
    const engine = new WritingEngine({ ...ctx, llm: new AnthropicLlmClient(), retriever });
    const max = args.max ? Number(args.max) : undefined;
    console.log(`开始写作（项目 ${row.id}${max ? `，最多 ${max} 场景` : ''}）…`);
    const summary = await engine.run(row.id, { maxScenes: max });
    console.log(`完成，本次写了 ${summary.scenesWritten} 个场景。`);
    return;
  }

  if (cmd === 'status') {
    const ctx = open(dataDir);
    const row = ctx.db.prepare(`SELECT id FROM projects ORDER BY created_at LIMIT 1`).get() as { id: string } | undefined;
    if (!row) { console.log('还没有项目'); return; }
    const rs = ctx.runState.get(row.id);
    const tree = ctx.outline.getTree(row.id);
    let total = 0, written = 0;
    for (const a of tree.acts) for (const c of a.chapters) for (const s of c.scenes) { total++; if (s.status === 'written') written++; }
    console.log(`项目 ${row.id}｜状态 ${rs.status}｜已写 ${written}/${total} 场景｜token 入${rs.inputTokens}/出${rs.outputTokens}`);
    return;
  }

  console.log('用法：wenmai <import-outline|ingest|write|status> --data <dir> [--file <path>] [--max N]');
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
