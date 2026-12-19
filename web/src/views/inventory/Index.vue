<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import PageContainer from '@/components/PageContainer.vue';
import Button from '@/components/Button.vue';
import {
  getInventory,
  getInventoryMovements,
  inboundInventory,
  outboundInventory,
  reconcileInventory,
  setSafetyStock,
  type InventoryMovement,
  type SkuInventory,
} from '@/api/inventory';
import { exportInventoryReport } from '@/api/finance';

/**
 * 库存页（ERP 阶段三）。
 *
 * 只要「看」和「人工调整」两类操作：入库、出库、设安全库存线。
 * 订单带来的自动扣减不在这里 —— 那由同步链路驱动，界面只展示结果。
 */
const loading = ref(false);
const rows = ref<SkuInventory[]>([]);
const keyword = ref('');
const lowStockOnly = ref(false);
const exporting = ref(false);

async function handleExport() {
  if (exporting.value) return;
  exporting.value = true;
  try {
    const { blob, filename } = await exportInventoryReport();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    ElMessage.success('库存周转报表已导出');
  } finally {
    exporting.value = false;
  }
}

const adjustVisible = ref(false);
const adjustMode = ref<'in' | 'out'>('in');
const adjustForm = ref({ skuCode: '', quantity: 1, note: '' });
const adjusting = ref(false);

const safetyVisible = ref(false);
const safetyForm = ref({ skuCode: '', warehouse: 'default', safetyStock: 0 });
const safetySaving = ref(false);

const movementsVisible = ref(false);
const movements = ref<InventoryMovement[]>([]);
const movementsSku = ref('');

const typeLabel: Record<string, string> = {
  purchase_in: '采购入库',
  purchase_return: '采购退货',
  return: '退货入库',
  manual_adjust: '人工调整',
  order_reserve: '订单锁定',
  order_ship: '订单发货',
  order_cancel: '订单取消',
};

async function load() {
  loading.value = true;
  try {
    rows.value = await getInventory({
      skuCode: keyword.value || undefined,
      lowStockOnly: lowStockOnly.value || undefined,
    });
  } finally {
    loading.value = false;
  }
}

function openAdjust(mode: 'in' | 'out', row?: SkuInventory) {
  adjustMode.value = mode;
  adjustForm.value = { skuCode: row?.skuCode ?? '', quantity: 1, note: '' };
  adjustVisible.value = true;
}

async function submitAdjust() {
  if (adjusting.value || !adjustForm.value.skuCode) return;
  adjusting.value = true;
  try {
    if (adjustMode.value === 'in') {
      await inboundInventory({
        skuCode: adjustForm.value.skuCode,
        quantity: adjustForm.value.quantity,
        type: 'manual_adjust',
        note: adjustForm.value.note,
      });
      ElMessage.success('入库成功');
    } else {
      await outboundInventory({
        skuCode: adjustForm.value.skuCode,
        quantity: adjustForm.value.quantity,
        note: adjustForm.value.note,
      });
      ElMessage.success('出库成功');
    }
    adjustVisible.value = false;
    await load();
  } finally {
    adjusting.value = false;
  }
}

function openSafety(row: SkuInventory) {
  safetyForm.value = {
    skuCode: row.skuCode,
    warehouse: row.warehouse,
    safetyStock: row.safetyStock,
  };
  safetyVisible.value = true;
}

async function submitSafety() {
  if (safetySaving.value) return;
  safetySaving.value = true;
  try {
    await setSafetyStock(safetyForm.value);
    ElMessage.success('安全库存已保存');
    safetyVisible.value = false;
    await load();
  } finally {
    safetySaving.value = false;
  }
}

async function openMovements(row: SkuInventory) {
  movementsSku.value = row.skuCode;
  movementsVisible.value = true;
  try {
    movements.value = await getInventoryMovements(row.skuCode, 100);
  } catch {
    movements.value = [];
  }
}

async function checkReconcile(row: SkuInventory) {
  try {
    const result = await reconcileInventory(row.skuCode, row.warehouse);
    if (result.diff === 0) {
      ElMessage.success(`对账一致：在库 ${result.onHand}，流水重算 ${result.computedFromMovements}`);
    } else {
      ElMessage.warning(`对账不一致：在库 ${result.onHand}，流水重算 ${result.computedFromMovements}，差 ${result.diff}`);
    }
  } catch {
    // 请求层提示
  }
}

