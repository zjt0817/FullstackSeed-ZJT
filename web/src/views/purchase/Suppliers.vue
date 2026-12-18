<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import PageContainer from '@/components/PageContainer.vue';
import Button from '@/components/Button.vue';
import {
  createSupplier,
  deleteSupplier,
  getSupplierCandidates,
  getSuppliers,
  importSupplierCandidates,
  updateSupplier,
  type Supplier,
  type SupplierCandidate,
} from '@/api/purchase';

/** 供应商页（ERP 阶段四）：主档维护，供采购单选择。 */
const loading = ref(false);
const rows = ref<Supplier[]>([]);
const keyword = ref('');

const visible = ref(false);
const editing = ref<Supplier | null>(null);
const saving = ref(false);
const form = ref({
  name: '',
  alibabaSellerId: '',
  contact: '',
  rating: '',
  paymentTerms: '',
  remark: '',
  isActive: true,
});

async function load() {
  loading.value = true;
  try {
    const res = await getSuppliers({ keyword: keyword.value || undefined });
    rows.value = res.list ?? [];
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editing.value = null;
  form.value = {
    name: '',
    alibabaSellerId: '',
    contact: '',
    rating: '',
    paymentTerms: '',
    remark: '',
    isActive: true,
  };
  visible.value = true;
}

function openEdit(row: Supplier) {
  editing.value = row;
  form.value = {
    name: row.name,
    alibabaSellerId: row.alibabaSellerId ?? '',
    contact: row.contact ?? '',
    rating: row.rating ?? '',
    paymentTerms: row.paymentTerms ?? '',
    remark: row.remark ?? '',
    isActive: !!row.isActive,
  };
  visible.value = true;
}

async function save() {
  if (saving.value || !form.value.name.trim()) return;
  saving.value = true;
  try {
    if (editing.value) {
      await updateSupplier(editing.value.id, form.value);
      ElMessage.success('供应商已更新');
    } else {
      await createSupplier(form.value);
      ElMessage.success('供应商已创建');
    }
    visible.value = false;
    await load();
  } finally {
    saving.value = false;
  }
}

async function remove(row: Supplier) {
  try {
    await ElMessageBox.confirm(`确定删除供应商「${row.name}」？`, '删除确认', { type: 'warning' });
  } catch {
    return;
  }
  await deleteSupplier(row.id);
  ElMessage.success('已删除');
  await load();
}

// --- 从 1688 采集记录导入候选 ---
// 采集数据较脏，先给用户确认候选列表，勾选后再导入；不自动入库。
const importVisible = ref(false);
const importLoading = ref(false);
const importing = ref(false);
const candidates = ref<SupplierCandidate[]>([]);
const selectedCandidates = ref<string[]>([]);

const candidateTableRef = ref<{
  toggleRowSelection: (row: SupplierCandidate, selected: boolean) => void;
}>();

async function openImport() {
  importVisible.value = true;
  importLoading.value = true;
  selectedCandidates.value = [];
  try {
    candidates.value = (await getSupplierCandidates()) ?? [];
    // 默认只勾选高置信度（来自明确卖家字段）且未存在的；
    // 低置信度的商品标题必须由用户核对后手动勾选
    await nextTick();
    for (const row of candidates.value) {
      if (row.confidence === 'high' && !row.alreadyExists) {
        candidateTableRef.value?.toggleRowSelection(row, true);
      }
    }
  } catch {
    candidates.value = [];
  } finally {
    importLoading.value = false;
  }
}

function openSample(row: SupplierCandidate) {
  if (row.sampleDetailUrl) window.open(row.sampleDetailUrl, '_blank', 'noopener');
}

async function submitImport() {
  if (importing.value || !selectedCandidates.value.length) return;
  importing.value = true;
  try {
    const result = await importSupplierCandidates(selectedCandidates.value);
    ElMessage.success(
      `导入完成：新建 ${result.created}，已存在 ${result.existing}，跳过 ${result.skipped}`,
    );
    importVisible.value = false;
    await load();
  } finally {
    importing.value = false;
  }
}

onMounted(() => void load());
</script>

<template>
  <PageContainer title="供应商">
    <div class="po-toolbar">
      <el-input
        v-model="keyword"
        placeholder="名称或联系人"
        size="small"
        style="width: 220px"
        clearable
        @keyup.enter="load"
        @clear="load"
      />
      <el-button size="small" @click="load">查询</el-button>
      <div class="po-toolbar__spacer" />
      <Button perm="Purchase.update" icon="Upload" @click="openImport">从 1688 采集导入</Button>
      <Button perm="Purchase.update" icon="Plus" @click="openCreate">新增供应商</Button>
    </div>

    <el-table v-loading="loading" :data="rows" size="small" empty-text="还没有供应商，点「新增供应商」">
      <el-table-column prop="name" label="供应商名称" min-width="200" />
      <el-table-column prop="contact" label="联系人" width="120" />
      <el-table-column prop="rating" label="评级" width="80" />
      <el-table-column prop="paymentTerms" label="账期" width="140" />
      <el-table-column prop="remark" label="备注" min-width="160" show-overflow-tooltip />
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <el-tag :type="row.isActive ? 'success' : 'info'" size="small">
            {{ row.isActive ? '启用' : '停用' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="140">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="openEdit(row)">编辑</el-button>
          <el-button link type="danger" size="small" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="visible" :title="editing ? '编辑供应商' : '新增供应商'" width="520px">
      <el-form label-width="90px" size="small">
        <el-form-item label="名称" required>
          <el-input v-model="form.name" placeholder="如 义乌XX供应商" />
        </el-form-item>
        <el-form-item label="1688 卖家 ID">
          <el-input v-model="form.alibabaSellerId" placeholder="可选，用于关联采集数据" />
        </el-form-item>
        <el-form-item label="联系人">
          <el-input v-model="form.contact" />
        </el-form-item>
        <el-form-item label="评级">
          <el-input v-model="form.rating" placeholder="如 A / B / C" />
        </el-form-item>
        <el-form-item label="账期">
          <el-input v-model="form.paymentTerms" placeholder="如 月结30天" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.remark" />
        </el-form-item>
        <el-form-item label="启用">
          <el-switch v-model="form.isActive" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="visible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <!-- 从 1688 采集记录导入候选供应商 -->
    <el-dialog v-model="importVisible" title="从 1688 采集导入供应商" width="720px">
      <p class="import-hint">
        从采集记录里按名称去重提取，勾选后导入。已存在的会跳过，不会重复建档。
        <b>「待确认」来自商品标题、可能是商品名而非公司名，请核对后再勾选。</b>
      </p>
      <el-table
        ref="candidateTableRef"
        v-loading="importLoading"
        :data="candidates"
        size="small"
        max-height="420"
        empty-text="采集记录里没有识别出可用的供应商名称"
        @selection-change="selectedCandidates = $event.map((r: SupplierCandidate) => r.name)"
      >
        <el-table-column type="selection" width="44" :selectable="(row: SupplierCandidate) => !row.alreadyExists" />
        <el-table-column prop="name" label="名称" min-width="220" />
        <el-table-column prop="productCount" label="采集到商品数" width="110" />
        <el-table-column label="来源" width="100">
          <template #default="{ row }">
            <el-tag v-if="row.confidence === 'high'" type="success" size="small">卖家字段</el-tag>
            <el-tag v-else type="warning" size="small">待确认</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="alibabaSellerId" label="卖家 ID" min-width="140">
          <template #default="{ row }">{{ row.alibabaSellerId || '—' }}</template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag v-if="row.alreadyExists" type="info" size="small">已存在</el-tag>
            <el-tag v-else type="success" size="small">可导入</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="样本链接" width="90">
          <template #default="{ row }">
            <el-button v-if="row.sampleDetailUrl" link type="primary" size="small" @click="openSample(row)">查看</el-button>
            <span v-else>—</span>
          </template>
        </el-table-column>
      </el-table>
      <template #footer>
        <span class="import-selected">已选 {{ selectedCandidates.length }} 个</span>
        <el-button size="small" @click="importVisible = false">取消</el-button>
        <el-button
          size="small"
          type="primary"
          :loading="importing"
          :disabled="!selectedCandidates.length"
          @click="submitImport"
        >导入选中</el-button>
      </template>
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
.import-hint {
  margin: 0 0 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.import-selected {
  margin-right: auto;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
