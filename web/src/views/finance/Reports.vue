<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import PageContainer from '@/components/PageContainer.vue';
import {
  exportFinanceReports,
  exportInventoryReport,
  getInventoryReport,
  getProfitReport,
  getReconciliationReport,
  getTurnoverReport,
  type InventoryReportRow,
  type ProfitReport,
  type ReconciliationReport,
  type TurnoverReport,
} from '@/api/finance';

/**
 * 财务报表页（ERP 阶段五）：毛利 / 对账 / 库存 / 周转滞销四张表。
 *
 * 四张表都是只读的聚合视图，不改业务数据 —— 所以放一个页面用 tab 切换，
 * 不拆成四个菜单。
 */
const activeTab = ref('profit');
const loading = ref(false);

const profit = ref<ProfitReport | null>(null);
const reconciliation = ref<ReconciliationReport | null>(null);
const inventory = ref<InventoryReportRow[]>([]);
const turnover = ref<TurnoverReport | null>(null);
const slowOnly = ref(false);
const thresholdDays = ref(90);
const dateRange = ref<[string, string] | null>(null);
const defaultTaxRate = ref(0);
const exporting = ref(false);
const exportingInventory = ref(false);

/** 下载 blob 并提示。导出文件名由后端/API 拼好。 */
function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

async function handleExportFinance() {
  if (exporting.value) return;
  exporting.value = true;
  try {
    const [from, to] = dateRange.value ?? [];
    const { blob, filename } = await exportFinanceReports({
      from: from ? `${from}T00:00:00` : undefined,
      to: to ? `${to}T23:59:59` : undefined,
      taxRate: defaultTaxRate.value || undefined,
    });
    download(blob, filename);
    ElMessage.success('财务报表已导出');
  } finally {
    exporting.value = false;
  }
}

async function handleExportInventory() {
  if (exportingInventory.value) return;
  exportingInventory.value = true;
  try {
    const { blob, filename } = await exportInventoryReport();
    download(blob, filename);
    ElMessage.success('库存周转报表已导出');
  } finally {
    exportingInventory.value = false;
  }
}

async function loadProfit() {
  const [from, to] = dateRange.value ?? [];
  profit.value = await getProfitReport({
    from: from ? `${from}T00:00:00` : undefined,
    to: to ? `${to}T23:59:59` : undefined,
    taxRate: defaultTaxRate.value || undefined,
  });
}

async function loadReconciliation() {
  reconciliation.value = await getReconciliationReport();
}

async function loadInventory() {
  inventory.value = (await getInventoryReport()) ?? [];
}

async function loadTurnover() {
  turnover.value = await getTurnoverReport({
    thresholdDays: thresholdDays.value,
    slowOnly: slowOnly.value,
  });
}

