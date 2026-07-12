# P8 可插拔 LLM Provider（DeepSeek / OpenAI 兼容）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** 让写作模型可换：新增 `OpenAiCompatLlmClient`（纯 fetch，通吃任何 OpenAI 兼容端点——DeepSeek/Kimi/Qwen/本地等），与现有 `AnthropicLlmClient` 并列；一个 `createLlmClient()` 工厂按环境变量 `WENMAI_PROVIDER` 选择。worker/CLI 改用工厂。默认仍 anthropic；设 `WENMAI_PROVIDER=deepseek` 即用 DeepSeek，解决 Anthropic 地区限制。

**Architecture:** 引擎只依赖 `LlmClient` 接口（既有），故只加实现 + 工厂，引擎/worker 逻辑零改。`OpenAiCompatLlmClient` 用 Node `fetch` POST `${baseUrl}/chat/completions`（非流式，场景级输出足够），从 `choices[0].message.content` 取正文、`usage.prompt_tokens/completion_tokens` 取用量。工厂读 env 选类，选择逻辑可单测（注入 dummy env）；真实网络客户端不单测（同 AnthropicLlmClient）。零新依赖。

**Tech Stack:** TypeScript, Node fetch, vitest。

---

## 文件结构
```
packages/engine/
  src/openai-client.ts     # 新：OpenAiCompatLlmClient
  src/llm-factory.ts       # 新：createLlmClient()（按 WENMAI_PROVIDER 选）
  src/index.ts             # 改：导出上面两个
  test/llm-factory.test.ts # 新：工厂选择逻辑
apps/worker/src/main.ts    # 改：new AnthropicLlmClient() → createLlmClient()
apps/cli/src/main.ts       # 改：同上（write 命令处）
README.md                  # 改：provider 配置说明
```

---

### Task 1: OpenAiCompatLlmClient + 工厂 + 测试

**Files:**
- Create: `packages/engine/src/openai-client.ts`
- Create: `packages/engine/src/llm-factory.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/test/llm-factory.test.ts`

- [ ] **Step 1: 写 `packages/engine/src/openai-client.ts`**

```ts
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
```

- [ ] **Step 2: 写 `packages/engine/src/llm-factory.ts`**

```ts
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
```

- [ ] **Step 3: 写失败测试 `packages/engine/test/llm-factory.test.ts`**

```ts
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
```

- [ ] **Step 4: 运行确认失败**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine/test/llm-factory.test.ts`
Expected: FAIL（Cannot find module '../src/llm-factory.js' 或 '../src/openai-client.js'）。

- [ ] **Step 5: 改 `packages/engine/src/index.ts` 追加导出**

```ts
export { OpenAiCompatLlmClient } from './openai-client.js';
export type { OpenAiCompatConfig } from './openai-client.js';
export { createLlmClient } from './llm-factory.js';
```

- [ ] **Step 6: 运行确认通过 + 全 engine 测试 + tsc**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npx vitest run packages/engine && npx tsc --noEmit -p packages/engine/tsconfig.json`
Expected: llm-factory 5 通过；engine 包全绿（原有 + 5）；tsc 干净。

- [ ] **Step 7: build + Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
npm run build --workspace @wenmai/engine
git add packages/engine/src/openai-client.ts packages/engine/src/llm-factory.ts packages/engine/src/index.ts packages/engine/test/llm-factory.test.ts
git commit -m "feat(engine): OpenAiCompatLlmClient + createLlmClient 工厂(可插拔 provider)"
```
（`git -c user.name='Claude' -c user.email='noreply@anthropic.com' commit ...` 如需要。）

---

### Task 2: 接线 worker/CLI + README + 全量校验

**Files:**
- Modify: `apps/worker/src/main.ts`
- Modify: `apps/cli/src/main.ts`
- Modify: `README.md`

- [ ] **Step 1: `apps/worker/src/main.ts`**——把 `@wenmai/engine` 的 import 里的 `AnthropicLlmClient` 换/加为 `createLlmClient`，并把 `new AnthropicLlmClient()` 改为 `createLlmClient()`。
即：import 增加 `createLlmClient`（`AnthropicLlmClient` 可留可删，删更干净——若其它地方没用到就从 import 移除）；构造引擎处 `llm: new AnthropicLlmClient()` → `llm: createLlmClient()`。

- [ ] **Step 2: `apps/cli/src/main.ts`**——同样：import 加 `createLlmClient`，`write` 命令里 `new AnthropicLlmClient()` → `createLlmClient()`（移除不再使用的 `AnthropicLlmClient` import）。

- [ ] **Step 3: tsc（worker + cli）**

Run: `cd /Users/liubaocheng/www/claude_dev/wenmai && npm run build --workspace @wenmai/engine && npx tsc --noEmit -p apps/worker/tsconfig.json && npx tsc --noEmit -p apps/cli/tsconfig.json`
Expected: 干净（若 `AnthropicLlmClient` 变成未使用 import 导致告警/错误，删掉该 import）。

- [ ] **Step 4: 改 `README.md` 的环境变量表**——新增 provider 段。在配置表附近加：

```markdown
### 换模型 / 换 provider

