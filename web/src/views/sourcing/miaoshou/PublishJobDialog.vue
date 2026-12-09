<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import Dialog from '@/components/Dialog.vue';
import Button from '@/components/Button.vue';
import {
  createMiaoshouPublishJob,
  getMiaoshouPublishJob,
  listMiaoshouPublishJobs,
  retryMiaoshouPublishJob,
  runMiaoshouPublishJob,
  type MiaoshouPublishJob,
  type MiaoshouPublishJobItem,
} from '@/api/sourcing';

/**
 * 批量发布面板（可断点续传）。
 *
 * 与工作台里的逐件发布互补：逐件适合边看边发；这里是「一次发一批，
 * 失败只重试失败的那几条」，适合同事把采集箱攒够一批后统一推到店铺。
 *
 * 关键约束（由后端强制，这里只做展示）：
 * 已成功的商品重试时不会被再次提交，所以「重试」是安全操作，
 * 不需要用户自己记住哪些发过了。
 */
/**
 * `defineModel('visible')` 生成的 prop 名是 `visible` 而不是 `modelValue`，
 * 所以父组件必须用 `v-model:visible` 绑定——写成 `v-model` 会因缺少必填 prop 报类型错。
 */
const visible = defineModel<boolean>('visible', { required: true });

const emit = defineEmits<{
  (event: 'done', summary: { published: number; failed: number }): void;
}>();

const shopId = ref<number | null>(null);
const detailIdsText = ref('');
const running = ref(false);
const jobId = ref<number | null>(null);
const job = ref<MiaoshouPublishJob | null>(null);
const items = ref<MiaoshouPublishJobItem[]>([]);
const recentJobs = ref<MiaoshouPublishJob[]>([]);

/** 解析用户粘贴的明细 ID：支持逗号、空格、换行混排 */
const detailIds = computed(() => {
  const seen = new Set<number>();
  for (const piece of detailIdsText.value.split(/[\s,，;；\n\r\t]+/)) {
    const value = Number(piece.trim());
    if (Number.isFinite(value) && value > 0) seen.add(value);
  }
  return [...seen];
});

const canRun = computed(
  () => Boolean(shopId.value) && detailIds.value.length > 0 && !running.value,
);

const retryableCount = computed(
  () => items.value.filter((item) => item.retryable).length,
);
const succeededCount = computed(
  () => items.value.filter((item) => item.status === 'success').length,
);

/** 进度百分比：用已完成（success/fail）占总数计算，pending 不算完成 */
const progress = computed(() => {
  const total = items.value.length;
  if (!total) return 0;
  const settled = items.value.filter(
    (item) => item.status !== 'pending',
  ).length;
  return Math.round((settled / total) * 100);
});

const statusLabel: Record<string, string> = {
  pending: '待发布',
  success: '已发布',
  fail: '失败',
  unknown: '待确认',
};

const statusType: Record<string, string> = {
  pending: 'info',
  success: 'success',
  fail: 'danger',
  unknown: 'warning',
};

async function loadRecent() {
  try {
    const response = await listMiaoshouPublishJobs(10);
    recentJobs.value = (response as any)?.data ?? response ?? [];
  } catch {
    recentJobs.value = [];
  }
}

async function refreshJob() {
  if (!jobId.value) return;
  try {
    const response = await getMiaoshouPublishJob(jobId.value);
    const payload = (response as any)?.data ?? response;
    job.value = payload.job ?? null;
    items.value = payload.items ?? [];
  } catch {
    // 刷新失败不改动已有展示：宁可显示旧状态，也不要让面板突然空白
  }
}

/**
 * 执行。`onlyRetryable` 用于「重试失败项」：已成功的不再提交，
 * 这是安全操作，用户不需要自己记哪些发过。
 */
async function run(onlyRetryable = false) {
  if (onlyRetryable) {
    if (!jobId.value) return;
  } else {
    if (!canRun.value) return;
    running.value = true;
    try {
      const response = await createMiaoshouPublishJob({
        shopIds: [shopId.value as number],
        detailIds: detailIds.value,
      });
      const created = ((response as any)?.data ?? response) as MiaoshouPublishJob;
      jobId.value = created.id;
      job.value = created;
      // 建完立刻拉一次，让用户看到「待发布 N 条」
      await refreshJob();
    } catch (error) {
      const message =
        (error as { response?: { data?: { message?: string } } })?.response
          ?.data?.message || '创建发布任务失败';
      ElMessage.error({ message, grouping: true });
      running.value = false;
      return;
    }
  }

  running.value = true;
  try {
    const response = onlyRetryable
      ? await retryMiaoshouPublishJob(jobId.value as number, { waitMs: 24000 })
      : await runMiaoshouPublishJob(jobId.value as number, { waitMs: 24000 });
    const payload = ((response as any)?.data ?? response) as {
      job: MiaoshouPublishJob;
      attempted: number[];
      skipped: number[];
    };
    job.value = payload.job;
    await refreshJob();

    const attempted = payload.attempted?.length ?? 0;
    const skipped = payload.skipped?.length ?? 0;
    if (!attempted) {
      ElMessage.info('没有需要发布的商品（已成功的不会重复发布）');
    } else {
      ElMessage.success(
        skipped
          ? `已处理 ${attempted} 条，跳过 ${skipped} 条已成功的`
          : `已处理 ${attempted} 条`,
      );
    }
    emit('done', {
      published: payload.job?.succeededItems ?? 0,
      failed: payload.job?.failedItems ?? 0,
    });
    await loadRecent();
  } catch (error) {
    const message =
      (error as { response?: { data?: { message?: string } } })?.response?.data
        ?.message || '执行发布任务失败';
    ElMessage.error({ message, grouping: true });
  } finally {
    running.value = false;
  }
}

