<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import PageContainer from '@/components/PageContainer.vue';
import Button from '@/components/Button.vue';
import {
  createFinanceEntry,
  getFinanceEntries,
  type FinanceEntry,
} from '@/api/finance';

/**
 * 财务流水页（ERP 阶段五）。
 *
 * 只读流水 + 手工登记实际收/付款。应收/应付由订单与采购单自动产生，
 * 不在这里手工改 —— 避免财务数据和业务数据对不上。
 */
const loading = ref(false);
const rows = ref<FinanceEntry[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const entryType = ref('');

const visible = ref(false);
const saving = ref(false);
const form = ref({
  direction: 'in' as 'in' | 'out',
  amount: 0,
  remark: '',
});

const typeLabel: Record<string, string> = {
  receivable: '应收',
  payable: '应付',
  actual: '实际收付',
};
const typeTag: Record<string, string> = {
  receivable: 'success',
  payable: 'warning',
  actual: 'info',
};

async function load() {
  loading.value = true;
  try {
    const res = await getFinanceEntries({
      entryType: entryType.value || undefined,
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
  form.value = { direction: 'in', amount: 0, remark: '' };
  visible.value = true;
}

async function submit() {
  if (saving.value) return;
  if (!(Number(form.value.amount) > 0)) {
    ElMessage.warning('金额必须大于 0');
    return;
  }
  saving.value = true;
  try {
    await createFinanceEntry(form.value);
    ElMessage.success('已登记');
    visible.value = false;
    await load();
  } finally {
    saving.value = false;
  }
}

function search() {
  page.value = 1;
  void load();
}

onMounted(() => void load());
</script>

<template>
  <PageContainer title="财务流水">
    <div class="fin-toolbar">
      <el-select v-model="entryType" size="small" style="width: 140px" @change="search">
        <el-option label="全部类型" value="" />
        <el-option label="应收" value="receivable" />
        <el-option label="应付" value="payable" />
        <el-option label="实际收付" value="actual" />
      </el-select>
      <div class="fin-toolbar__spacer" />
      <Button perm="Sourcing.update" icon="Plus" @click="openCreate">登记收款/付款</Button>
    </div>

    <el-table v-loading="loading" :data="rows" size="small" empty-text="还没有财务流水">
      <el-table-column label="类型" width="100">
        <template #default="{ row }">
          <el-tag size="small" :type="typeTag[row.entryType] || 'info'">
            {{ typeLabel[row.entryType] || row.entryType }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="方向" width="90">
        <template #default="{ row }">
          <el-tag v-if="row.direction === 'in'" type="success" size="small">收款</el-tag>
          <el-tag v-else-if="row.direction === 'out'" type="warning" size="small">付款</el-tag>
          <span v-else>—</span>
        </template>
      </el-table-column>
      <el-table-column prop="refId" label="关联单号" min-width="170" />
      <el-table-column label="金额" width="120">
        <template #default="{ row }">¥{{ Number(row.amount).toFixed(2) }}</template>
      </el-table-column>
      <el-table-column prop="remark" label="备注" min-width="200" show-overflow-tooltip />
      <el-table-column prop="occurredAt" label="发生时间" min-width="160" />
    </el-table>

    <div class="fin-pager">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        layout="total, prev, pager, next"
        small
        @current-change="load"
      />
    </div>

    <el-dialog v-model="visible" title="登记收款/付款" width="440px">
      <el-form label-width="80px" size="small">
        <el-form-item label="方向">
          <el-radio-group v-model="form.direction">
            <el-radio label="in">收款</el-radio>
            <el-radio label="out">付款</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="金额">
          <el-input-number v-model="form.amount" :min="0" :precision="2" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.remark" placeholder="如 客户回款 / 付供应商货款" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="visible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="submit">保存</el-button>
      </template>
    </el-dialog>
  </PageContainer>
</template>

<style scoped>
.fin-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.fin-toolbar__spacer {
  flex: 1;
}
.fin-pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}
</style>