async function loadAll() {
  loading.value = true;
  try {
    await Promise.all([
      loadProfit(),
      loadReconciliation(),
      loadInventory(),
      loadTurnover(),
    ]);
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
        <el-tab-pane label="周转 / 滞销" name="turnover" />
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
          <span class="rep-toolbar__label">默认税率</span>
          <el-input-number
            v-model="defaultTaxRate"
            :min="0"
            :max="100"
            :precision="2"
            :step="1"
            size="small"
            style="width: 110px"
            @change="loadProfit"
          />
          <span class="rep-toolbar__label">%</span>
        </template>
        <template v-if="activeTab === 'turnover'">
          <span class="rep-toolbar__label">积压阈值</span>
          <el-input-number v-model="thresholdDays" :min="1" size="small" style="width: 110px" />
          <span class="rep-toolbar__label">天</span>
          <el-checkbox v-model="slowOnly" size="small" @change="loadTurnover">只看滞销</el-checkbox>
        </template>
        <el-button size="small" @click="loadAll">刷新</el-button>
        <el-button
          v-if="activeTab === 'inventory' || activeTab === 'turnover'"
          size="small"
          icon="Download"
          :loading="exportingInventory"
          @click="handleExportInventory"
        >导出库存</el-button>
        <el-button
          v-else
          size="small"
          icon="Download"
          :loading="exporting"
          @click="handleExportFinance"
        >导出报表</el-button>
      </div>
    </div>

    <div v-loading="loading">
      <!-- 毛利报表 -->
      <template v-if="activeTab === 'profit'">
        <div v-if="profit" class="rep-summary">
          <div class="rep-summary__item">
            <span>收入(含税)</span><b>¥{{ profit.totals.revenue.toFixed(2) }}</b>
          </div>
          <div class="rep-summary__item">
            <span>不含税收入</span><b>¥{{ profit.totals.revenueExTax.toFixed(2) }}</b>
          </div>
          <div class="rep-summary__item">
            <span>税额</span><b>¥{{ profit.totals.taxAmount.toFixed(2) }}</b>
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
          <el-table-column label="收入(含税)" width="120">
            <template #default="{ row }">¥{{ Number(row.revenue).toFixed(2) }}</template>
          </el-table-column>
          <el-table-column label="不含税收入" width="120">
            <template #default="{ row }">¥{{ Number(row.revenueExTax ?? 0).toFixed(2) }}</template>
          </el-table-column>
          <el-table-column label="税额" width="100">
            <template #default="{ row }">¥{{ Number(row.taxAmount ?? 0).toFixed(2) }}</template>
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
      <template v-else-if="activeTab === 'inventory'">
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

      <!-- 周转 / 滞销 -->
      <template v-else>
        <div v-if="turnover" class="rep-summary">
          <div class="rep-summary__item">
            <span>SKU 数</span><b>{{ turnover.totals.skuCount }}</b>
          </div>
          <div class="rep-summary__item">
            <span>库存总值</span><b>¥{{ turnover.totals.stockValue.toFixed(2) }}</b>
          </div>
          <div class="rep-summary__item">
            <span>滞销 SKU</span>
            <b class="is-warn">{{ turnover.totals.slowSkuCount }}</b>
          </div>
          <div class="rep-summary__item">
            <span>滞销占款</span>
            <b class="is-warn">¥{{ turnover.totals.slowStockValue.toFixed(2) }}</b>
          </div>
          <div class="rep-summary__item">
            <span>滞销占比</span>
            <b class="is-warn">{{ (turnover.totals.slowValueRatio * 100).toFixed(2) }}%</b>
          </div>
          <div class="rep-summary__item">
            <span>积压 SKU</span><b class="is-warn">{{ turnover.totals.backlogSkuCount }}</b>
          </div>
        </div>
        <el-table :data="turnover?.rows ?? []" size="small" empty-text="还没有库存数据">
          <el-table-column prop="skuCode" label="SKU 编码" min-width="160" />
          <el-table-column label="周转评级" width="110">
            <template #default="{ row }">
              <el-tag
                size="small"
                :type="row.turnoverLevel === '畅品' ? 'success' : row.turnoverLevel === '积压' || row.turnoverLevel === '无动销' ? 'danger' : 'info'"
              >{{ row.turnoverLevel }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="onHand" label="在库" width="80" />
          <el-table-column prop="outQty30" label="30天出库" width="100" />
          <el-table-column label="周转天数" width="100">
            <template #default="{ row }">{{ row.turnoverDays ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="库存价值" width="120">
            <template #default="{ row }">¥{{ Number(row.stockValue).toFixed(2) }}</template>
          </el-table-column>
          <el-table-column label="滞销占款" width="120">
            <template #default="{ row }">
              <span :class="{ 'is-warn': row.slowMoving }">
                {{ row.slowMoving ? '¥' + Number(row.stockValue).toFixed(2) : '—' }}
              </span>
            </template>
          </el-table-column>
        </el-table>
        <p class="rep-note">
          周转天数 = 在库 ÷ 近 30 天日均出库；超过 {{ thresholdDays }} 天记为积压。
          滞销 = 近 30 天零出库且仍有在库，按占款从高到低排列。
        </p>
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
.is-warn {
  color: var(--el-color-warning);
}
.rep-toolbar__label {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.rep-note {
  margin: 12px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--el-text-color-secondary);
}
</style>
