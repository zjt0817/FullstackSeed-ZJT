<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  getSkuPricing,
  getSkuPricingHistory,
  suggestSkuSalePrice,
  updateSkuPricing,
  type SkuPriceSnapshot,
} from '@/api/productCatalog';

/**
 * SKU 价格与毛利面板。
 *
 * 放在 SKU 编辑弹窗里：<el-form> 内避免用 el-form-item（这里不走表单校验），
 * 直接用 el-input-number + 自己的校验。保存按钮独立于「保存 SKU」，
 * 因为改价是独立动作（会写价格快照），混在一起会让用户以为取消编辑就不会改价。
 */
const props = defineProps<{ skuId: number | null }>();
const emit = defineEmits<{ saved: [] }>();

const loading = ref(false);
const saving = ref(false);
const pricing = reactive({
  costPrice: 0,
  headFee: 0,
  salePrice: 0,
  platformFee: 0,
});
const history = ref<SkuPriceSnapshot[]>([]);
const targetMarginRate = ref(30);
const suggestion = ref<number | null>(null);

/** 与后端 computeSkuMargin 同一公式：毛利 = 售价 − 采购价 − 头程 − 平台费 */
const grossProfit = computed(() => {
  const value =
    Number(pricing.salePrice || 0) -
    Number(pricing.costPrice || 0) -
    Number(pricing.headFee || 0) -
    Number(pricing.platformFee || 0);
  return Math.round(value * 100) / 100;
});
const marginRate = computed(() => {
  const sale = Number(pricing.salePrice || 0);
  if (sale <= 0) return 0;
  return Math.round((grossProfit.value / sale) * 10000) / 10000;
});

const isLoss = computed(() => grossProfit.value < 0);
const profitText = computed(() => {
  const sign = grossProfit.value < 0 ? '' : '';
  return `¥${sign}${grossProfit.value.toFixed(2)}`;
});
const marginText = computed(() => `${(marginRate.value * 100).toFixed(1)}%`);

async function load() {
  if (!props.skuId) return;
  loading.value = true;
  try {
    const [current, snapshots] = await Promise.all([
      getSkuPricing(props.skuId),
      getSkuPricingHistory(props.skuId, 20),
    ]);
    pricing.costPrice = Number(current.costPrice ?? 0);
    pricing.headFee = Number(current.headFee ?? 0);
    pricing.salePrice = Number(current.salePrice ?? 0);
    pricing.platformFee = Number(current.platformFee ?? 0);
    history.value = snapshots ?? [];
    suggestion.value = null;
  } catch {
    // 请求层统一提示；面板保持默认 0，不阻断 SKU 其他字段的编辑
  } finally {
    loading.value = false;
  }
}

async function save() {
  if (!props.skuId || saving.value) return;
  saving.value = true;
  try {
    await updateSkuPricing(props.skuId, {
      costPrice: Number(pricing.costPrice || 0),
      headFee: Number(pricing.headFee || 0),
      salePrice: Number(pricing.salePrice || 0),
      platformFee: Number(pricing.platformFee || 0),
    });
    ElMessage.success('价格已保存');
    emit('saved');
    await load();
  } finally {
    saving.value = false;
  }
}

async function computeSuggestion() {
  if (!props.skuId) return;
  const rate = Number(targetMarginRate.value) / 100;
  try {
    const result = await suggestSkuSalePrice(props.skuId, rate);
    suggestion.value = Number(result.suggestedSalePrice);
  } catch {
    // 请求层提示
  }
}

/** 采纳建议：只填进售价输入框，仍要用户点保存才落库 */
function adoptSuggestion() {
  if (suggestion.value === null) return;
  pricing.salePrice = suggestion.value;
  suggestion.value = null;
}

watch(() => props.skuId, () => void load(), { immediate: true });
</script>

