/**
 * 定价规则（服务端权威副本）。
 *
 * 与 `web/src/views/sourcing/miaoshou/pricing.ts` 必须保持逐字节等价：
 * 前端负责即时预览与填表，服务端负责落库与报表。
 * 两边只要有一点点不一致，就会出现「页面显示 207.87、库里存 199.5」这类
 * 最难排查的问题——用户看到的价格和实际提交给平台的价格不同。
 *
 * 一致性由 `pricing.spec.ts` 里的固定测试向量保证：
 * 改任何一边都要让另一边的用例一起过。
 */

export type PricingMode = 'none' | 'fixed' | 'range' | 'formula';

export interface PricingRule {
  mode: PricingMode;
  fixedPrice: number;
  minPrice: number;
  maxPrice: number;
  /** 公式价：利润（元） */
  profit: number;
  /** 公式价：头程（元） */
  headFee: number;
  /** 公式价：汇率相关成本（元） */
  exchangeRate: number;
  /** 公式价：到手系数 */
  coefficient: number;
}

/** 与「库座上架」一致：默认利润 2、头程 1.2、汇率项 3.5、系数 0.6 */
export const DEFAULT_PRICING: PricingRule = {
  mode: 'formula',
  fixedPrice: 0,
  minPrice: 0,
  maxPrice: 0,
  profit: 2,
  headFee: 1.2,
  exchangeRate: 3.5,
  coefficient: 0.6,
};

function round(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(value, 0) * 100) / 100;
}

/**
 * 允许负数的小数截断。
 *
 * 价格本身不该为负（用 `round` 把负数夹到 0），但**毛利可以是负的**：
 * 系数过低或成本过高时就是亏钱，把 -70 截成 0 会把亏损显示成「不赚不亏」，
 * 这是比报错更危险的错误——它不会报警，只会让人以为没事。
 */
function roundSigned(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

/**
 * 最终价 = (采集价 + 利润 + 头程 + 汇率项) / 系数。
 *
 * 系数非法（<=0）时回落到 0.6，避免除零把价格打成 Infinity。
 */
export function computePrice(
  collectPrice: number | string | null | undefined,
  rule: PricingRule,
): number {
  const base = Number(collectPrice) || 0;
  if (rule.mode === 'none') return round(base);
  if (rule.mode === 'fixed') return round(rule.fixedPrice);
  if (rule.mode === 'range')
    return round(
      Math.min(
        Math.max(base, Number(rule.minPrice) || 0),
        Number(rule.maxPrice) || base,
      ),
    );
  const coefficient = Number(rule.coefficient) > 0 ? Number(rule.coefficient) : 0.6;
  const total =
    base +
    (Number(rule.profit) || 0) +
    (Number(rule.headFee) || 0) +
    (Number(rule.exchangeRate) || 0);
  return round(total / coefficient);
}

/**
 * 毛利核算。
 *
 * 售价由 `computePrice` 得出，成本项拆开返回，方便报表按项分析：
 * 只给一个「毛利」数字无法回答「是头程贵了还是利润定低了」。
 *
 * 注意 `estimatedProfit` 与定价规则里的 `profit` 是两个概念：
 * 后者是「期望加价」，前者是「按实际售价倒推的真实毛利」。两者不等是常态，
 * 因为系数（平台抽成）会吃掉一部分。
 */
export interface CostBreakdown {
  /** 采集价（人民币） */
  collectPrice: number;
  /** 头程费用（人民币） */
  headFee: number;
  /** 汇率相关成本（人民币） */
  exchangeRateCost: number;
  /** 定价规则里的期望加价 */
  expectedProfit: number;
  /** 最终售价（人民币） */
  salePrice: number;
  /** 真实毛利 = 售价 × 系数 − (采集价 + 头程 + 汇率项) */
  estimatedProfit: number;
  /** 毛利率 = 真实毛利 / 售价；售价为 0 时返回 0 */
  profitMargin: number;
}

/**
 * 按规则拆解成本与毛利。
 *
 * `coefficient` 表示「到手比例」：平台抽成 (1 − coefficient)。
 * 所以真实到手 = 售价 × 系数，减去三项成本就是毛利。
 */
export function breakdownCost(
  collectPrice: number | string | null | undefined,
  rule: PricingRule,
): CostBreakdown {
  const base = Number(collectPrice) || 0;
  const salePrice = computePrice(base, rule);
  const headFee = Number(rule.headFee) || 0;
  const exchangeRateCost = Number(rule.exchangeRate) || 0;
  const expectedProfit = Number(rule.profit) || 0;
  const coefficient =
    Number(rule.coefficient) > 0 ? Number(rule.coefficient) : 0.6;

  const netIncome = salePrice * coefficient;
  const totalCost = base + headFee + exchangeRateCost;
  const estimatedProfit = roundSigned(netIncome - totalCost);
  const profitMargin = salePrice > 0 ? roundSigned(estimatedProfit / salePrice) : 0;

  return {
    collectPrice: round(base),
    headFee: round(headFee),
    exchangeRateCost: round(exchangeRateCost),
    expectedProfit: round(expectedProfit),
    salePrice,
    estimatedProfit,
    profitMargin,
  };
}
