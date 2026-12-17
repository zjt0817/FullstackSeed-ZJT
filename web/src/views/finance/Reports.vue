<script setup lang="ts">
import { onMounted, ref } from 'vue';
import PageContainer from '@/components/PageContainer.vue';
import {
  getInventoryReport,
  getProfitReport,
  getReconciliationReport,
  type InventoryReportRow,
  type ProfitReport,
  type ReconciliationReport,
} from '@/api/finance';

/**
 * 财务报表页（ERP 阶段五）：毛利 / 对账 / 库存三张表。
 *
 * 三张表都是只读的聚合视图，不改业务数据 —— 所以放一个页面用 tab 切换，
 * 不拆成三个菜单。
 */
const activeTab = ref('profit');
const loading = ref(false);

const profit = ref<ProfitReport | null>(null);
const reconciliation = ref<ReconciliationReport | null>(null);
const inventory = ref<InventoryReportRow[]>([]);
const dateRange = ref<[string, string] | null>(null);

async function loadProfit() {
  const [from, to] = dateRange.value ?? [];
  profit.value = await getProfitReport({
    from: from ? `${from}T00:00:00` : undefined,
    to: to ? `${to}T23:59:59` : undefined,
  });
}

async function loadReconciliation() {
  reconciliation.value = await getReconciliationReport();
}

async function loadInventory() {
  inventory.value = (await getInventoryReport()) ?? [];
}

async function loadAll() {
  loading.value = true;
  try {
    await Promise.all([loadProfit(), loadReconciliation(), loadInventory()]);
  } finally {
    loading.value = false;
  }
}

onMounted(() => void loadAll());
</script>

