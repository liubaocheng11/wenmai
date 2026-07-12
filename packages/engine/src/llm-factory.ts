import type { LlmClient } from './llm.js';
import { AnthropicLlmClient } from './anthropic-client.js';
import { OpenAiCompatLlmClient } from './openai-client.js';

/**
 * 按 env WENMAI_PROVIDER 选择 LLM 客户端。
 * - anthropic（默认）：Claude
 * - openai / openai-compat / deepseek：OpenAI 兼容端点（DeepSeek 等）
 */
export function createLlmClient(): LlmClient {
  const provider = (process.env.WENMAI_PROVIDER ?? 'anthropic').toLowerCase();
  switch (provider) {
    case 'openai':
    case 'openai-compat':
    case 'deepseek':
      return new OpenAiCompatLlmClient();
    case 'anthropic':
    case 'claude':
      return new AnthropicLlmClient();
    default:
      throw new Error(`未知 WENMAI_PROVIDER: ${provider}（可选 anthropic | openai | deepseek）`);
  }
}
