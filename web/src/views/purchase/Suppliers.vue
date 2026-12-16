<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import PageContainer from '@/components/PageContainer.vue';
import Button from '@/components/Button.vue';
import {
  createSupplier,
  deleteSupplier,
  getSuppliers,
  updateSupplier,
  type Supplier,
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
      <Button perm="Sourcing.update" icon="Plus" @click="openCreate">新增供应商</Button>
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
</style>
