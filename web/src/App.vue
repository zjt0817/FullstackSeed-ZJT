<script setup lang="ts">
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import ErrorBoundary from './components/ErrorBoundary.vue';

// 模板表达式里不能用 import.meta（编译器按非 module 解析会报错），
// 先取到 script 里再传给组件。
const showErrorDetails = import.meta.env.DEV;
</script>

<template>
  <el-config-provider :locale="zhCn">
    <!--
      路由视图外面包一层错误边界：任一页面在渲染期抛错时，
      只让这张卡片替换掉内容区，导航与其余状态仍然可用，
      避免整页白屏、用户只能刷新。
    -->
    <ErrorBoundary :show-details="showErrorDetails">
      <router-view />
    </ErrorBoundary>
  </el-config-provider>
</template>

<style scoped></style>
