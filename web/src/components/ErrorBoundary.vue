<template>
  <div v-if="error" class="app-error-boundary">
    <div class="app-error-boundary__card">
      <h2 class="app-error-boundary__title">页面出现异常</h2>
      <p class="app-error-boundary__desc">
        当前页面渲染时发生错误，其余功能不受影响。可以先重试；若反复出现，请把下面的编号发给管理员。
      </p>
      <pre v-if="details" class="app-error-boundary__details">{{ details }}</pre>
      <div class="app-error-boundary__actions">
        <el-button @click="reset">重试</el-button>
        <el-button type="primary" @click="reload">刷新页面</el-button>
      </div>
      <p class="app-error-boundary__trace">编号：{{ reference }}</p>
    </div>
  </div>
  <slot v-else />
</template>

<script setup lang="ts">
import { onErrorCaptured, ref } from 'vue';

/**
 * 渲染错误边界。
 *
 * 不加这层，任意组件在渲染期抛错都会让整个 Vue 应用卸载成白屏 ——
 * 用户唯一的选择是刷新，而刷新前看不到任何可用于排查的信息。
 *
 * 这里做三件事：
 * 1. 拦住子树错误，阻止继续向上冒泡（`return false`）；
 * 2. 展示可读提示 + 一个短编号，方便用户回报、也方便在日志里对应；
 * 3. 提供「重试」（清掉错误状态重新渲染）与「刷新」（彻底重置）。
 *
 * 注意：只能捕获渲染/watch 阶段的同步错误；异步 Promise 拒绝要靠
 * main.ts 里的 app.config.errorHandler 兜底。
 */
const props = withDefaults(
  defineProps<{
    /** 出错时显示的调试细节，仅开发环境打开 */
    showDetails?: boolean;
  }>(),
  { showDetails: false },
);

const error = ref<Error | null>(null);
const details = ref('');
const reference = ref('');

/** 短编号：时间戳末 6 位 + 随机 4 位，肉眼可抄，同时段内不重复 */
function makeReference() {
  const time = Date.now().toString().slice(-6);
  const random = Math.random().toString(36).slice(2, 6);
  return `${time}-${random}`;
}

onErrorCaptured((err) => {
  error.value = err instanceof Error ? err : new Error(String(err));
  reference.value = makeReference();
  details.value =
    props.showDetails && error.value.stack ? error.value.stack : '';
  // 打一条带编号的日志：用户报编号时能直接在控制台/日志里定位
  console.error(`[render-error ${reference.value}]`, err);
  // 阻止继续向上冒泡，避免整页被卸载
  return false;
});

function reset() {
  error.value = null;
  details.value = '';
  reference.value = '';
}

function reload() {
  window.location.reload();
}
</script>

<style scoped>
.app-error-boundary {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 60vh;
  padding: 24px;
}
.app-error-boundary__card {
  width: 100%;
  max-width: 560px;
  padding: 28px 32px;
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  background: var(--el-bg-color);
  box-shadow: 0 6px 24px rgb(0 0 0 / 6%);
}
.app-error-boundary__title {
  margin: 0 0 12px;
  font-size: 18px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}
.app-error-boundary__desc {
  margin: 0 0 16px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--el-text-color-regular);
}
.app-error-boundary__details {
  max-height: 240px;
  margin: 0 0 16px;
  padding: 12px;
  overflow: auto;
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-text-color-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: var(--el-fill-color-light);
  border-radius: 6px;
}
.app-error-boundary__actions {
  display: flex;
  gap: 10px;
}
.app-error-boundary__trace {
  margin: 14px 0 0;
  font-size: 12px;
  color: var(--el-text-color-placeholder);
}
</style>
