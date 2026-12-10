import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse, compileTemplate } from '@vue/compiler-sfc';

const source = await readFile(new URL('./AiTemplatePanel.vue', import.meta.url), 'utf8');
const parsed = parse(source);
const template = parsed.descriptor.template.content;
const script = parsed.descriptor.scriptSetup.content;

test('公式价提供算法切换（否则 markup 模板里改利润/系数无效）', () => {
  assert.match(template, /active\.pricing\.formulaMode/);
  assert.match(template, /label="成本加成" value="markup"/);
  assert.match(template, /label="固定利润\(旧\)" value="fixedProfit"/);
});

test('markup 与 fixedProfit 各自显示对应参数', () => {
  assert.match(template, /active\.pricing\.markup/);
  assert.match(template, /加成率/);
  assert.match(template, /旧算法毛利恒等于利润，与采集价无关/);
});

test('公式说明跟随算法，而不是写死旧文案', () => {
  assert.match(script, /const formulaHint = computed/);
  assert.match(template, /\{\{ formulaHint \}\}/);
  assert.doesNotMatch(
    template,
    /最终价 =（采集价 \+ 利润 \+ 头程 \+ 汇率）÷ 系数 · 采集价/,
    '旧文案已写死，markup 模板会误导用户',
  );
});

test('模板可编译', () => {
  const { errors } = compileTemplate({
    source: template,
    filename: 'AiTemplatePanel.vue',
    id: 'template-panel',
  });
  assert.deepEqual(errors, []);
});
