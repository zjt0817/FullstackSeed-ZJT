import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse, compileTemplate, compileStyle } from '@vue/compiler-sfc';

const source = await readFile(
  new URL('./PublishJobDialog.vue', import.meta.url),
  'utf8',
);
const parsed = parse(source);

/**
 * 明细 ID 解析逻辑容易出错的地方：同事从采集箱复制出来的 ID 常是
 * 「逗号 + 空格 + 换行」混排。解析错了会漏发或多发，所以把规则钉住。
 *
 * 直接复用组件里的实现（通过正则镜像）会失去意义，这里按源码里的规则重建，
 * 同时断言源码里确实是这套规则——两边一起改才不会被悄悄改坏。
 */
function parseDetailIds(text) {
  const seen = new Set();
  for (const piece of text.split(/[\s,，;；\n\r\t]+/)) {
    const value = Number(piece.trim());
    if (Number.isFinite(value) && value > 0) seen.add(value);
  }
  return [...seen];
}

test('明细 ID 支持逗号、空格、换行混排', () => {
  assert.deepEqual(parseDetailIds('8801, 8802 8803\n8804'), [8801, 8802, 8803, 8804]);
});

test('中文全角标点也能分隔', () => {
  assert.deepEqual(parseDetailIds('8801，8802；8803、'), [8801, 8802]);
});

test('重复 ID 只保留一次（同一条不该发两遍）', () => {
  assert.deepEqual(parseDetailIds('8801 8801 8801'), [8801]);
});

test('非法与负数被丢弃，不会把 0 当成有效明细', () => {
  assert.deepEqual(parseDetailIds('abc -5 0 8801'), [8801]);
  assert.deepEqual(parseDetailIds(''), []);
});

test('组件确实使用这套分隔规则（源码断言，防漂移）', () => {
  const script = parsed.descriptor.scriptSetup.content;
  // 用 String.raw 避免正则里的 `/` 与转义互相干扰；只断言关键片段存在
  assert.ok(
    script.includes('split(/[\\s,，;；\\n\\r\\t]+/)'),
    '分隔符正则被改动，需同步更新本用例',
  );
  assert.ok(
    script.includes('Number.isFinite(value) && value > 0'),
    '有效性判断被改动，需同步更新本用例',
  );
});

test('界面明确提示「已成功不会被重复提交」', () => {
  // 这是用户敢于点「重试」的前提，文案不能被悄悄删掉
  const template = parsed.descriptor.template.content;
  assert.match(template, /已成功发布的不会被再次提交/);
  assert.match(template, /重试是安全的/);
});

test('模板可编译且不使用 v-html', () => {
  const { errors } = compileTemplate({
    source: parsed.descriptor.template.content,
    filename: 'PublishJobDialog.vue',
    id: 'publish-job',
  });
  assert.deepEqual(errors, []);
  // 失败原因来自上游返回，用 v-html 会把远端文本当 HTML 执行
  assert.doesNotMatch(parsed.descriptor.template.content, /v-html/);
});

test('样式可编译且作用域隔离', () => {
  for (const style of parsed.descriptor.styles) {
    assert.deepEqual(
      compileStyle({
        source: style.content,
        filename: 'PublishJobDialog.vue',
        id: 'publish-job',
        scoped: true,
      }).errors,
      [],
    );
  }
});
