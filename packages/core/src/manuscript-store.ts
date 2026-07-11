import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** 正文以 markdown 落盘：<root>/<chapterId>/<sceneId>.md */
export class ManuscriptStore {
  constructor(private root: string) {}

  path(chapterId: string, sceneId: string): string {
    return join(this.root, chapterId, `${sceneId}.md`);
  }

  write(chapterId: string, sceneId: string, text: string): void {
    const p = this.path(chapterId, sceneId);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text, 'utf8');
  }

  read(chapterId: string, sceneId: string): string | undefined {
    const p = this.path(chapterId, sceneId);
    return existsSync(p) ? readFileSync(p, 'utf8') : undefined;
  }

  private revPath(chapterId: string, sceneId: string, revId: string): string {
    return join(this.root, chapterId, `${sceneId}.${revId}.md`);
  }

  /** 写一个修订版（不动正本），返回递增的 revId（rev-1, rev-2, ...） */
  writeRevision(chapterId: string, sceneId: string, text: string): string {
    const next = this.listRevisions(chapterId, sceneId).length + 1;
    const revId = `rev-${next}`;
    const p = this.revPath(chapterId, sceneId, revId);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text, 'utf8');
    return revId;
  }

  /** 按序列出某场景的全部修订 id */
  listRevisions(chapterId: string, sceneId: string): string[] {
    const dir = join(this.root, chapterId);
    if (!existsSync(dir)) return [];
    const prefix = `${sceneId}.rev-`;
    return readdirSync(dir)
      .filter((f) => f.startsWith(prefix) && f.endsWith('.md'))
      .map((f) => basename(f, '.md').slice(`${sceneId}.`.length))
      .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
  }

  readRevision(chapterId: string, sceneId: string, revId: string): string | undefined {
    const p = this.revPath(chapterId, sceneId, revId);
    return existsSync(p) ? readFileSync(p, 'utf8') : undefined;
  }

  /** 把指定修订版提升为正本 */
  promoteRevision(chapterId: string, sceneId: string, revId: string): void {
    const text = this.readRevision(chapterId, sceneId, revId);
    if (text === undefined) throw new Error(`revision not found: ${chapterId}/${sceneId}/${revId}`);
    this.write(chapterId, sceneId, text);
  }
}
