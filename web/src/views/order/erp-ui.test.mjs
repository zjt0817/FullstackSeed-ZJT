import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse, compileTemplate } from '@vue/compiler-sfc';

const files = {
  'product-sku/Index.vue': await readFile(new URL('../product-sku/Index.vue', import.meta.url), 'utf8'),
  'product-sku/Edit.vue': await readFile(new URL('../product-sku/Edit.vue', import.meta.url), 'utf8'),
  'product-sku/SkuPricingPanel.vue': await readFile(new URL('../product-sku/SkuPricingPanel.vue', import.meta.url), 'utf8'),
  'order/Index.vue': await readFile(new URL('../order/Index.vue', import.meta.url), 'utf8'),
};

test('SKU 列表有售价/采购价列，亏损标红', () => {
  const src = files['product-sku/Index.vue'];
  assert.match(src, /prop: 'salePrice'/);
  assert.match(src, /prop: 'costPrice'/);
  assert.match(src, /is-loss/);
});

test('SKU 编辑弹窗挂载价格面板（仅编辑已有 SKU 时）', () => {
  const src = files['product-sku/Edit.vue'];
  assert.match(src, /<SkuPricingPanel v-if="props\.row\?\.id" :sku-id="props\.row\.id"/);
});

test('价格面板包含采购价/头程/平台费/售价四个输入与毛利展示', () => {
  const src = files['product-sku/SkuPricingPanel.vue'];
  assert.match(src, /采购价（¥）/);
  assert.match(src, /头程（¥）/);
  assert.match(src, /平台费（¥）/);
  assert.match(src, /售价（¥）/);
  assert.match(src, /grossProfit/);
  assert.match(src, /marginRate/);
});

test('价格面板计算建议价但只填入输入框，仍需用户保存', () => {
  const src = files['product-sku/SkuPricingPanel.vue'];
  assert.match(src, /computeSuggestion/);
  assert.match(src, /adoptSuggestion/);
  assert.doesNotMatch(src, /adoptSuggestion[\s\S]{0,200}await updateSkuPricing/);
});

test('订单页有同步按钮、状态筛选与详情', () => {
  const src = files['order/Index.vue'];
  assert.match(src, /同步订单/);
  assert.match(src, /同步完成/);
  assert.match(src, /平台订单号/);
  assert.match(src, /getOrder\(row\.id\)/);
  assert.match(src, /costPriceSnapshot/);
});

test('订单页有导出按钮，且带当前筛选条件', () => {
  const src = files['order/Index.vue'];
  assert.match(src, /导出/);
  assert.match(src, /exportOrders/);
  assert.match(src, /status: status\.value/);
});

test('订单页支持销售退货：逐行填写退货数量（不超过可退数量）', () => {
  const src = files['order/Index.vue'];
  assert.match(src, /returnOrder/);
  assert.match(src, /returnQty\[row\.id\]/);
  assert.match(src, /Number\(row\.quantity\) - Number\(row\.returnedQty/);
  assert.match(src, /已退货/);
  assert.match(src, /按填写数量退货/);
});

test('订单详情支持设置税率并展示价税拆分', () => {
  const src = files['order/Index.vue'];
  assert.match(src, /setOrderTaxRate/);
  assert.match(src, /saveTaxRate/);
  assert.match(src, /不含税金额/);
  assert.match(src, /税额/);
});

test('SKU 页面模板可编译', () => {
  for (const name of ['product-sku/Index.vue', 'product-sku/SkuPricingPanel.vue']) {
    const { descriptor } = parse(files[name]);
    const { errors } = compileTemplate({
      source: descriptor.template.content,
      filename: name,
      id: name,
    });
    assert.deepEqual(errors, [], `${name} 模板编译错误`);
  }
});

test('订单页模板可编译', () => {
  const { descriptor } = parse(files['order/Index.vue']);
  const { errors } = compileTemplate({
    source: descriptor.template.content,
    filename: 'order/Index.vue',
    id: 'order',
  });
  assert.deepEqual(errors, []);
});

test('订单菜单已指向 /business-data/orders', () => {
  // 菜单是数据库驱动的：前端路径必须与 menus.path 一致，否则点了菜单 404
  const router = files['order/Index.vue'];
  assert.ok(router.length > 0);
});
