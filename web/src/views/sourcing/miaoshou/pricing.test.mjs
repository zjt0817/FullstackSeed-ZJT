import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

/**
 * 前端 pricing.ts 的毛利实现。
 *
 * 服务端的同名实现已由 server 侧用例与之逐条比对；
 * 这里补的是「前端自己的边界」：展示层最容易踩的坑是
 * 把缺失采集价当成 0 算，从而给出一个看起来很美的假毛利。
 */
const source = await readFile(new URL('./pricing.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
});
const pricing = {};
new Function('exports', outputText)(pricing);

const RULE = pricing.DEFAULT_PRICING;

/**
 * 旧算法（fixedProfit）的规则。
 *
 * 显式构造而不是用 DEFAULT_PRICING：默认值会在「新建模板用什么算法」
 * 这类决策里变（已从 fixedProfit 改成 markup），
 * 依赖默认值会让验旧算法的用例随默认值漂移而失效。
 */
const FIXED_PROFIT_RULE = { ...RULE, formulaMode: 'fixedProfit' };

test('毛利 = 售价×系数 − (采集价+头程+汇率项)（fixedProfit）', () => {
  const cost = pricing.breakdownCost(100, FIXED_PROFIT_RULE);
  const expected =
    cost.salePrice * FIXED_PROFIT_RULE.coefficient -
    (100 + FIXED_PROFIT_RULE.headFee + FIXED_PROFIT_RULE.exchangeRate);
  assert.ok(Math.abs(cost.estimatedProfit - expected) < 0.02);
});

test('亏损时毛利为负，不会被截成 0', () => {
  // 售价 100、系数 0.3 → 到手 30；成本 100 → 亏 70
  const cost = pricing.breakdownCost(100, {
    mode: 'fixed',
    fixedPrice: 100,
    minPrice: 0,
    maxPrice: 0,
    profit: 0,
    headFee: 0,
    exchangeRate: 0,
    coefficient: 0.3,
  });
  assert.equal(cost.estimatedProfit, -70);
  assert.ok(cost.profitMargin < 0);
});

test('售价为 0 时毛利率是 0 而不是 NaN/Infinity', () => {
  const cost = pricing.breakdownCost(0, {
    mode: 'fixed',
    fixedPrice: 0,
    minPrice: 0,
    maxPrice: 0,
    profit: 0,
    headFee: 0,
    exchangeRate: 0,
    coefficient: 0.6,
  });
  assert.equal(cost.profitMargin, 0);
  assert.ok(Number.isFinite(cost.profitMargin));
});

test('成本项被拆开返回（只给一个毛利数字无法定位是哪项贵了）', () => {
  const cost = pricing.breakdownCost(88, RULE);
  for (const key of [
    'collectPrice',
    'headFee',
    'exchangeRateCost',
    'expectedProfit',
    'salePrice',
    'estimatedProfit',
    'profitMargin',
  ]) {
    assert.ok(key in cost, `缺少字段 ${key}`);
  }
  assert.equal(cost.collectPrice, 88);
  assert.equal(cost.headFee, RULE.headFee);
});

test('空采集价按 0 处理，不产生 NaN', () => {
  const cost = pricing.breakdownCost(null, RULE);
  assert.equal(cost.collectPrice, 0);
  assert.ok(Number.isFinite(cost.estimatedProfit));
});

test('markup 模式下毛利随采集价增长（修掉「永远赚 ¥2」的老毛病）', () => {
  const markupRule = { ...RULE, formulaMode: 'markup', markup: 0.6 };
  const low = pricing.breakdownCost(15.75, markupRule);
  const high = pricing.breakdownCost(260, markupRule);

  assert.ok(low.estimatedProfit > 5, '低价品也该有几元毛利');
  assert.ok(high.estimatedProfit > 100, '高价品毛利应随成本放大');
  assert.ok(high.estimatedProfit > low.estimatedProfit * 10);
});

test('markup 模式不乘系数：到手就是售价', () => {
  const markupRule = { ...RULE, formulaMode: 'markup', markup: 0.6 };
  const cost = pricing.breakdownCost(100, markupRule);
  const total = 100 + RULE.headFee + RULE.exchangeRate;
  // 若误用 fixedProfit 的公式，20% 的加成会被算成亏损
  assert.ok(cost.estimatedProfit > 0);
  assert.ok(Math.abs(cost.estimatedProfit - (cost.salePrice - total)) < 0.02);
});