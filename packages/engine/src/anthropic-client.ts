import Anthropic from '@anthropic-ai/sdk';
import type { ContentBlock, TextBlock } from '@anthropic-ai/sdk/resources/messages/messages.js';
import type { LlmClient, GenerateRequest, GenerateResult } from './llm.js';

export interface AnthropicClientConfig {
  /** 主生成模型，默认 claude-opus-4-8（质量优先），env WENMAI_MODEL 可覆盖 */
  model?: string;
  /** 摘要模型，默认 claude-haiku-4-5（省成本），env WENMAI_SUMMARY_MODEL 可覆盖 */
  summaryModel?: string;
  /** 单场景最大输出 token，默认 8000，env WENMAI_MAX_TOKENS 可覆盖 */
  maxTokens?: number;
}

function textOf(content: Array<ContentBlock>): string {
  return content
    .filter((b): b is TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

export class AnthropicLlmClient implements LlmClient {
  private client: Anthropic;
  private model: string;
  private summaryModel: string;
  private maxTokens: number;

  constructor(config: AnthropicClientConfig = {}) {
    this.client = new Anthropic(); // 读 ANTHROPIC_API_KEY
    this.model = config.model ?? process.env.WENMAI_MODEL ?? 'claude-opus-4-8';
    this.summaryModel =
      config.summaryModel ?? process.env.WENMAI_SUMMARY_MODEL ?? 'claude-haiku-4-5';
    this.maxTokens = config.maxTokens ?? Number(process.env.WENMAI_MAX_TOKENS ?? 8000);
  }

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    // 流式避免长输出超时；system 用数组 + cache_control 做前缀缓存
    const stream = this.client.messages.stream({
      model: this.model,
      max_tokens: req.maxTokens ?? this.maxTokens,
      thinking: { type: 'adaptive' },
      system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: req.prompt }],
    });
    const msg = await stream.finalMessage();
    const text = textOf(msg.content);
    if (!text) throw new Error('Claude 生成返回空正文（响应中无 TextBlock）');
    return {
      text,
      usage: { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens },
    };
  }

  async summarize(sceneText: string): Promise<string> {
    const msg = await this.client.messages.create({
      model: this.summaryModel,
      max_tokens: 400,
      system: '你是小说编辑。用一到两句中文概括这个场景发生了什么，只输出概括本身，不要前言或解释。',
      messages: [{ role: 'user', content: sceneText }],
    });
    const summary = textOf(msg.content).trim();
    if (!summary) throw new Error('摘要生成返回空文本');
    return summary;
  }
}
