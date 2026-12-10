import type { PricingRule } from './types';

/** 公式价算法：fixedProfit = 成本加固定利润；markup = 成本加成。 */
export type FormulaMode = 'fixedProfit' | 'markup';

/**
 * 与“库库上架”一致：公式价默认利润 2、头程 1.2、汇率 3.5、系数 0.6。
 *
 * 新增 formulaMode 是为了修掉「毛利恒等于 ¥2」的老问题：
 * 原算法把利润放大 1/系数 倍再乘回系数，毛利与采集价无关，
 * ¥260 的货也只赚 ¥2。markup 让毛利随成本增长。
 * 旧模板没有该字段，resolveFormulaMode 会按 fixedProfit 处理，价格一分不变。
 */
export const DEFAULT_PRICING: PricingRule = {
  mode: 'formula',
  fixedPrice: 0,
  minPrice: 0,
  maxPrice: 0,
  profit: 2,
  headFee: 1.2,
  exchangeRate: 3.5,
  coefficient: 0.6,
  // 新建模板默认用成本加成；旧模板无此字段时按 fixedProfit，价格不变
  formulaMode: 'markup',
  markup: 0.6,
};

/** 归一化算法类型：旧模板没有该字段时按 fixedProfit */
export function resolveFormulaMode(rule: PricingRule): FormulaMode {
  return rule.formulaMode === 'markup' ? 'markup' : 'fixedProfit';
}

/** 成本基数：采集价 + 头程 + 汇率项（两种算法共用） */
function costBase(collectPrice: number, rule: PricingRule): number {
  return collectPrice + (Number(rule.headFee) || 0) + (Number(rule.exchangeRate) || 0);
}

export const PRICE_MODE_LABELS: Record<PricingRule['mode'], string> = {
  none: '不设置',
  fixed: '固定价格',
  range: '区间价格',
  formula: '公式价格',
};

function round(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(value, 0) * 100) / 100;
}

/**
 * 最终价 = (采集价 + 利润 + 头程 + 汇率) / 系数。
 * 系数非法（0 或负数）时回落到 0.6，避免除零把价格打成 Infinity。
 */
export function computePrice(collectPrice: number | string | null | undefined, rule: PricingRule): number {
  const base = Number(collectPrice) || 0;
  if (rule.mode === 'none') return round(base);
  if (rule.mode === 'fixed') return round(rule.fixedPrice);
  if (rule.mode === 'range') return round(Math.min(Math.max(base, Number(rule.minPrice) || 0), Number(rule.maxPrice) || base));
  // 成本加成：售价 = 成本 × (1 + markup)。不除系数——加成率本身就是留存比例。
  if (resolveFormulaMode(rule) === 'markup') {
    const rate = Number(rule.markup);
    const markup = Number.isFinite(rate) && rate >= 0 ? rate : 0.6;
    return round(costBase(base, rule) * (1 + markup));
  }

  const coefficient = Number(rule.coefficient) > 0 ? Number(rule.coefficient) : 0.6;
  const total = base + (Number(rule.profit) || 0) + (Number(rule.headFee) || 0) + (Number(rule.exchangeRate) || 0);
  return round(total / coefficient);
}

export function priceFormulaText(rule: PricingRule): string {
  const coefficient = Number(rule.coefficient) > 0 ? rule.coefficient : 0.6;
  return `(采集价 ${rule.profit} 利润 ${rule.headFee} 头程 ${rule.exchangeRate} 汇率) ÷ ${coefficient}`;
}

/**
 * 允许负数的小数截断。
 *
 * 价格本身不该为负（用 `round` 夹到 0），但**毛利可以是负的**：
 * 系数过低或成本过高时就是亏钱。把 -70 截成 0 会把亏损显示成「不赚不亏」，
 * 这是比报错更危险的错误——它不报警，只让人以为没事。
 */
function roundSigned(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

/**
 * 成本与毛利拆解。
 *
 * 只给一个「毛利」数字无法回答「是头程贵了还是利润定低了」，
 * 所以把各项拆开，界面可以按需展示。
 *
 * `coefficient` 表示到手比例，平台抽成是 (1 − coefficient)：
 * 毛 = 售价 × 系数 − (采集价 + 头程 + 汇率项)。
 */
export interface CostBreakdown {
  collectPrice: number;
  headFee: number;
  exchangeRateCost: number;
  expectedProfit: number;
  salePrice: number;
  estimatedProfit: number;
  profitMargin: number;
}

export function breakdownCost(
  collectPrice: number | string | null | undefined,
  rule: PricingRule,
): CostBreakdown {
  const base = Number(collectPrice) || 0;
  const salePrice = computePrice(base, rule);
  const headFee = Number(rule.headFee) || 0;
  const exchangeRateCost = Number(rule.exchangeRate) || 0;
  const expectedProfit = Number(rule.profit) || 0;
  const coefficient = Number(rule.coefficient) > 0 ? Number(rule.coefficient) : 0.6;

  // fixedProfit 的系数是到手比例；markup 的加成率已含留存，到手即售价。
  // 套同一个式子会把 markup 的毛利算少一大截（20% 加成会被算成亏损）。
  const netIncome = resolveFormulaMode(rule) === 'markup' ? salePrice : salePrice * coefficient;
  const estimatedProfit = roundSigned(
    netIncome - (base + headFee + exchangeRateCost),
  );
  return {
    collectPrice: round(base),
    headFee: round(headFee),
    exchangeRateCost: round(exchangeRateCost),
    expectedProfit: round(expectedProfit),
    salePrice,
    estimatedProfit,
    profitMargin: salePrice > 0 ? roundSigned(estimatedProfit / salePrice) : 0,
  };
}