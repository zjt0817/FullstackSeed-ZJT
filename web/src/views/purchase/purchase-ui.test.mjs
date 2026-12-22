import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse, compileTemplate } from '@vue/compiler-sfc';

const suppliers = await readFile(new URL('./Suppliers.vue', import.meta.url), 'utf8');
const orders = await readFile(new URL('./PurchaseOrders.vue', import.meta.url), 'utf8');

test('供应商页有新增/编辑/删除入口', () => {
  assert.match(suppliers, /openCreate/);
  assert.match(suppliers, /openEdit/);
  assert.match(suppliers, /createSupplier/);
  assert.match(suppliers, /updateSupplier/);
  assert.match(suppliers, /deleteSupplier/);
});

test('供应商表单含名称/联系人/评级/账期', () => {
  assert.match(suppliers, /供应商名称|form\.name/);
  assert.match(suppliers, /联系人/);
  assert.match(suppliers, /评级/);
  assert.match(suppliers, /账期/);
});

test('供应商页有从 1688 采集导入入口与候选确认流程', () => {
  assert.match(suppliers, /从 1688 采集导入/);
  assert.match(suppliers, /getSupplierCandidates/);
  assert.match(suppliers, /importSupplierCandidates/);
  assert.match(suppliers, /已存在的会跳过/);
});

test('导入候选列表勾选后可导入，已存在的不可选', () => {
  assert.match(suppliers, /selectedCandidates/);
  assert.match(suppliers, /type="selection"/);
  assert.match(suppliers, /alreadyExists/);
  assert.match(suppliers, /导入选中/);
  // 已存在的候选禁用勾选，避免重复建档
  assert.match(suppliers, /selectable=.*alreadyExists/);
});

test('低置信度候选默认不勾选并提示人工确认', () => {
  assert.match(suppliers, /confidence === 'high'/);
  assert.match(suppliers, /toggleRowSelection/);
  assert.match(suppliers, /待确认/);
  assert.match(suppliers, /请核对后再勾选/);
});

test('采购单页有新建、下单、入库、取消操作', () => {
  assert.match(orders, /createPurchaseOrder/);
  assert.match(orders, /markPurchaseOrdered/);
  assert.match(orders, /receivePurchaseOrder/);
  assert.match(orders, /cancelPurchaseOrder/);
  assert.match(orders, /新建采购单/);
});

test('采购入库支持分批：逐行填写本次入库数量，且不超过剩余', () => {
  assert.match(orders, /receiveQty\[row\.id\]/);
  assert.match(orders, /Number\(row\.quantity\) - Number\(row\.receivedQty\)/);
  assert.match(orders, /receivePartial/);
  assert.match(orders, /receiveAll/);
});

test('采购单支持退货：逐行填写退货数量（不超过已入库未退数量）', () => {
  assert.match(orders, /returnPurchaseOrder/);
  assert.match(orders, /returnQty\[row\.id\]/);
  assert.match(orders, /Number\(row\.receivedQty\) - Number\(row\.returnedQty/);
  assert.match(orders, /已退货/);
  assert.match(orders, /按填写数量退货/);
});

test('采购单支持税率设置（新建与详情）', () => {
  assert.match(orders, /setPurchaseOrderTaxRate/);
  assert.match(orders, /createForm\.taxRate/);
  assert.match(orders, /detailTaxRate/);
  assert.match(orders, /saveTaxRate/);
});

test('状态机在界面上有对应标签（草稿/已下单/已入库/已取消）', () => {
  for (const label of ['草稿', '已下单', '已入库', '已取消']) {
    assert.match(orders, new RegExp(label));
  }
});

test('两个页面模板可编译', () => {
  for (const [name, src] of [['Suppliers.vue', suppliers], ['PurchaseOrders.vue', orders]]) {
    const { descriptor } = parse(src);
    const { errors } = compileTemplate({
      source: descriptor.template.content,
      filename: name,
      id: name,
    });
    assert.deepEqual(errors, [], `${name} 模板编译错误`);
  }
});
