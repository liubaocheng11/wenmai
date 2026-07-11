import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  openDb, ProjectRepo, OutlineRepo, ManuscriptStore,
} from '@wenmai/core';
import { WritingEngine, RunStateRepo, AnthropicLlmClient, CommandRepo } from '@wenmai/engine';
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
    commands: new CommandRepo(db),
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

  if (cmd === 'steer') {
    const ctx = open(dataDir);
    const row = ctx.db.prepare(`SELECT id FROM projects ORDER BY created_at LIMIT 1`).get() as { id: string } | undefined;
    if (!row) throw new Error('还没有项目，请先 import-outline');
    if (args.directive) {
      ctx.commands.enqueue(row.id, { source: 'cli', type: 'directive', payload: { text: args.directive } });
      console.log(`已入队导向：${args.directive}`);
    } else if (args.pause) {
      ctx.commands.enqueue(row.id, { source: 'cli', type: 'pause', payload: {} });
      console.log('已入队暂停指令（下次 write 生效）');
    } else if (args.revise && args.instruction) {
      ctx.commands.enqueue(row.id, { source: 'cli', type: 'revise', payload: { sceneId: args.revise, instruction: args.instruction } });
      console.log(`已入队修订：场景 ${args.revise}`);
    } else {
      throw new Error('用法：steer --directive <文本> | --pause | --revise <sceneId> --instruction <文本>');
    }
    return;
  }

  if (cmd === 'revisions') {
    if (!args.scene) throw new Error('缺少 --scene <sceneId>');
    const ctx = open(dataDir);
    const scene = ctx.outline.getScene(args.scene);
    if (!scene) throw new Error(`场景不存在：${args.scene}`);
    const revs = ctx.manuscript.listRevisions(scene.chapterId, scene.id);
    console.log(revs.length ? `场景 ${scene.id} 的修订版：${revs.join('、')}` : `场景 ${scene.id} 暂无修订版`);
    return;
  }

  if (cmd === 'promote') {
    if (!args.scene || !args.rev) throw new Error('用法：promote --scene <sceneId> --rev <rev-N>');
    const ctx = open(dataDir);
    const scene = ctx.outline.getScene(args.scene);
    if (!scene) throw new Error(`场景不存在：${args.scene}`);
    ctx.manuscript.promoteRevision(scene.chapterId, scene.id, args.rev);
    console.log(`已将 ${args.rev} 提升为场景 ${scene.id} 的正本`);
    return;
  }

  console.log('用法：wenmai <import-outline|ingest|write|status|steer|revisions|promote> --data <dir> [选项...]');
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
