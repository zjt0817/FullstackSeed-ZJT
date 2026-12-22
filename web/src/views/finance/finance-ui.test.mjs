import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse, compileTemplate } from '@vue/compiler-sfc';

const list = await readFile(new URL('./Index.vue', import.meta.url), 'utf8');
const reports = await readFile(new URL('./Reports.vue', import.meta.url), 'utf8');

test('财务流水页：类型筛选 + 手工登记收付款', () => {
  assert.match(list, /getFinanceEntries/);
  assert.match(list, /createFinanceEntry/);
  assert.match(list, /登记收款\/付款/);
  assert.match(list, /receivable/);
  assert.match(list, /payable/);
  assert.match(list, /actual/);
});

test('财务报表页有四个 tab：毛利 / 对账 / 库存 / 周转滞销', () => {
  assert.match(reports, /毛利报表/);
  assert.match(reports, /对账报表/);
  assert.match(reports, /库存报表/);
  assert.match(reports, /周转 \/ 滞销/);
  assert.match(reports, /getProfitReport/);
  assert.match(reports, /getReconciliationReport/);
  assert.match(reports, /getInventoryReport/);
  assert.match(reports, /getTurnoverReport/);
});

test('周转滞销 tab 可配置积压阈值并只看滞销', () => {
  assert.match(reports, /thresholdDays/);
  assert.match(reports, /slowOnly/);
  assert.match(reports, /积压阈值/);
  assert.match(reports, /只看滞销/);
});

test('周转滞销展示周转评级、滞销占款与占比', () => {
  assert.match(reports, /turnoverLevel/);
  assert.match(reports, /slowMoving/);
  assert.match(reports, /slowStockValue/);
  assert.match(reports, /slowValueRatio/);
  assert.match(reports, /backlogSkuCount/);
});

test('对账报表展示应收余额与应付余额', () => {
  assert.match(reports, /receivableBalance/);
  assert.match(reports, /payableBalance/);
  assert.match(reports, /应收余额/);
  assert.match(reports, /应付余额/);
});

test('毛利报表亏损标红、毛利率按百分比展示', () => {
  assert.match(reports, /is-loss/);
  assert.match(reports, /grossProfit/);
  assert.match(reports, /marginRate \* 100/);
});

test('库存报表有周转天数（无数据时显示破折号而不是 0）', () => {
  assert.match(reports, /turnoverDays \?\? '—'/);
  assert.match(reports, /stockValue/);
});

test('财务报表页有导出按钮（报表与库存各自导出）', () => {
  assert.match(reports, /exportFinanceReports/);
  assert.match(reports, /exportInventoryReport/);
  assert.match(reports, /导出报表/);
  assert.match(reports, /导出库存/);
});

test('毛利报表展示价税拆分：不含税收入与税额列，且有默认税率输入', () => {
  assert.match(reports, /revenueExTax/);
  assert.match(reports, /taxAmount/);
  assert.match(reports, /不含税收入/);
  assert.match(reports, /税额/);
  assert.match(reports, /defaultTaxRate/);
  assert.match(reports, /默认税率/);
});

test('两个页面模板可编译', () => {
  for (const [name, src] of [['finance/Index.vue', list], ['finance/Reports.vue', reports]]) {
    const { descriptor } = parse(src);
    const { errors } = compileTemplate({
      source: descriptor.template.content,
      filename: name,
      id: name,
    });
    assert.deepEqual(errors, [], `${name} 模板编译错误`);
  }
});