onMounted(() => void load());
</script>

<template>
  <PageContainer title="库存">
    <div class="inv-toolbar">
      <el-input
        v-model="keyword"
        placeholder="SKU 编码"
        size="small"
        style="width: 200px"
        clearable
        @keyup.enter="load"
        @clear="load"
      />
      <el-checkbox v-model="lowStockOnly" size="small" @change="load">只看低库存</el-checkbox>
      <el-button size="small" @click="load">查询</el-button>
      <div class="inv-toolbar__spacer" />
      <Button perm="Inventory.read" icon="Download" :loading="exporting" @click="handleExport">导出</Button>
      <Button perm="Inventory.update" icon="Plus" @click="openAdjust('in')">入库</Button>
      <Button perm="Inventory.update" icon="Minus" @click="openAdjust('out')">出库</Button>
    </div>

    <el-table v-loading="loading" :data="rows" size="small" empty-text="还没有库存记录，点「入库」开始">
      <el-table-column prop="skuCode" label="SKU 编码" min-width="170" />
      <el-table-column prop="warehouse" label="仓库" width="100" />
      <el-table-column prop="onHand" label="在库" width="90" />
      <el-table-column prop="reserved" label="已锁定" width="90" />
      <el-table-column label="可用" width="90">
        <template #default="{ row }">
          <span :class="{ 'is-low': row.isLowStock }">{{ row.available }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="inTransit" label="在途" width="80" />
      <el-table-column label="安全库存" width="100">
        <template #default="{ row }">
          <el-tag v-if="row.isLowStock" type="danger" size="small">低库存</el-tag>
          <span v-else>{{ row.safetyStock }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="260">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="openMovements(row)">流水</el-button>
          <el-button link type="primary" size="small" @click="openSafety(row)">安全库存</el-button>
          <el-button link type="primary" size="small" @click="checkReconcile(row)">对账</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 入库/出库 -->
    <el-dialog v-model="adjustVisible" :title="adjustMode === 'in' ? '入库' : '出库'" width="460px">
      <el-form label-width="90px" size="small">
        <el-form-item label="SKU 编码">
          <el-input v-model="adjustForm.skuCode" placeholder="如 PRODUCT-001" />
        </el-form-item>
        <el-form-item label="数量">
          <el-input-number v-model="adjustForm.quantity" :min="1" :precision="0" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="adjustForm.note" placeholder="如 采购到货 / 盘点调整" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="adjustVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="adjusting" @click="submitAdjust">确定</el-button>
      </template>
    </el-dialog>

    <!-- 安全库存 -->
    <el-dialog v-model="safetyVisible" title="设置安全库存线" width="420px">
      <el-form label-width="90px" size="small">
        <el-form-item label="SKU 编码">
          <span>{{ safetyForm.skuCode }}</span>
        </el-form-item>
        <el-form-item label="安全库存">
          <el-input-number v-model="safetyForm.safetyStock" :min="0" :precision="0" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="safetyVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="safetySaving" @click="submitSafety">保存</el-button>
      </template>
    </el-dialog>

    <!-- 流水 -->
    <el-dialog v-model="movementsVisible" :title="`库存流水 — ${movementsSku}`" width="720px">
      <el-table :data="movements" size="small" max-height="400">
        <el-table-column prop="createdAt" label="时间" min-width="160" />
        <el-table-column prop="type" label="类型" width="100">
          <template #default="{ row }">{{ typeLabel[row.type] || row.type }}</template>
        </el-table-column>
        <el-table-column prop="delta" label="数量变化" width="100">
          <template #default="{ row }">
            <span :class="row.delta < 0 ? 'is-out' : row.delta > 0 ? 'is-in' : ''">
              {{ row.delta > 0 ? '+' : '' }}{{ row.delta }}
            </span>
          </template>
        </el-table-column>
        <el-table-column prop="refId" label="关联单号" min-width="140" />
        <el-table-column prop="note" label="备注" min-width="140" />
        <el-table-column prop="operator" label="操作人" width="90" />
      </el-table>
    </el-dialog>
  </PageContainer>
</template>

<style scoped>
.inv-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.inv-toolbar__spacer {
  flex: 1;
}
.is-low {
  color: var(--el-color-danger);
  font-weight: 600;
}
.is-in {
  color: var(--el-color-success);
}
.is-out {
  color: var(--el-color-danger);
}
</style>