function reset() {
  jobId.value = null;
  job.value = null;
  items.value = [];
  detailIdsText.value = '';
}

watch(visible, (open) => {
  if (open) void loadRecent();
});
</script>

<template>
  <Dialog
    v-model="visible"
    title="批量发布（可断点续传）"
    width="820px"
    :show-footer="false"
  >
    <div class="publish-job">
      <p class="publish-job__hint">
        失败的商品可以只重试失败的那几条；<strong>已成功发布的不会被再次提交</strong>，所以重试是安全的。
      </p>

      <div class="publish-job__form">
        <label class="publish-job__field">
          <span>发布店铺 ID</span>
          <el-input
            v-model.number="shopId"
            placeholder="全托采集箱里已认领的店铺 ID"
            :disabled="running || Boolean(jobId)"
            clearable
          />
        </label>
        <label class="publish-job__field publish-job__field--wide">
          <span>采集箱明细 ID（可粘贴多个，用逗号/空格/换行分隔）</span>
          <el-input
            v-model="detailIdsText"
            type="textarea"
            :rows="3"
            placeholder="例如：8801, 8802 8803"
            :disabled="running || Boolean(jobId)"
          />
          <em class="publish-job__count">识别到 {{ detailIds.length }} 个明细 ID</em>
        </label>
      </div>

      <div class="publish-job__actions">
        <Button v-if="!jobId" :disabled="!canRun" :loading="running" @click="run(false)">
          创建并发布
        </Button>
        <template v-else>
          <Button
            v-if="retryableCount"
            :loading="running"
            @click="run(true)"
          >
            重试失败项（{{ retryableCount }}）
          </Button>
          <Button :disabled="running" @click="reset">开始新任务</Button>
        </template>
      </div>

      <div v-if="job" class="publish-job__summary">
        <el-progress :percentage="progress" :status="running ? undefined : 'success'" />
        <p class="publish-job__stats">
          共 {{ job.totalItems }} 条 ·
          成功 <b class="is-success">{{ succeededCount }}</b> ·
          失败 <b class="is-danger">{{ job.failedItems }}</b> ·
          待确认 <b class="is-warning">{{ job.unknownItems }}</b>
        </p>
      </div>

      <el-table
        v-if="items.length"
        :data="items"
        size="small"
        max-height="320"
        class="publish-job__table"
      >
        <el-table-column prop="detailId" label="明细 ID" width="110" />
        <el-table-column prop="title" label="标题" min-width="180" show-overflow-tooltip />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="statusType[row.status] || 'info'">
              {{ statusLabel[row.status] || row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="attempts" label="尝试" width="70" />
        <el-table-column prop="reason" label="原因" min-width="200" show-overflow-tooltip />
      </el-table>

      <details v-if="recentJobs.length" class="publish-job__recent">
        <summary>最近的发布任务</summary>
        <ul>
          <li v-for="item in recentJobs" :key="item.id">
            #{{ item.id }} · {{ item.totalItems }} 条 ·
            成功 {{ item.succeededItems }} / 失败 {{ item.failedItems }} ·
            <span class="publish-job__recent-status">{{ item.status }}</span>
            <span class="publish-job__recent-time">{{ item.createdAt }}</span>
          </li>
        </ul>
      </details>
    </div>
  </Dialog>
</template>

<style scoped>
.publish-job {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.publish-job__hint {
  margin: 0;
  padding: 10px 12px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--el-text-color-regular);
  background: var(--el-fill-color-light);
  border-radius: 6px;
}
.publish-job__form {
  display: grid;
  grid-template-columns: 260px 1fr;
  gap: 14px;
}
.publish-job__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  color: var(--el-text-color-regular);
}
.publish-job__count {
  font-size: 12px;
  font-style: normal;
  color: var(--el-text-color-secondary);
}
.publish-job__actions {
  display: flex;
  gap: 10px;
}
.publish-job__stats {
  margin: 8px 0 0;
  font-size: 13px;
  color: var(--el-text-color-regular);
}
.publish-job__stats .is-success {
  color: var(--el-color-success);
}
.publish-job__stats .is-danger {
  color: var(--el-color-danger);
}
.publish-job__stats .is-warning {
  color: var(--el-color-warning);
}
.publish-job__recent {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.publish-job__recent ul {
  margin: 8px 0 0;
  padding-left: 18px;
  line-height: 1.9;
}
.publish-job__recent-time {
  margin-left: 8px;
  color: var(--el-text-color-placeholder);
}
</style>
