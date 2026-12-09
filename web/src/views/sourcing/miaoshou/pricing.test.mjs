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

test('毛利 = 售价×系数 − (采集价+头程+汇率项)', () => {
  const cost = pricing.breakdownCost(100, RULE);
  const expected = cost.salePrice * RULE.coefficient - (100 + RULE.headFee + RULE.exchangeRate);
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
