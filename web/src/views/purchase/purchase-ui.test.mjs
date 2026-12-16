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
