import { describe, it, expect, afterEach } from 'vitest';
import { createLlmClient } from '../src/llm-factory.js';
import { AnthropicLlmClient } from '../src/anthropic-client.js';
import { OpenAiCompatLlmClient } from '../src/openai-client.js';

const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

describe('createLlmClient', () => {
  it('默认 provider = anthropic', () => {
    delete process.env.WENMAI_PROVIDER;
    process.env.ANTHROPIC_API_KEY = 'sk-dummy';
    expect(createLlmClient()).toBeInstanceOf(AnthropicLlmClient);
  });

  it('WENMAI_PROVIDER=deepseek → OpenAiCompatLlmClient', () => {
    process.env.WENMAI_PROVIDER = 'deepseek';
    process.env.WENMAI_OPENAI_API_KEY = 'sk-dummy';
    expect(createLlmClient()).toBeInstanceOf(OpenAiCompatLlmClient);
  });

  it('WENMAI_PROVIDER=openai → OpenAiCompatLlmClient', () => {
    process.env.WENMAI_PROVIDER = 'openai';
    process.env.WENMAI_OPENAI_API_KEY = 'sk-dummy';
    expect(createLlmClient()).toBeInstanceOf(OpenAiCompatLlmClient);
  });

  it('未知 provider 抛错', () => {
    process.env.WENMAI_PROVIDER = 'nope';
    expect(() => createLlmClient()).toThrow(/未知 WENMAI_PROVIDER/);
  });

  it('openai provider 缺 key 抛错', () => {
    process.env.WENMAI_PROVIDER = 'deepseek';
    delete process.env.WENMAI_OPENAI_API_KEY;
    expect(() => createLlmClient()).toThrow(/WENMAI_OPENAI_API_KEY/);
  });
});