<template>
  <PageContainer title="财务报表">
    <div class="rep-toolbar">
      <el-tabs v-model="activeTab" class="rep-tabs">
        <el-tab-pane label="毛利报表" name="profit" />
        <el-tab-pane label="对账报表" name="reconciliation" />
        <el-tab-pane label="库存报表" name="inventory" />
      </el-tabs>
      <div class="rep-toolbar__actions">
        <template v-if="activeTab === 'profit'">
          <el-date-picker
            v-model="dateRange"
            type="daterange"
            size="small"
            value-format="YYYY-MM-DD"
            start-placeholder="开始日期"
            end-placeholder="结束日期"
            @change="loadProfit"
          />
        </template>
        <el-button size="small" @click="loadAll">刷新</el-button>
      </div>
    </div>

    <div v-loading="loading">
      <!-- 毛利报表 -->
      <template v-if="activeTab === 'profit'">
        <div v-if="profit" class="rep-summary">
          <div class="rep-summary__item">
            <span>收入</span><b>¥{{ profit.totals.revenue.toFixed(2) }}</b>
          </div>
          <div class="rep-summary__item">
            <span>成本</span><b>¥{{ profit.totals.cost.toFixed(2) }}</b>
          </div>
          <div class="rep-summary__item">
            <span>毛利</span>
            <b :class="{ 'is-loss': profit.totals.grossProfit < 0 }">¥{{ profit.totals.grossProfit.toFixed(2) }}</b>
          </div>
          <div class="rep-summary__item">
            <span>毛利率</span>
            <b :class="{ 'is-loss': profit.totals.marginRate < 0 }">{{ (profit.totals.marginRate * 100).toFixed(2) }}%</b>
          </div>
        </div>
        <el-table :data="profit?.items ?? []" size="small" empty-text="还没有订单数据">
          <el-table-column prop="skuCode" label="SKU 编码" min-width="170" />
          <el-table-column prop="quantity" label="销量" width="90" />
          <el-table-column label="收入" width="120">
            <template #default="{ row }">¥{{ Number(row.revenue).toFixed(2) }}</template>
          </el-table-column>
          <el-table-column label="成本" width="120">
            <template #default="{ row }">¥{{ Number(row.cost).toFixed(2) }}</template>
          </el-table-column>
          <el-table-column label="毛利" width="120">
            <template #default="{ row }">
              <span :class="{ 'is-loss': Number(row.grossProfit) < 0 }">¥{{ Number(row.grossProfit).toFixed(2) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="毛利率" width="110">
            <template #default="{ row }">
              <span :class="{ 'is-loss': Number(row.marginRate) < 0 }">{{ (Number(row.marginRate) * 100).toFixed(2) }}%</span>
            </template>
          </el-table-column>
        </el-table>
      </template>

      <!-- 对账报表 -->
      <template v-else-if="activeTab === 'reconciliation'">
        <div v-if="reconciliation" class="rep-cards">
          <div class="rep-card">
            <h4>应收</h4>
            <div class="rep-card__row"><span>应收合计</span><b>¥{{ reconciliation.receivable.toFixed(2) }}</b></div>
            <div class="rep-card__row"><span>实际收款</span><b>¥{{ reconciliation.received.toFixed(2) }}</b></div>
            <div class="rep-card__row rep-card__row--strong">
              <span>应收余额</span><b>¥{{ reconciliation.receivableBalance.toFixed(2) }}</b>
            </div>
          </div>
          <div class="rep-card">
            <h4>应付</h4>
            <div class="rep-card__row"><span>应付合计</span><b>¥{{ reconciliation.payable.toFixed(2) }}</b></div>
            <div class="rep-card__row"><span>实际付款</span><b>¥{{ reconciliation.paid.toFixed(2) }}</b></div>
            <div class="rep-card__row rep-card__row--strong">
              <span>应付余额</span><b>¥{{ reconciliation.payableBalance.toFixed(2) }}</b>
            </div>
          </div>
        </div>
      </template>

      <!-- 库存报表 -->
      <template v-else>
        <el-table :data="inventory" size="small" empty-text="还没有库存数据">
          <el-table-column prop="skuCode" label="SKU 编码" min-width="170" />
          <el-table-column prop="onHand" label="在库" width="80" />
          <el-table-column prop="reserved" label="预留" width="80" />
          <el-table-column prop="inTransit" label="在途" width="80" />
          <el-table-column prop="available" label="可用" width="80" />
          <el-table-column label="采购价" width="100">
            <template #default="{ row }">¥{{ Number(row.costPrice).toFixed(2) }}</template>
          </el-table-column>
          <el-table-column label="库存价值" width="120">
            <template #default="{ row }">¥{{ Number(row.stockValue).toFixed(2) }}</template>
          </el-table-column>
          <el-table-column prop="outQty30" label="30天出库" width="100" />
          <el-table-column label="周转天数" width="100">
            <template #default="{ row }">{{ row.turnoverDays ?? '—' }}</template>
          </el-table-column>
        </el-table>
      </template>
    </div>
  </PageContainer>
</template>

<style scoped>
.rep-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.rep-tabs {
  flex: 1;
}
.rep-toolbar__actions {
  display: flex;
  align-items: center;
  gap: 10px;
}
.rep-summary {
  display: flex;
  gap: 28px;
  padding: 14px 16px;
  margin-bottom: 12px;
  background: var(--el-fill-color-light);
  border-radius: 8px;
  font-size: 13px;
}
.rep-summary__item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rep-summary__item b {
  font-size: 18px;
  font-variant-numeric: tabular-nums;
}
.rep-cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.rep-card {
  padding: 16px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
}
.rep-card h4 {
  margin: 0 0 12px;
  font-size: 14px;
}
.rep-card__row {
  display: flex;
  justify-content: space-between;
  margin-bottom: 8px;
  font-size: 13px;
}
.rep-card__row--strong {
  padding-top: 8px;
  margin-top: 8px;
  border-top: 1px dashed var(--el-border-color-lighter);
  font-weight: 600;
}
.is-loss {
  color: var(--el-color-danger);
}
</style>
