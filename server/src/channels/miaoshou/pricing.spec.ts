import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import ts from 'typescript';
import {
  DEFAULT_PRICING,
  breakdownCost,
  computePrice,
  type PricingRule,
} from './pricing';

/**
 * 前端 `pricing.ts` 的独立加载副本。
 *
 * 定价公式在前后端各有一份（前端做即时预览、服务端做落库与报表），
 * 这是本项目的既有结构。风险在于两边悄悄漂移：页面显示 207.87、
 * 实际提交 199.5，用户看到的价格和平台收到的价格不同，极难排查。
 *
 * 所以这里把前端实现也加载进来，用同一组输入逐条比对。
 */
async function loadFrontendPricing() {
  // Jest 以 CommonJS 运行，不能用 import.meta.url；按 cwd 与 __dirname 两种基准各试一次。
  // 测试固定从 server/ 目录跑（npm test 的 cwd），所以 ../web 是仓库根的兄弟目录。
  const candidates = [
    join(process.cwd(), '../web/src/views/sourcing/miaoshou/pricing.ts'),
    join(process.cwd(), 'web/src/views/sourcing/miaoshou/pricing.ts'),
    join(__dirname, '../../../../../web/src/views/sourcing/miaoshou/pricing.ts'),
  ];
  let source = '';
  const tried: string[] = [];
  for (const candidate of candidates) {
    tried.push(candidate);
    try {
      source = await readFile(candidate, 'utf8');
      break;
    } catch {
      continue;
    }
  }
  if (!source) {
    throw new Error(`找不到前端 pricing.ts，尝试过：\n${tried.join('\n')}`);
  }
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      // 转成 CommonJS 后用 new Function 执行：Jest 的 VM 不支持动态 import()，
      // 也不允许 data: URL 模块，这是在不改 jest 配置前提下最稳的加载方式。
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const exports: Record<string, unknown> = {};
  new Function('exports', 'module', outputText)(exports, { exports });
  return exports;
}

/** 覆盖四类规则 + 边界输入的固定向量 */
const VECTORS: Array<{ label: string; collect: number; rule: PricingRule }> = [
  {
    label: '默认公式价',
    collect: 118.02,
    rule: DEFAULT_PRICING,
  },
  {
    label: '公式价-零采集价',
    collect: 0,
    rule: DEFAULT_PRICING,
  },
  {
    label: '固定价',
    collect: 88.8,
    rule: {
      mode: 'fixed',
      fixedPrice: 199.9,
      minPrice: 0,
      maxPrice: 0,
      profit: 0,
      headFee: 0,
      exchangeRate: 0,
      coefficient: 0,
    },
  },
  {
    label: '区间价-低于下限',
    collect: 50,
    rule: {
      mode: 'range',
      fixedPrice: 0,
      minPrice: 80,
      maxPrice: 200,
      profit: 0,
      headFee: 0,
      exchangeRate: 0,
      coefficient: 0,
    },
  },
  {
    label: '区间价-高于上限',
    collect: 500,
    rule: {
      mode: 'range',
      fixedPrice: 0,
      minPrice: 80,
      maxPrice: 200,
      profit: 0,
      headFee: 0,
      exchangeRate: 0,
      coefficient: 0,
    },
  },
  {
    label: '不设价',
    collect: 66.6,
    rule: {
      mode: 'none',
      fixedPrice: 0,
      minPrice: 0,
      maxPrice: 0,
      profit: 0,
      headFee: 0,
      exchangeRate: 0,
      coefficient: 0,
    },
  },
  {
    label: '公式价-系数非法回落到 0.6',
    collect: 100,
    rule: {
      mode: 'formula',
      fixedPrice: 0,
      minPrice: 0,
      maxPrice: 0,
      profit: 2,
      headFee: 1.2,
      exchangeRate: 3.5,
      coefficient: 0,
    },
  },
];