默认用 Claude（`WENMAI_PROVIDER=anthropic`）。Anthropic 在部分地区被限制（403 `Request not allowed`）时，可切到任意 **OpenAI 兼容** provider（DeepSeek/Kimi/Qwen/本地等）：

| 变量 | 说明 |
|---|---|
| `WENMAI_PROVIDER` | `anthropic`（默认）｜ `openai` ｜ `deepseek` |
| `WENMAI_OPENAI_BASE_URL` | OpenAI 兼容端点，默认 `https://api.deepseek.com` |
| `WENMAI_OPENAI_API_KEY` | 该 provider 的 key |
| `WENMAI_MODEL` | 模型名（DeepSeek 用 `deepseek-chat`；Claude 用 `claude-opus-4-8`） |
| `WENMAI_SUMMARY_MODEL` | 摘要模型（缺省=主模型） |

DeepSeek 示例：
```bash
export WENMAI_PROVIDER=deepseek
export WENMAI_OPENAI_API_KEY=sk-...        # DeepSeek 平台的 key
export WENMAI_MODEL=deepseek-chat
bash scripts/run-all.sh
```
（切到 DeepSeek 后不再需要 `ANTHROPIC_API_KEY`；worker 启动只要求当前 provider 的 key。）
```

- [ ] **Step 5: 全量校验**

Run:
```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
npm test
for p in core rag engine feishu; do npx tsc --noEmit -p packages/$p/tsconfig.json; done
for a in cli worker feishu-bridge; do npx tsc --noEmit -p apps/$a/tsconfig.json; done
for w in core rag engine feishu cli worker feishu-bridge web; do npm run build --workspace @wenmai/$w >/dev/null 2>&1 && echo "ok $w" || echo "FAIL $w"; done
```
Expected: 测试 101 绿（P7 的 96 + 工厂 5）；七后端包 tsc 干净；八包 build 全绿。

- [ ] **Step 6: 冒烟——DeepSeek provider 下 worker 能启动（用占位 key，只验证启动不崩、provider 选择生效）**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
WENMAI_PROVIDER=deepseek WENMAI_OPENAI_API_KEY=sk-dummy WENMAI_DATA=/tmp/wm-ds WENMAI_PORT=4324 npx tsx apps/worker/src/main.ts >/tmp/wm-ds.log 2>&1 &
WPID=$!; sleep 2; echo "worker 起来了吗:"; tail -2 /tmp/wm-ds.log; kill $WPID 2>/dev/null; wait $WPID 2>/dev/null; rm -rf /tmp/wm-ds /tmp/wm-ds.log
```
Expected: 打印「wenmai worker 已启动」——证明 DeepSeek provider 下 worker 正常启动（不再需要 ANTHROPIC_API_KEY）。

- [ ] **Step 7: Commit**

```bash
cd /Users/liubaocheng/www/claude_dev/wenmai
git add apps/worker/src/main.ts apps/cli/src/main.ts README.md
git commit -m "feat(worker,cli): 接入 createLlmClient 工厂 + README provider 说明"
```

---

## 验收标准
- `npm test` 101 绿（新增工厂 5）；七后端包 tsc 干净；八包 build 全绿。
- `WENMAI_PROVIDER=deepseek WENMAI_OPENAI_API_KEY=... WENMAI_MODEL=deepseek-chat` → worker/CLI 用 DeepSeek 写作，无需 Anthropic key。
- 默认（不设 `WENMAI_PROVIDER`）仍走 Claude，行为不变。
- 引擎逻辑零改（只加实现 + 工厂 + 换构造点）。

## 说明
- 非流式实现对场景级输出足够；超长输出的流式可后续增强。
- DeepSeek 官方端点 `https://api.deepseek.com`，模型 `deepseek-chat` / `deepseek-reasoner`；任何 OpenAI 兼容端点（含本地 Ollama 的 `/v1`）改 `WENMAI_OPENAI_BASE_URL` 即可。
