export interface GenerateRequest {
  /** 可缓存的稳定前缀（项目圣经：题材/基调/视角 + 输出约束） */
  system: string;
  /** 本场景的具体指令（前情摘要 + 节拍/目标/人物/地点） */
  prompt: string;
  /** 本次生成的最大 token 数，缺省用客户端默认 */
  maxTokens?: number;
}

export interface GenerateResult {
  text: string;
  usage: { inputTokens: number; outputTokens: number };
}

/** 引擎对大模型的唯一依赖面。单测用假实现，生产用 AnthropicLlmClient。 */
export interface LlmClient {
  /** 生成一个场景的正文 */
  generate(req: GenerateRequest): Promise<GenerateResult>;
  /** 把一段正文概括成 1-2 句，用作后续场景的前情摘要 */
  summarize(sceneText: string): Promise<string>;
}
