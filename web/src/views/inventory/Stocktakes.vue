<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import PageContainer from '@/components/PageContainer.vue';
import Button from '@/components/Button.vue';
import {
  cancelStocktake,
  createStocktake,
  getStocktake,
  getStocktakes,
  postStocktake,
  setStocktakeCounts,
  type Stocktake,
  type StocktakeItem,
} from '@/api/inventory';

/**
 * 库存盘点页（方向二）。
 *
 * 流程：新建盘点单（快照当前在库）→ 录入实盘数量 → 过账。
 * 过账后按差异写库存流水并更新在库，盘点单锁定为 posted 不可再改。
 */
const loading = ref(false);
const rows = ref<Stocktake[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(10);
const status = ref('');

const createVisible = ref(false);
const creating = ref(false);
const createForm = reactive({
  warehouse: 'default',
  remark: '',
  skuCodesText: '',
});

const detailVisible = ref(false);
const detailLoading = ref(false);
const detail = ref<(Stocktake & { items: StocktakeItem[] }) | null>(null);
const countForm = ref<Record<number, number | null>>({});
const savingCounts = ref(false);
const posting = ref(false);

const statusLabel: Record<string, string> = {
  draft: '草稿',
  posted: '已过账',
  cancelled: '已取消',
};
const statusType: Record<string, string> = {
  draft: 'warning',
  posted: 'success',
  cancelled: 'info',
};

function diffOf(item: StocktakeItem): number {
  if (item.countedQty === null || item.countedQty === undefined) return 0;
  return Number(item.countedQty) - Number(item.systemQty);
}

async function load() {
  loading.value = true;
  try {
    const res = await getStocktakes({
      status: status.value || undefined,
      page: page.value,
      pageSize: pageSize.value,
    });
    rows.value = res.list ?? [];
    total.value = res.total ?? 0;
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  createForm.warehouse = 'default';
  createForm.remark = '';
  createForm.skuCodesText = '';
  createVisible.value = true;
}

async function submitCreate() {
  if (creating.value) return;
  creating.value = true;
  try {
    const skuCodes = createForm.skuCodesText
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const created = await createStocktake({
      warehouse: createForm.warehouse.trim() || 'default',
      remark: createForm.remark,
      ...(skuCodes.length ? { skuCodes } : {}),
    });
    ElMessage.success(`盘点单 ${created.code} 已创建`);
    createVisible.value = false;
    await load();
    await openDetail(created);
  } finally {
    creating.value = false;
  }
}

async function openDetail(row: Stocktake) {
  detailVisible.value = true;
  detailLoading.value = true;
  try {
    const data = await getStocktake(row.id);
    detail.value = data;
    const form: Record<number, number | null> = {};
    for (const item of data.items ?? []) {
      form[item.id] = item.countedQty ?? null;
    }
    countForm.value = form;
  } finally {
    detailLoading.value = false;
  }
}

async function saveCounts() {
  if (!detail.value || savingCounts.value) return;
  savingCounts.value = true;
  try {
    const items = (detail.value.items ?? [])
      .filter((item) => countForm.value[item.id] !== null && countForm.value[item.id] !== undefined)
      .map((item) => ({ itemId: item.id, countedQty: Number(countForm.value[item.id]) }));
    if (!items.length) {
      ElMessage.warning('还没有录入任何实盘数量');
      return;
    }
    await setStocktakeCounts(detail.value.id, items);
    ElMessage.success('实盘数量已保存');
    await openDetail(detail.value);
    await load();
  } finally {
    savingCounts.value = false;
  }
}

async function post() {
  if (!detail.value || posting.value) return;
  try {
    await ElMessageBox.confirm('过账后将按差异更新库存，且盘点单不可再改。确定过账？', '过账确认', {
      type: 'warning',
    });
  } catch {
    return;
  }
  posting.value = true;
  try {
    await postStocktake(detail.value.id);
    ElMessage.success('盘点单已过账');
    await openDetail(detail.value);
    await load();
  } finally {
    posting.value = false;
  }
}

async function cancel(row: Stocktake) {
  try {
    await ElMessageBox.confirm(`确定取消盘点单 ${row.code}？`, '取消确认', { type: 'warning' });
  } catch {
    return;
  }
  await cancelStocktake(row.id);
  ElMessage.success('已取消');
  await load();
  if (detailVisible.value && detail.value?.id === row.id) {
    detailVisible.value = false;
  }
}

function search() {
  page.value = 1;
  void load();
}

onMounted(() => void load());
</script>

<template>
  <PageContainer title="库存盘点">
    <div class="st-toolbar">
      <el-select v-model="status" size="small" style="width: 130px" @change="search">
        <el-option label="全部状态" value="" />
        <el-option label="草稿" value="draft" />
        <el-option label="已过账" value="posted" />
        <el-option label="已取消" value="cancelled" />
      </el-select>
      <el-button size="small" @click="search">查询</el-button>
      <div class="st-toolbar__spacer" />
      <Button perm="Inventory.update" icon="Plus" @click="openCreate">新建盘点单</Button>
    </div>

    <el-table v-loading="loading" :data="rows" size="small" empty-text="还没有盘点单">
      <el-table-column prop="code" label="盘点单号" min-width="180" />
      <el-table-column prop="warehouse" label="仓库" width="110" />
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag size="small" :type="statusType[row.status] || 'info'">
            {{ statusLabel[row.status] || row.status }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="remark" label="备注" min-width="160" show-overflow-tooltip />
      <el-table-column prop="createdBy" label="创建人" width="100" />
      <el-table-column prop="postedAt" label="过账时间" min-width="160" />
      <el-table-column label="操作" width="150">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="openDetail(row)">详情</el-button>
          <el-button
            v-if="row.status === 'draft'"
            link
            type="danger"
            size="small"
            @click="cancel(row)"
          >取消</el-button>
        </template>
      </el-table-column>
    </el-table>

    <div class="st-pager">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        :page-sizes="[10, 20, 50]"
        layout="total, sizes, prev, pager, next"
        small
        @current-change="load"
        @size-change="search"
      />
    </div>

    <!-- 新建盘点单 -->
    <el-dialog v-model="createVisible" title="新建盘点单" width="520px">
      <el-form label-width="100px" size="small">
        <el-form-item label="仓库">
          <el-input v-model="createForm.warehouse" placeholder="default" />
        </el-form-item>
        <el-form-item label="指定 SKU">
          <el-input
            v-model="createForm.skuCodesText"
            type="textarea"
            :rows="3"
            placeholder="可选，逗号或换行分隔；留空则盘点该仓库全部有库存的 SKU"
          />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="createForm.remark" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="createVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="creating" @click="submitCreate">创建</el-button>
      </template>
    </el-dialog>

    <!-- 盘点单详情 -->
    <el-dialog v-model="detailVisible" title="盘点单详情" width="900px">
      <div v-loading="detailLoading">
        <template v-if="detail">
          <div class="st-detail__head">
            <span>单号：<b>{{ detail.code }}</b></span>
            <span>仓库：<b>{{ detail.warehouse }}</b></span>
            <span>状态：<b>{{ statusLabel[detail.status] || detail.status }}</b></span>
          </div>
          <el-table :data="detail.items" size="small" max-height="380">
            <el-table-column prop="skuCode" label="SKU 编码" min-width="170" />
            <el-table-column prop="systemQty" label="账面在库" width="100" />
            <el-table-column label="实盘数量" width="160">
              <template #default="{ row }">
                <el-input-number
                  v-if="detail.status === 'draft'"
                  v-model="countForm[row.id]"
                  :min="0"
                  :precision="0"
                  size="small"
                  style="width: 120px"
                />
                <span v-else>{{ row.countedQty ?? '—' }}</span>
              </template>
            </el-table-column>
            <el-table-column label="差异" width="100">
              <template #default="{ row }">
                <span
                  :class="{
                    'is-gain': diffOf(row) > 0,
                    'is-loss': diffOf(row) < 0,
                  }"
                >
                  {{ diffOf(row) > 0 ? '+' : '' }}{{ diffOf(row) }}
                </span>
              </template>
            </el-table-column>
          </el-table>
          <p class="st-detail__hint">
            差异 = 实盘数量 − 账面在库。过账时正数写入库流水、负数写出库流水；差异为 0 不写流水。
          </p>

          <div v-if="detail.status === 'draft'" class="st-detail__actions">
            <el-button size="small" :loading="savingCounts" @click="saveCounts">保存实盘数量</el-button>
            <el-button size="small" type="primary" :loading="posting" @click="post">过账</el-button>
            <el-button size="small" type="danger" plain @click="cancel(detail)">取消盘点单</el-button>
          </div>
        </template>
      </div>
    </el-dialog>
  </PageContainer>
</template>

<style scoped>
.st-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.st-toolbar__spacer {
  flex: 1;
}
.st-pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}
.st-detail__head {
  display: flex;
  gap: 24px;
  margin-bottom: 12px;
  font-size: 13px;
}
.st-detail__hint {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.st-detail__actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}
.is-gain {
  color: var(--el-color-success);
  font-weight: 600;
}
.is-loss {
  color: var(--el-color-danger);
  font-weight: 600;
}
</style>
