import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse, compileTemplate } from '@vue/compiler-sfc';

const source = await readFile(new URL('./Index.vue', import.meta.url), 'utf8');

test('库存页有入库/出库/安全库存/流水入口', () => {
  assert.match(source, /inboundInventory|openAdjust\('in'\)/);
  assert.match(source, /openAdjust\('out'\)/);
  assert.match(source, /openSafety/);
  assert.match(source, /openMovements/);
});

test('低库存标红（可用量低于安全库存线）', () => {
  assert.match(source, /isLowStock/);
  assert.match(source, /低库存/);
  assert.match(source, /is-low/);
});

test('流水区分正负方向', () => {
  assert.match(source, /delta < 0/);
  assert.match(source, /delta > 0/);
});

test('对账告知差值', () => {
  assert.match(source, /checkReconcile/);
  assert.match(source, /reconcileInventory/);
  assert.match(source, /result\.diff/);
});

test('库存页有导出按钮', () => {
  assert.match(source, /exportInventoryReport/);
  assert.match(source, /导出/);
});

test('库存页模板可编译', () => {
  const { descriptor } = parse(source);
  const { errors } = compileTemplate({
    source: descriptor.template.content,
    filename: 'inventory/Index.vue',
    id: 'inventory',
  });
  assert.deepEqual(errors, []);
});
