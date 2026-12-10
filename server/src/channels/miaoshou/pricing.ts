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

/**
 * 公式价的算法。
 *
 * - `fixedProfit`：原算法，售价 = (采集价 + 利润 + 头程 + 汇率项) ÷ 系数。
 *   **毛利恒等于设定利润，与采集价无关** —— 系数把利润放大后又被乘回，
 *   数学上恰好抵消。¥260 的货也只赚 ¥2，一次退货就吃掉全部利润。
 * - `markup`：成本加成，售价 = (采集价 + 头程 + 汇率项) × (1 + markup)。
 *   毛利随成本增长，低价与高价按同一比例加价。
 *
 * 旧模板没有 `formulaMode` 字段，读出来是 undefined，按 `fixedProfit` 处理，
 * 保证已有 18 个模板的价格一分不变。
 */
export type FormulaMode = 'fixedProfit' | 'markup';

export interface PricingRule {
  mode: PricingMode;
  fixedPrice: number;
  minPrice: number;
  maxPrice: number;
  /** 公式价：利润（元）—— 仅 fixedProfit 使用 */
  profit: number;
  /** 公式价：头程（元） */
  headFee: number;
  /** 公式价：汇率相关成本（元） */
  exchangeRate: number;
  /** 公式价：到手系数 */
  coefficient: number;
  /** 公式价算法；缺省按 fixedProfit（兼容旧模板） */
  formulaMode?: FormulaMode;
  /** 成本加成率（0.6 表示成本 ×1.6）—— 仅 markup 使用 */
  markup?: number;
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
  return (
    collectPrice +
    (Number(rule.headFee) || 0) +
    (Number(rule.exchangeRate) || 0)
  );
}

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
 * 最终价。
 *
 * `fixedProfit`：总价 = (采集价 + 利润 + 头程 + 汇率项) ÷ 系数。
 *   系数非法（<=0）时回落到 0.6，避免除零把价格打成 Infinity。
 *
 * `markup`：总价 = (采集价 + 头程 + 汇率项) × (1 + markup)。
 *   不涉及除系数 —— 加成率本身就是「售价相对成本的比例」。
 *   markup 为负时按 0 处理，避免把价格定到成本以下。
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

  if (resolveFormulaMode(rule) === 'markup') {
    const rate = Number(rule.markup);
    const markup = Number.isFinite(rate) && rate >= 0 ? rate : 0.6;
    return round(costBase(base, rule) * (1 + markup));
  }

  const coefficient = Number(rule.coefficient) > 0 ? Number(rule.coefficient) : 0.6;
  const total = base + (Number(rule.profit) || 0) + (Number(rule.headFee) || 0) + (Number(rule.exchangeRate) || 0);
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
/**
 * 毛利核算。**到手口径随算法变化**，这一点最容易算错：
 *
 * - `fixedProfit`：系数就是到手比例，到手 = 售价 × 系数。
 *   正因为到手被打了折、而定价分母又含系数，毛利恰好恒等于设定利润。
 *
 * - `markup`：加成率已经包含了「要留多少」，到手就是售价本身。
 *   再乘系数会把毛利算少一大截（20% 的加成会被算成亏）。
 *
 * 所以这里按公式模式分别计算，不能套用同一个式子。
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

  const mode = resolveFormulaMode(rule);
  // fixedProfit：平台抽成吃掉 (1 - 系数)；markup：加成率已含留存，到手即售价
  const netIncome =
    mode === 'markup' ? salePrice : salePrice * coefficient;
  const totalCost = costBase(base, rule);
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

/**
 * 从「库里的定价 JSON」还原算法类型。
 *
 * 为什么单独抽一个：读模板时不能用 DEFAULT_PRICING 补全缺失字段。
 * 一旦默认值从 fixedProfit 改成 markup，`{...DEFAULT_PRICING, ...row.pricing}`
 * 会把所有没有该字段的老模板静默升级成新算法 —— 用户什么都没点，
 * 商品价格却变了。这类「读取时改变历史语义」的 bug 极难排查。
 *
 * 规则：只认显式存的 'markup'，其余（含缺失、拼错、null）一律按旧语义。
 */
export function resolveStoredFormulaMode(
  stored: unknown,
): FormulaMode {
  if (!stored || typeof stored !== 'object') return 'fixedProfit';
  return (stored as { formulaMode?: unknown }).formulaMode === 'markup'
    ? 'markup'
    : 'fixedProfit';
}