/** 文本向量化。可注入，测试用假实现。 */
export interface Embedder {
  embed(texts: string[]): Promise<number[][]>;
}

export interface OllamaEmbedderConfig {
  /** Ollama 地址，默认 http://localhost:11434 */
  baseUrl?: string;
  /** 模型名，默认 bge-m3 */
  model?: string;
}

/** 通过本地 Ollama 的 bge-m3 做向量化（不出本机）。 */
export class OllamaEmbedder implements Embedder {
  private baseUrl: string;
  private model: string;

  constructor(config: OllamaEmbedderConfig = {}) {
    this.baseUrl = config.baseUrl ?? process.env.WENMAI_OLLAMA_URL ?? 'http://localhost:11434';
    this.model = config.model ?? process.env.WENMAI_EMBED_MODEL ?? 'bge-m3';
  }

  async embed(texts: string[]): Promise<number[][]> {
    const res = await fetch(`${this.baseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: this.model, input: texts }),
    });
    if (!res.ok) throw new Error(`Ollama embed 失败 ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as { embeddings: number[][] };
    if (!data.embeddings || data.embeddings.length !== texts.length) {
      throw new Error('Ollama embed 返回的向量数与输入不符');
    }
    return data.embeddings;
  }
}
