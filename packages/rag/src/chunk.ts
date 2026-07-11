export interface ChunkOptions {
  /** 单块目标最大字符数 */
  maxChars: number;
}

/**
 * 按空行分段，再把相邻小段贪心合并到不超过 maxChars。
 * 仅当合并后长度 >= maxChars * 0.5（即"填满"了半个块以上）时才合并，
 * 避免把天然独立的短段强制粘连。
 * 单段本身超过 maxChars 时不再切分（保持段落完整）。
 */
export function chunkText(text: string, opts: ChunkOptions): string[] {
  const paras = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const out: string[] = [];
  let buf = '';
  for (const p of paras) {
    if (buf === '') {
      buf = p;
    } else {
      const combined = buf.length + 1 + p.length;
      if (combined <= opts.maxChars && combined >= opts.maxChars * 0.5) {
        // 合并：既不超限，且填满了一半以上，值得合并
        buf = `${buf}\n${p}`;
      } else {
        // 超出 maxChars，或合并后仍太短（< 50% maxChars），均另起一块
        out.push(buf);
        buf = p;
      }
    }
  }
  if (buf !== '') out.push(buf);
  return out;
}
