import type { ChunkType } from './types.js';

/** 把一段文本判成一个类型。可注入，便于将来换成 LLM 分类器。 */
export interface ChunkClassifier {
  classify(text: string): Promise<ChunkType>;
}

const RULES: Array<{ type: ChunkType; keywords: string[] }> = [
  { type: 'character', keywords: ['人物', '性格', '角色设定', '外貌', '身世'] },
  { type: 'worldbuilding', keywords: ['世界观', '设定', '体系', '法则', '地图', '历史', '种族'] },
  { type: 'plot', keywords: ['情节', '桥段', '冲突', '阴谋', '转折', '结局', '揭穿'] },
  { type: 'style', keywords: ['文风', '笔法', '短句', '留白', '风格', '文体'] },
];

/** 关键词规则分类器：确定性、零依赖。命中优先级按 RULES 顺序。 */
export class RuleClassifier implements ChunkClassifier {
  async classify(text: string): Promise<ChunkType> {
    for (const rule of RULES) {
      if (rule.keywords.some((k) => text.includes(k))) return rule.type;
    }
    return 'generic';
  }
}
