<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import PageContainer from '@/components/PageContainer.vue';
import Button from '@/components/Button.vue';
import {
  cancelPurchaseOrder,
  createPurchaseOrder,
  getPurchaseOrder,
  getPurchaseOrders,
  getSuppliers,
  markPurchaseOrdered,
  receivePurchaseOrder,
  returnPurchaseOrder,
  setPurchaseOrderTaxRate,
  type PurchaseOrder,
  type PurchaseOrderItem,
  type Supplier,
} from '@/api/purchase';

/**
 * 采购单页（ERP 阶段四）。
 *
 * 状态机：草稿 → 已下单 → 已入库（可分批）/ 已取消。
 * 「入库」不是一次点击就完 —— 分批到货要逐行填数量，界面给每一行一个输入框。
 */
const loading = ref(false);
const rows = ref<PurchaseOrder[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(10);
const status = ref('');
const keyword = ref('');
const suppliers = ref<Supplier[]>([]);

const createVisible = ref(false);
const creating = ref(false);
const createForm = ref({
  poNo: '',
  supplierId: undefined as number | undefined,
  warehouse: 'default',
  taxRate: 0,
  remark: '',
  items: [{ skuCode: '', productName: '', quantity: 1, unitCost: 0 }],
});

const detailVisible = ref(false);
const detail = ref<(PurchaseOrder & { items: PurchaseOrderItem[] }) | null>(null);
const detailLoading = ref(false);
const receiveQty = ref<Record<number, number>>({});
const receiving = ref(false);
const returnQty = ref<Record<number, number>>({});
const returning = ref(false);
const detailTaxRate = ref(0);
const savingTaxRate = ref(false);

const statusLabel: Record<string, string> = {
  draft: '草稿',
  ordered: '已下单',
  received: '已入库',
  cancelled: '已取消',
};
const statusType: Record<string, string> = {
  draft: 'info',
  ordered: 'warning',
  received: 'success',
  cancelled: 'danger',
};

async function load() {
  loading.value = true;
  try {
    const res = await getPurchaseOrders({
      status: status.value || undefined,
      keyword: keyword.value || undefined,
      page: page.value,
      pageSize: pageSize.value,
    });
    rows.value = res.list ?? [];
    total.value = res.total ?? 0;
  } finally {
    loading.value = false;
  }
}

async function loadSuppliers() {
  try {
    const res = await getSuppliers();
    suppliers.value = res.list ?? [];
  } catch {
    suppliers.value = [];
  }
}

function openCreate() {
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  createForm.value = {
    poNo: `PO-${stamp}`,
    supplierId: undefined,
    warehouse: 'default',
    taxRate: 0,
    remark: '',
    items: [{ skuCode: '', productName: '', quantity: 1, unitCost: 0 }],
  };
  createVisible.value = true;
}

function addItemRow() {
  createForm.value.items.push({ skuCode: '', productName: '', quantity: 1, unitCost: 0 });
}

function removeItemRow(index: number) {
  createForm.value.items.splice(index, 1);
}

async function submitCreate() {
  if (creating.value) return;
  const items = createForm.value.items.filter((item) => item.skuCode.trim() && item.quantity > 0);
  if (!createForm.value.poNo.trim() || !items.length) {
    ElMessage.warning('请填写采购单号和至少一条有效明细');
    return;
  }
  creating.value = true;
  try {
    await createPurchaseOrder({
      poNo: createForm.value.poNo.trim(),
      supplierId: createForm.value.supplierId,
      warehouse: createForm.value.warehouse || 'default',
      remark: createForm.value.remark,
      taxRate: Number(createForm.value.taxRate) || 0,
      items: items.map((item) => ({
        skuCode: item.skuCode.trim(),
        productName: item.productName?.trim() || '',
        quantity: Number(item.quantity),
        unitCost: Number(item.unitCost) || 0,
      })),
    });
    ElMessage.success('采购单已创建');
    createVisible.value = false;
    await load();
  } finally {
    creating.value = false;
  }
}

async function openDetail(row: PurchaseOrder) {
  detailVisible.value = true;
  detailLoading.value = true;
  try {
    detail.value = await getPurchaseOrder(row.id);
    detailTaxRate.value = Number(detail.value.taxRate) || 0;
    receiveQty.value = {};
    returnQty.value = {};
    for (const item of detail.value.items ?? []) {
      receiveQty.value[item.id] = Math.max(Number(item.quantity) - Number(item.receivedQty), 0);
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
    await setPurchaseOrderTaxRate(detail.value.id, Number(detailTaxRate.value) || 0);
    ElMessage.success('税率已保存');
    await openDetail(detail.value);
    await load();
  } finally {
    savingTaxRate.value = false;
  }
}

async function markOrdered(row: PurchaseOrder) {
  await markPurchaseOrdered(row.id);
  ElMessage.success('已标记为已下单');
  await load();
  if (detailVisible.value && detail.value?.id === row.id) await openDetail(row);
}

async function receiveAll() {
  if (!detail.value || receiving.value) return;
  receiving.value = true;
  try {
    await receivePurchaseOrder(detail.value.id, {});
    ElMessage.success('入库完成');
    await load();
    await openDetail(detail.value);
  } finally {
    receiving.value = false;
  }
}

async function receivePartial() {
  if (!detail.value || receiving.value) return;
  const items = (detail.value.items ?? [])
    .map((item) => ({ itemId: item.id, quantity: Number(receiveQty.value[item.id] ?? 0) }))
    .filter((item) => item.quantity > 0);
  if (!items.length) {
    ElMessage.warning('没有填写入库数量');
    return;
  }
  receiving.value = true;
  try {
    await receivePurchaseOrder(detail.value.id, { items });
    ElMessage.success('入库完成');
    await load();
    await openDetail(detail.value);
  } finally {
    receiving.value = false;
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
      `确认退 ${items.reduce((s, i) => s + i.quantity, 0)} 件？退货会扣减在库并冲减应付。`,
      '退货确认',
      { type: 'warning' },
    );
  } catch {
    return;
  }
  returning.value = true;
  try {
    await returnPurchaseOrder(detail.value.id, { items });
    ElMessage.success('退货完成');
    await load();
    await openDetail(detail.value);
  } finally {
    returning.value = false;
  }
}

async function cancelOrder(row: PurchaseOrder) {
  try {
    await ElMessageBox.confirm(`确定取消采购单 ${row.poNo}？`, '取消确认', { type: 'warning' });
  } catch {
    return;
  }
  await cancelPurchaseOrder(row.id);
  ElMessage.success('已取消');
  await load();
}

function search() {
  page.value = 1;
  void load();
}

onMounted(() => {
  void load();
  void loadSuppliers();
});
</script>

<template>
  <PageContainer title="采购单">
    <div class="po-toolbar">
      <el-select v-model="status" size="small" style="width: 130px" @change="search">
        <el-option label="全部状态" value="" />
        <el-option label="草稿" value="draft" />
        <el-option label="已下单" value="ordered" />
        <el-option label="已入库" value="received" />
        <el-option label="已取消" value="cancelled" />
      </el-select>
      <el-input
        v-model="keyword"
        placeholder="采购单号"
        size="small"
        style="width: 200px"
        clearable
        @keyup.enter="search"
        @clear="search"
      />
      <el-button size="small" @click="search">查询</el-button>
      <div class="po-toolbar__spacer" />
      <Button perm="Purchase.update" icon="Plus" @click="openCreate">新建采购单</Button>
    </div>

    <el-table v-loading="loading" :data="rows" size="small" empty-text="还没有采购单">
      <el-table-column prop="poNo" label="采购单号" min-width="170" />
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag size="small" :type="statusType[row.status] || 'info'">
            {{ statusLabel[row.status] || row.status }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="金额" width="110">
        <template #default="{ row }">¥{{ Number(row.totalAmount).toFixed(2) }}</template>
      </el-table-column>
      <el-table-column prop="warehouse" label="仓库" width="100" />
      <el-table-column prop="orderedAt" label="下单时间" min-width="160" />
      <el-table-column prop="receivedAt" label="入库时间" min-width="160" />
      <el-table-column label="操作" width="150">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="openDetail(row)">详情</el-button>
          <el-button v-if="row.status === 'draft'" link type="primary" size="small" @click="markOrdered(row)">下单</el-button>
          <el-button v-if="row.status === 'draft' || row.status === 'ordered'" link type="danger" size="small" @click="cancelOrder(row)">取消</el-button>
        </template>
      </el-table-column>
    </el-table>

    <div class="po-pager">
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

    <!-- 新建 -->
    <el-dialog v-model="createVisible" title="新建采购单" width="760px">
      <el-form label-width="90px" size="small">
        <el-form-item label="采购单号" required>
          <el-input v-model="createForm.poNo" />
        </el-form-item>
        <el-form-item label="供应商">
          <el-select v-model="createForm.supplierId" placeholder="可选" clearable style="width: 240px">
            <el-option v-for="s in suppliers" :key="s.id" :label="s.name" :value="s.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="仓库">
          <el-input v-model="createForm.warehouse" style="width: 200px" />
        </el-form-item>
        <el-form-item label="税率">
          <el-input-number v-model="createForm.taxRate" :min="0" :max="100" :precision="2" size="small" style="width: 120px" />
          <span class="po-items__hint" style="margin-left: 8px">%（金额为含税价，默认 0）</span>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="createForm.remark" />
        </el-form-item>
      </el-form>

      <div class="po-items">
        <div class="po-items__head">
          <span>明细</span>
          <Button size="small" icon="Plus" @click="addItemRow">添加一行</Button>
        </div>
        <div v-for="(item, index) in createForm.items" :key="index" class="po-items__row">
          <el-input v-model="item.skuCode" placeholder="SKU 编码" size="small" />
          <el-input v-model="item.productName" placeholder="商品名称" size="small" />
          <el-input-number v-model="item.quantity" :min="1" :precision="0" size="small" style="width: 100px" />
          <el-input-number v-model="item.unitCost" :min="0" :precision="2" size="small" style="width: 110px" />
          <el-button link type="danger" size="small" @click="removeItemRow(index)">删</el-button>
        </div>
        <div class="po-items__hint">列依次为：SKU 编码 / 商品名称 / 数量 / 单价（元）</div>
      </div>

      <template #footer>
        <el-button size="small" @click="createVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="creating" @click="submitCreate">创建</el-button>
      </template>
    </el-dialog>

    <!-- 详情 -->
    <el-dialog v-model="detailVisible" title="采购单详情" width="820px">
      <div v-loading="detailLoading">
        <template v-if="detail">
          <div class="po-detail__head">
            <span>单号：<b>{{ detail.poNo }}</b></span>
            <span>状态：<b>{{ statusLabel[detail.status] || detail.status }}</b></span>
            <span>金额：<b>¥{{ Number(detail.totalAmount).toFixed(2) }}</b></span>
            <span>仓库：<b>{{ detail.warehouse }}</b></span>
            <span class="po-detail__tax">
              税率
              <el-input-number
                v-model="detailTaxRate"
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
          <div v-if="Number(detailTaxRate) > 0" class="po-detail__hint" style="margin-bottom: 10px">
            不含税金额 ¥{{ (Number(detail.totalAmount) / (1 + Number(detailTaxRate) / 100)).toFixed(2) }} ·
            税额 ¥{{ (Number(detail.totalAmount) - Number(detail.totalAmount) / (1 + Number(detailTaxRate) / 100)).toFixed(2) }}
          </div>

          <el-table :data="detail.items" size="small">
            <el-table-column prop="skuCode" label="SKU 编码" min-width="150" />
            <el-table-column prop="productName" label="商品" min-width="160" show-overflow-tooltip />
            <el-table-column prop="quantity" label="采购数量" width="80" />
            <el-table-column prop="receivedQty" label="已入库" width="80" />
            <el-table-column prop="returnedQty" label="已退货" width="80" />
            <el-table-column label="单价" width="90">
              <template #default="{ row }">¥{{ Number(row.unitCost).toFixed(2) }}</template>
            </el-table-column>
            <el-table-column v-if="detail.status === 'ordered'" label="本次入库" width="120">
              <template #default="{ row }">
                <el-input-number
                  v-model="receiveQty[row.id]"
                  :min="0"
                  :max="Number(row.quantity) - Number(row.receivedQty)"
                  :precision="0"
                  size="small"
                  style="width: 100px"
                />
              </template>
            </el-table-column>
            <el-table-column
              v-if="detail.status === 'ordered' || detail.status === 'received'"
              label="本次退货"
              width="120"
            >
              <template #default="{ row }">
                <el-input-number
                  v-model="returnQty[row.id]"
                  :min="0"
                  :max="Number(row.receivedQty) - Number(row.returnedQty || 0)"
                  :precision="0"
                  size="small"
                  style="width: 100px"
                  :disabled="Number(row.receivedQty) - Number(row.returnedQty || 0) <= 0"
                />
              </template>
            </el-table-column>
          </el-table>

          <div v-if="detail.status === 'ordered'" class="po-detail__actions">
            <el-button size="small" :loading="receiving" @click="receivePartial">按填写数量入库</el-button>
            <el-button size="small" type="primary" :loading="receiving" @click="receiveAll">全部剩余入库</el-button>
          </div>
          <div
            v-if="detail.status === 'ordered' || detail.status === 'received'"
            class="po-detail__actions"
          >
            <el-button size="small" type="danger" plain :loading="returning" @click="submitReturn">
              按填写数量退货
            </el-button>
            <span class="po-detail__hint">退货扣减在库并冲减应付；可退数量 = 已入库 − 已退货</span>
          </div>
        </template>
      </div>
    </el-dialog>
  </PageContainer>
</template>

<style scoped>
.po-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.po-toolbar__spacer {
  flex: 1;
}
.po-pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}
.po-items {
  margin-top: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--el-border-color-lighter);
}
.po-items__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
  font-size: 13px;
}
.po-items__row {
  display: grid;
  grid-template-columns: 1.4fr 1.4fr 100px 110px 40px;
  gap: 8px;
  margin-bottom: 8px;
}
.po-items__hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.po-detail__head {
  display: flex;
  gap: 22px;
  margin-bottom: 12px;
  font-size: 13px;
  align-items: center;
  flex-wrap: wrap;
}
.po-detail__tax {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.po-detail__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}
.po-detail__hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
