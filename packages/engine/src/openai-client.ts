import type { LlmClient, GenerateRequest, GenerateResult } from './llm.js';

export interface OpenAiCompatConfig {
  /** OpenAI 兼容端点，默认 https://api.deepseek.com，env WENMAI_OPENAI_BASE_URL */
  baseUrl?: string;
  /** API key，env WENMAI_OPENAI_API_KEY */
  apiKey?: string;
  /** 主模型，默认 deepseek-chat，env WENMAI_MODEL */
  model?: string;
  /** 摘要模型，默认同主模型，env WENMAI_SUMMARY_MODEL */
  summaryModel?: string;
  /** 单场景最大输出，默认 8000，env WENMAI_MAX_TOKENS */
  maxTokens?: number;
}

interface ChatResult { text: string; usage: { inputTokens: number; outputTokens: number } }

/** 通用 OpenAI 兼容客户端（DeepSeek/Kimi/Qwen/本地 等），非流式 chat/completions。 */
export class OpenAiCompatLlmClient implements LlmClient {
  private baseUrl: string;
  private apiKey: string;
  private model: string;
  private summaryModel: string;
  private maxTokens: number;

  constructor(config: OpenAiCompatConfig = {}) {
    this.baseUrl = (config.baseUrl ?? process.env.WENMAI_OPENAI_BASE_URL ?? 'https://api.deepseek.com').replace(/\/+$/, '');
    this.apiKey = config.apiKey ?? process.env.WENMAI_OPENAI_API_KEY ?? '';
    this.model = config.model ?? process.env.WENMAI_MODEL ?? 'deepseek-chat';
    this.summaryModel = config.summaryModel ?? process.env.WENMAI_SUMMARY_MODEL ?? this.model;
    this.maxTokens = config.maxTokens ?? Number(process.env.WENMAI_MAX_TOKENS ?? 8000);
    if (!this.apiKey) throw new Error('缺少 WENMAI_OPENAI_API_KEY（OpenAI 兼容 provider 需要）');
  }

  private async chat(model: string, system: string, prompt: string, maxTokens: number): Promise<ChatResult> {
    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (!res.ok) throw new Error(`LLM 请求失败 ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = data.choices?.[0]?.message?.content ?? '';
    if (!text) throw new Error('LLM 返回空内容');
    return {
      text,
      usage: {
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
      },
    };
  }

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    return this.chat(this.model, req.system, req.prompt, req.maxTokens ?? this.maxTokens);
  }

  async summarize(sceneText: string): Promise<string> {
    const r = await this.chat(
      this.summaryModel,
      '你是小说编辑。用一到两句中文概括这个场景发生了什么，只输出概括本身，不要前言或解释。',
      sceneText,
      400,
    );
    return r.text.trim();
  }
}
