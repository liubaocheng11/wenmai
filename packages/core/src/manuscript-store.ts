import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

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
}
