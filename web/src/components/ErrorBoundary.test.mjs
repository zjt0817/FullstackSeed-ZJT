import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as vue from 'vue';
import { parse, compileTemplate, compileStyle } from '@vue/compiler-sfc';
import ts from 'typescript';

const source = await readFile(
  new URL('./ErrorBoundary.vue', import.meta.url),
  'utf8',
);
const parsed = parse(source);

/**
 * 把 <script setup> 转成可执行模块。
 *
 * 只导出测试需要的几个名字：捕获逻辑全部在 onErrorCaptured 里，
 * 这里通过替身记录回调、手动触发来验证行为，不需要真实挂载组件。
 */
function harness() {
  const exports = {};
  const captured = [];
  const logs = [];
  const scope = vue.effectScope();
  const script =
    parsed.descriptor.scriptSetup.content +
    '\nexport { error, details, reference, reset };';
  scope.run(() =>
    new Function(
      'require',
      'exports',
      'defineProps',
      'withDefaults',
      ts.transpileModule(script, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      }).outputText,
    )(
      (name) => {
        if (name === 'vue')
          return {
            ...vue,
            // 记录注册的捕获回调，稍后手动调用，模拟子树抛错
            onErrorCaptured: (handler) => captured.push(handler),
          };
        return {};
      },
      exports,
      () => ({ showDetails: false }),
      // withDefaults 是 <script setup> 的编译期宏，运行时需要等价替身：
      // 把默认值合并进 props 即可。
      (props, defaults) => ({ ...defaults, ...props }),
    ),
  );
  // 拦截 console.error，验证错误确实被记录且带编号
  const originalError = console.error;
  console.error = (...args) => logs.push(args.join(' '));
  return {
    ...exports,
    captured,
    logs,
    restore: () => {
      console.error = originalError;
      scope.stop();
    },
  };
}

test('捕获子树错误后展示提示，并阻止继续向上冒泡', () => {
  const h = harness();
  try {
    assert.equal(h.captured.length, 1, '应注册一个 onErrorCaptured');
    const thrown = new Error('render failed');
    // 返回值 false 表示「已处理，不要再向上冒泡」——否则整页会被卸载
    const result = h.captured[0](thrown);
    assert.equal(result, false);
    assert.equal(h.error.value, thrown);
    assert.ok(h.reference.value, '应生成可回报的编号');
  } finally {
    h.restore();
  }
});

test('非 Error 抛出物也能被包成 Error，不会二次崩溃', () => {
  const h = harness();
  try {
    h.captured[0]('字符串异常');
    assert.ok(h.error.value instanceof Error);
    assert.equal(h.error.value.message, '字符串异常');
  } finally {
    h.restore();
  }
});

test('错误日志带编号，用户报的编号能对应到日志', () => {
  const h = harness();
  try {
    h.captured[0](new Error('boom'));
    const ref = h.reference.value;
    assert.ok(
      h.logs.some((line) => line.includes(ref)),
      '日志里应出现同样的编号',
    );
  } finally {
    h.restore();
  }
});

test('重试会清空错误状态，让插槽重新渲染', () => {
  const h = harness();
  try {
    h.captured[0](new Error('boom'));
    assert.ok(h.error.value);
    h.reset();
    assert.equal(h.error.value, null);
    assert.equal(h.details.value, '');
    assert.equal(h.reference.value, '');
  } finally {
    h.restore();
  }
});

test('showDetails 关闭时不把堆栈渲染到页面上', () => {
  const h = harness();
  try {
    const error = new Error('boom');
    error.stack = 'SENSITIVE_STACK_TRACE';
    h.captured[0](error);
    // props.showDetails 在 harness 里是 false，details 应保持空
    assert.equal(h.details.value, '');
  } finally {
    h.restore();
  }
});

test('模板可编译且错误提示用纯文本插值，不执行 HTML', () => {
  const { errors } = compileTemplate({
    source: parsed.descriptor.template.content,
    filename: 'ErrorBoundary.vue',
    id: 'error-boundary',
  });
  assert.deepEqual(errors, []);
  // 错误信息只允许文本插值；用 v-html 会把后端/组件返回的内容当 HTML 执行
  assert.doesNotMatch(parsed.descriptor.template.content, /v-html/);
  assert.match(parsed.descriptor.template.content, /\{\{ reference \}\}/);
});

test('样式可编译且作用域隔离', () => {
  for (const style of parsed.descriptor.styles) {
    assert.deepEqual(
      compileStyle({
        source: style.content,
        filename: 'ErrorBoundary.vue',
        id: 'error-boundary',
        scoped: true,
      }).errors,
      [],
    );
  }
});
