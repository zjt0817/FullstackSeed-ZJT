import { createApp } from 'vue';
import { createPinia } from 'pinia';
import * as ElementPlusIconsVue from '@element-plus/icons-vue';
import App from './App.vue';
import router from './router';
import 'element-plus/dist/index.css';
import './styles/main.scss';

/**
 * 把后端地址写进页面，供 1688 采集插件自动读取。
 *
 * 插件打开时会在当前标签页里找 `<meta name="fullstackseed-api">`，
 * 找到就直接用它当接口地址，同事换 IP / 换域名后不用再去插件选项里手改。
 * 取不到也不影响页面本身——只是插件需要手填。
 */
async function exposeApiBase() {
  try {
    const response = await fetch('/api/public-config', { cache: 'no-store' });
    const payload = await response.json();
    const data = payload?.data ?? payload;
    const apiBaseUrl = String(data?.apiBaseUrl ?? '').trim();
    if (!apiBaseUrl) return;
    let meta = document.querySelector<HTMLMetaElement>(
      'meta[name="fullstackseed-api"]',
    );
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'fullstackseed-api';
      document.head.appendChild(meta);
    }
    meta.content = apiBaseUrl;
  } catch {
    // 后端没起来时静默失败，页面照常渲染
  }
}

void exposeApiBase();

const app = createApp(App);

/**
 * 全局兜底错误处理。
 *
 * ErrorBoundary 只能拦渲染/watch 的同步错误；事件回调、定时器、
 * 未处理的 Promise 拒绝都会走到这里。没有它的话这些错误只在控制台一闪而过，
 * 用户侧表现是「点了没反应」，且事后无从查起。
 *
 * 生产环境不把堆栈丢给用户，只打日志；开发环境保留完整堆栈方便调试。
 */
app.config.errorHandler = (error, instance, info) => {
  const reference = `${Date.now().toString().slice(-6)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
  const component = instance?.$options?.name ?? '(anonymous)';
  console.error(`[vue-error ${reference}] ${component} / ${info}`, error);
  if (import.meta.env.DEV) {
    // 开发时直接暴露给调试者，不用去翻控制台
    console.warn(`错误编号 ${reference}（开发模式）`);
  }
};

/** 未处理的 Promise 拒绝：最常见的来源是忘了 catch 的接口请求 */
window.addEventListener('unhandledrejection', (event) => {
  const reference = `${Date.now().toString().slice(-6)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
  console.error(`[unhandled-rejection ${reference}]`, event.reason);
});

// 全局注册 Element Plus 图标
for (const [key, component] of Object.entries(ElementPlusIconsVue)) {
  app.component(key, component);
}

app.use(createPinia());
app.use(router);

app.mount('#app');

