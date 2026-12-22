<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import PageContainer from '@/components/PageContainer.vue';
import Button from '@/components/Button.vue';
import {
  exportOrders,
  getOrder,
  getOrders,
  getOrderSummary,
  returnOrder,
  setOrderTaxRate,
  syncOrders,
  type SalesOrder,
  type SalesOrderItem,
} from '@/api/order';

/**
 * 订单列表（ERP 阶段二）。
 *
 * 与产品库/ SKU 库不同，订单没有「新增/编辑」——它是平台推过来的只读数据，
 * 唯一的写操作是「同步」。所以这里不用通用 Table 组件（那个带增删改），
 * 直接用 el-table。
 */
const loading = ref(false);
const syncing = ref(false);
const exporting = ref(false);
const orders = ref<SalesOrder[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(10);
const status = ref('');
const keyword = ref('');
const summary = ref<Array<{ status: string; count: number; amount: number }>>([]);

const detailVisible = ref(false);
const detail = ref<(SalesOrder & { items: SalesOrderItem[] }) | null>(null);
const detailLoading = ref(false);
const returnQty = ref<Record<number, number>>({});
const returning = ref(false);
const taxRate = ref(0);
const savingTaxRate = ref(false);

const statusOptions = [
  { label: '全部', value: '' },
  { label: '待付款/待处理', value: 'pending' },
  { label: '已付款', value: 'paid' },
  { label: '已发货', value: 'shipped' },
  { label: '已完成', value: 'completed' },
  { label: '已取消', value: 'cancelled' },
];
const statusLabel: Record<string, string> = {
  pending: '待处理',
  paid: '已付款',
  shipped: '已发货',
  completed: '已完成',
  cancelled: '已取消',
};
const statusType: Record<string, string> = {
  pending: 'info',
  paid: 'warning',
  shipped: 'primary',
  completed: 'success',
  cancelled: 'danger',
};

async function load() {
  loading.value = true;
  try {
    const result = await getOrders({
      page: page.value,
      pageSize: pageSize.value,
      status: status.value || undefined,
      keyword: keyword.value || undefined,
    });
    orders.value = result.list ?? [];
    total.value = result.total ?? 0;
  } finally {
    loading.value = false;
  }
}

async function loadSummary() {
  try {
    summary.value = (await getOrderSummary()) ?? [];
  } catch {
    summary.value = [];
  }
}

async function sync() {
  if (syncing.value) return;
  syncing.value = true;
  try {
    const result = await syncOrders();
    ElMessage.success(
      `同步完成：扫描 ${result.scanned}，新增 ${result.created}，更新 ${result.updated}`,
    );
    await Promise.all([load(), loadSummary()]);
  } finally {
    syncing.value = false;
  }
}

async function openDetail(row: SalesOrder) {
  detailVisible.value = true;
  detailLoading.value = true;
  try {
    detail.value = await getOrder(row.id);
    taxRate.value = Number(detail.value.taxRate) || 0;
    returnQty.value = {};
    for (const item of detail.value.items ?? []) {
      returnQty.value[item.id] = 0;
    }
  } finally {
    detailLoading.value = false;
  }
}

async function saveTaxRate() {
  if (!detail.value || savingTaxRate.value) return;
  savingTaxRate.value = true;
  try {
    await setOrderTaxRate(detail.value.id, Number(taxRate.value) || 0);
    ElMessage.success('税率已保存');
    await openDetail(detail.value);
    await load();
  } finally {
    savingTaxRate.value = false;
  }
}

async function submitReturn() {
  if (!detail.value || returning.value) return;
  const items = (detail.value.items ?? [])
    .map((item) => ({ itemId: item.id, quantity: Number(returnQty.value[item.id] ?? 0) }))
    .filter((item) => item.quantity > 0);
  if (!items.length) {
    ElMessage.warning('请填写退货数量');
    return;
  }
  try {
    await ElMessageBox.confirm(
      `确认退 ${items.reduce((s, i) => s + i.quantity, 0)} 件？退货会回补库存并冲减应收。`,
      '退货确认',
      { type: 'warning' },
    );
  } catch {
    return;
  }
  returning.value = true;
  try {
    await returnOrder(detail.value.id, { items });
    ElMessage.success('退货完成');
    await load();
    await openDetail(detail.value);
  } finally {
    returning.value = false;
  }
}

async function handleExport() {
  if (exporting.value) return;
  exporting.value = true;
  try {
    const { blob, filename } = await exportOrders({
      status: status.value || undefined,
      keyword: keyword.value || undefined,
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    ElMessage.success('订单明细已导出');
  } finally {
    exporting.value = false;
  }
}

function search() {
  page.value = 1;
  void load();
}

const summaryText = computed(() =>
  summary.value.map((item) => `${statusLabel[item.status] ?? item.status} ${item.count} 单`).join(' · '),
);

onMounted(() => {
  void load();
  void loadSummary();
});
</script>

<template>
  <PageContainer title="订单">
    <div class="order-toolbar">
      <el-select v-model="status" size="small" style="width: 150px" @change="search">
        <el-option v-for="opt in statusOptions" :key="opt.value" :label="opt.label" :value="opt.value" />
      </el-select>
      <el-input
        v-model="keyword"
        placeholder="平台订单号"
        size="small"
        style="width: 220px"
        clearable
        @keyup.enter="search"
        @clear="search"
      />
      <el-button size="small" @click="search">查询</el-button>
      <div class="order-toolbar__spacer" />
      <span v-if="summaryText" class="order-toolbar__summary">{{ summaryText }}</span>
      <Button perm="Order.read" icon="Download" :loading="exporting" @click="handleExport">导出</Button>
      <Button perm="Order.update" icon="Refresh" :loading="syncing" @click="sync">同步订单</Button>
    </div>

    <el-table v-loading="loading" :data="orders" size="small" empty-text="还没有订单，点「同步订单」从平台拉取">
      <el-table-column prop="platformOrderId" label="平台订单号" min-width="180" />
      <el-table-column prop="status" label="状态" width="110">
        <template #default="{ row }">
          <el-tag size="small" :type="statusType[row.status] || 'info'">
            {{ statusLabel[row.status] || row.status }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="金额" width="120">
        <template #default="{ row }">¥{{ Number(row.totalAmount).toFixed(2) }}</template>
      </el-table-column>
      <el-table-column prop="buyerName" label="买家" min-width="120" />
      <el-table-column prop="platform" label="平台" width="90" />
      <el-table-column prop="orderedAt" label="下单时间" min-width="170" />
      <el-table-column label="操作" width="90">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="openDetail(row)">详情</el-button>
        </template>
      </el-table-column>
    </el-table>

    <div class="order-pager">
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

    <el-dialog v-model="detailVisible" title="订单详情" width="860px">
      <div v-loading="detailLoading">
        <template v-if="detail">
          <div class="order-detail__head">
            <span>平台订单号：<b>{{ detail.platformOrderId }}</b></span>
            <span>状态：<b>{{ statusLabel[detail.status] || detail.status }}</b></span>
            <span>金额：<b>¥{{ Number(detail.totalAmount).toFixed(2) }}</b></span>
            <span class="order-detail__tax">
              税率
              <el-input-number
                v-model="taxRate"
                :min="0"
                :max="100"
                :precision="2"
                size="small"
                style="width: 96px"
              />
              %
              <el-button size="small" :loading="savingTaxRate" @click="saveTaxRate">保存</el-button>
            </span>
          </div>
          <div v-if="Number(taxRate) > 0" class="order-detail__tax-split">
            不含税金额 ¥{{ (Number(detail.totalAmount) / (1 + Number(taxRate) / 100)).toFixed(2) }} ·
            税额 ¥{{ (Number(detail.totalAmount) - Number(detail.totalAmount) / (1 + Number(taxRate) / 100)).toFixed(2) }}
          </div>
          <el-table :data="detail.items" size="small">
            <el-table-column prop="skuCode" label="SKU 编码" min-width="150" />
            <el-table-column prop="productName" label="商品" min-width="160" show-overflow-tooltip />
            <el-table-column prop="quantity" label="数量" width="60" />
            <el-table-column prop="returnedQty" label="已退货" width="70" />
            <el-table-column label="单价" width="90">
              <template #default="{ row }">¥{{ Number(row.unitPrice).toFixed(2) }}</template>
            </el-table-column>
            <el-table-column label="成本快照" width="90">
              <template #default="{ row }">¥{{ Number(row.costPriceSnapshot).toFixed(2) }}</template>
            </el-table-column>
            <el-table-column label="毛利" width="90">
              <template #default="{ row }">
                <span :class="{ 'is-loss': Number(row.grossProfit) < 0 }">
                  ¥{{ Number(row.grossProfit ?? 0).toFixed(2) }}
                </span>
              </template>
            </el-table-column>
            <el-table-column
              v-if="detail.status === 'shipped' || detail.status === 'completed'"
              label="本次退货"
              width="120"
            >
              <template #default="{ row }">
                <el-input-number
                  v-model="returnQty[row.id]"
                  :min="0"
                  :max="Number(row.quantity) - Number(row.returnedQty || 0)"
                  :precision="0"
                  size="small"
                  style="width: 100px"
                  :disabled="Number(row.quantity) - Number(row.returnedQty || 0) <= 0"
                />
              </template>
            </el-table-column>
          </el-table>
          <div
            v-if="detail.status === 'shipped' || detail.status === 'completed'"
            class="order-detail__actions"
          >
            <Button perm="Order.update" size="small" icon="Refresh" :loading="returning" @click="submitReturn">
              按填写数量退货
            </Button>
            <span class="order-detail__hint">退货回补库存（按成本快照）并冲减应收；可退 = 数量 − 已退货</span>
          </div>
        </template>
      </div>
    </el-dialog>
  </PageContainer>
</template>

<style scoped>
.order-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.order-toolbar__spacer {
  flex: 1;
}
.order-toolbar__summary {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.order-pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}
.order-detail__head {
  display: flex;
  gap: 24px;
  margin-bottom: 12px;
  font-size: 13px;
  color: var(--el-text-color-regular);
  align-items: center;
  flex-wrap: wrap;
}
.order-detail__tax {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.order-detail__tax-split {
  margin: -4px 0 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.is-loss {
  color: var(--el-color-danger);
  font-weight: 600;
}
.order-detail__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}
.order-detail__hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