describe('computePrice 与前端实现一致', () => {
  it('固定向量逐条对齐（前后端漂移会让用户看到的价格与实际提交不符）', async () => {
    const frontend = await loadFrontendPricing();
    const frontendCompute = frontend.computePrice as (
      price: number,
      rule: PricingRule,
    ) => number;
    for (const vector of VECTORS) {
      const local = computePrice(vector.collect, vector.rule);
      const remote = frontendCompute(vector.collect, vector.rule);
      expect({ label: vector.label, price: local }).toEqual({
        label: vector.label,
        price: remote,
      });
    }
  });

  it('默认定价本身没有漂移', async () => {
    const frontend = await loadFrontendPricing();
    expect(frontend.DEFAULT_PRICING).toEqual(DEFAULT_PRICING);
  });

  it('breakdownCost 与前端一致（毛利算错了不会报错，只会让人少赚钱）', async () => {
    const frontend = await loadFrontendPricing();
    const frontendBreakdown = frontend.breakdownCost as (
      price: number,
      rule: PricingRule,
    ) => Record<string, number>;
    for (const vector of VECTORS) {
      const local = breakdownCost(vector.collect, vector.rule);
      const remote = frontendBreakdown(vector.collect, vector.rule);
      expect({ label: vector.label, ...local }).toEqual({
        label: vector.label,
        ...remote,
      });
    }
  });
});

describe('computePrice 边界', () => {
  it('负采集价按 0 处理，不产生负价格', () => {
    expect(computePrice(-50, DEFAULT_PRICING)).toBeGreaterThanOrEqual(0);
  });

  it('空值与非法字符串按 0 处理', () => {
    expect(computePrice(null, DEFAULT_PRICING)).toBe(
      computePrice(0, DEFAULT_PRICING),
    );
    expect(computePrice('abc', DEFAULT_PRICING)).toBe(
      computePrice(0, DEFAULT_PRICING),
    );
  });

  it('结果保留两位小数', () => {
    const price = computePrice(33.333, DEFAULT_PRICING);
    expect(Math.round(price * 100)).toBe(price * 100);
  });
});

describe('breakdownCost 毛利核算', () => {
  it('拆出的成本项与定价规则一致', () => {
    const result = breakdownCost(100, DEFAULT_PRICING);
    expect(result.collectPrice).toBe(100);
    expect(result.headFee).toBe(1.2);
    expect(result.exchangeRateCost).toBe(3.5);
    expect(result.expectedProfit).toBe(2);
    expect(result.salePrice).toBeCloseTo(177.83, 2);
  });

  it('毛利 = 售价×系数 − 三项成本', () => {
    const result = breakdownCost(100, DEFAULT_PRICING);
    const expected = result.salePrice * 0.6 - (100 + 1.2 + 3.5);
    expect(result.estimatedProfit).toBeCloseTo(expected, 1);
  });

  it('售价为 0 时毛利率返回 0，不产生 NaN', () => {
    const result = breakdownCost(0, {
      mode: 'fixed',
      fixedPrice: 0,
      minPrice: 0,
      maxPrice: 0,
      profit: 0,
      headFee: 0,
      exchangeRate: 0,
      coefficient: 0.6,
    });
    expect(result.salePrice).toBe(0);
    expect(result.profitMargin).toBe(0);
    expect(Number.isNaN(result.profitMargin)).toBe(false);
  });

  it('系数过低导致亏损时，毛利为负数而不是被截成 0', () => {
    // 售价 100，系数 0.3 → 到手 30；成本 100 + 0 + 0 = 100 → 亏 70
    const result = breakdownCost(100, {
      mode: 'fixed',
      fixedPrice: 100,
      minPrice: 0,
      maxPrice: 0,
      profit: 0,
      headFee: 0,
      exchangeRate: 0,
      coefficient: 0.3,
    });
    expect(result.estimatedProfit).toBe(-70);
    expect(result.profitMargin).toBeLessThan(0);
  });
});