<template>
  <div v-loading="loading" class="sku-pricing">
    <h4 class="sku-pricing__title">价格与毛利</h4>
    <p class="sku-pricing__hint">
      毛利 = 售价 − 采购价 − 头程 − 平台费。改价会生成一条价格快照，历史可查。
    </p>

    <div class="sku-pricing__grid">
      <label>
        <span>采购价（¥）</span>
        <el-input-number v-model="pricing.costPrice" :min="0" :precision="2" size="small" controls-position="right" />
      </label>
      <label>
        <span>头程（¥）</span>
        <el-input-number v-model="pricing.headFee" :min="0" :precision="2" size="small" controls-position="right" />
      </label>
      <label>
        <span>平台费（¥）</span>
        <el-input-number v-model="pricing.platformFee" :min="0" :precision="2" size="small" controls-position="right" />
      </label>
      <label>
        <span>售价（¥）</span>
        <el-input-number v-model="pricing.salePrice" :min="0" :precision="2" size="small" controls-position="right" />
      </label>
    </div>

    <div class="sku-pricing__summary" :class="{ 'is-loss': isLoss }">
      <span>毛利 <b>{{ profitText }}</b></span>
      <span>毛利率 <b>{{ marginText }}</b></span>
      <span v-if="isLoss" class="sku-pricing__warn">亏损</span>
      <span v-if="!pricing.salePrice" class="sku-pricing__warn">尚未定价</span>
    </div>

    <div class="sku-pricing__actions">
      <el-button size="small" type="primary" :loading="saving" :disabled="!skuId" @click="save">保存价格</el-button>
    </div>

    <div class="sku-pricing__suggest">
      <span>按目标毛利率反推售价：</span>
      <el-input-number v-model="targetMarginRate" :min="0" :max="99" :precision="0" size="small" controls-position="right" style="width: 110px" />
      <span>%</span>
      <el-button size="small" :disabled="!skuId" @click="computeSuggestion">计算建议价</el-button>
      <template v-if="suggestion !== null">
        <span>建议售价：<b>¥{{ suggestion.toFixed(2) }}</b></span>
        <el-button size="small" link type="primary" @click="adoptSuggestion">填入售价</el-button>
      </template>
    </div>

    <details v-if="history.length" class="sku-pricing__history">
      <summary>价格历史（{{ history.length }} 条）</summary>
      <el-table :data="history" size="small" max-height="220">
        <el-table-column prop="salePrice" label="售价" width="90" />
        <el-table-column prop="costPrice" label="采购价" width="90" />
        <el-table-column prop="headFee" label="头程" width="80" />
        <el-table-column prop="platformFee" label="平台费" width="90" />
        <el-table-column prop="grossProfit" label="毛利" width="90" />
        <el-table-column label="毛利率" width="90">
          <template #default="{ row }">{{ (row.marginRate * 100).toFixed(1) }}%</template>
        </el-table-column>
        <el-table-column prop="changedBy" label="改价人" width="90" />
        <el-table-column prop="createdAt" label="时间" min-width="150" />
      </el-table>
    </details>
  </div>
</template>

<style scoped>
.sku-pricing {
  margin-top: 16px;
  padding: 14px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
}
.sku-pricing__title {
  margin: 0 0 6px;
  font-size: 14px;
}
.sku-pricing__hint {
  margin: 0 0 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.sku-pricing__grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 12px;
}
.sku-pricing__grid label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  color: var(--el-text-color-regular);
}
.sku-pricing__summary {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 10px 12px;
  margin-bottom: 10px;
  font-size: 13px;
  background: var(--el-fill-color-light);
  border-radius: 6px;
}
.sku-pricing__summary b {
  font-variant-numeric: tabular-nums;
}
.sku-pricing__summary.is-loss {
  background: var(--el-color-danger-light-9);
  color: var(--el-color-danger);
}
.sku-pricing__warn {
  padding: 1px 6px;
  font-size: 12px;
  color: var(--el-color-warning);
  border: 1px solid currentcolor;
  border-radius: 4px;
}
.sku-pricing__actions {
  display: flex;
  gap: 8px;
  margin-bottom: 10px;
}
.sku-pricing__suggest {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 13px;
  color: var(--el-text-color-regular);
}
.sku-pricing__history {
  margin-top: 10px;
  font-size: 12px;
}
.sku-pricing__history summary {
  cursor: pointer;
  color: var(--el-text-color-secondary);
}
</style>
