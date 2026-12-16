import request from '@/utils/request';

export interface ProductImportResult {
  importedCount: number;
  errors: Array<{ row: number; message: string }>;
}

export function downloadProductTemplate() {
  return request.get<unknown, Blob>('/products/template', { responseType: 'blob' });
}

/**
 * 导出产品与 SKU。
 *
 * 后端按关键字 / 启用状态过滤，导出的就是列表页当前筛选结果，
 * 不是全库——所以要把当前查询条件带上，否则用户会拿到一份「看起来少了数据」的表。
 *
 * 返回 `{ blob, filename }`：文件名由后端生成（带行数与时间戳），
 * 前端再拼一个固定名字会让同事手里的多份文件分不清。
 */
export async function exportProducts(params: {
  keyword?: string;
  isEnabled?: boolean;
}): Promise<{ blob: Blob; filename: string }> {
  const response = await request.get<unknown, Blob>('/products/export', {
    responseType: 'blob',
    timeout: 120000,
    params: {
      ...(params.keyword ? { keyword: params.keyword } : {}),
      ...(params.isEnabled === undefined ? {} : { isEnabled: params.isEnabled }),
    },
  });
  return { blob: response, filename: productExportFilename() };
}

/** 后端 Content-Disposition 里的文件名拿不到（axios 只回 blob），前端补一个可读的 */
function productExportFilename() {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
    now.getDate(),
  )}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `产品导出-${stamp}.xlsx`;
}

export function importProducts(file: File) {
  const data = new FormData();
  data.append('file', file);
  return request.post<unknown, ProductImportResult>('/products/import', data, { timeout: 120000 });
}

export interface Product {
  id: number;
  productCode: string;
  name: string;
  aliases: string[] | null;
  category: string;
  description: string | null;
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductSku {
  id: number;
  productId: number;
  productName?: string;
  productCode?: string;
  skuCode: string;
  name: string;
  specifications: Record<string, unknown>;
  isEnabled: boolean;
  /** 采购价（人民币） */
  costPrice?: number;
  /** 头程费用（人民币） */
  headFee?: number;
  /** 售价（人民币） */
  salePrice?: number;
  /** 平台费用（人民币） */
  platformFee?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProductOption {
  id: number;
  productCode: string;
  name: string;
}

export interface ProductListResult {
  list: Product[];
  total: number;
}

export interface ProductSkuListResult {
  list: ProductSku[];
  total: number;
}

export interface QueryProductParams {
  page?: number;
  pageSize?: number;
  keyword?: string;
  isEnabled?: boolean | '';
}

export interface QueryProductSkuParams extends QueryProductParams {
  productId?: number | '';
}

export interface ProductForm {
  productCode: string;
  name: string;
  aliases?: string[];
  category?: string;
  description?: string;
  isEnabled: boolean;
}

export interface ProductSkuForm {
  productId: number;
  skuCode?: string;
  name?: string;
  specifications: Record<string, unknown>;
  isEnabled: boolean;
}

export function getNextSkuCode(productId: number) {
  return request.get<unknown, { skuCode: string }>(`/products/${productId}/next-sku-code`);
}

export function getProducts(params: QueryProductParams) {
  return request.get<unknown, ProductListResult>('/products', { params });
}

export function getProductOptions() {
  return request.get<unknown, ProductOption[]>('/products/options');
}

export function getProduct(id: number) {
  return request.get<unknown, Product>(`/products/${id}`);
}

export function createProduct(data: ProductForm) {
  return request.post<unknown, Product>('/products', data);
}

export function updateProduct(id: number, data: Partial<ProductForm>) {
  return request.patch<unknown, Product>(`/products/${id}`, data);
}

export function deleteProduct(id: number) {
  return request.delete<unknown, { id: number }>(`/products/${id}`);
}

export function batchDeleteProducts(ids: Array<number | string>) {
  return request.post<unknown, { ids: number[] }>('/products/batch-delete', {
    ids: ids.map(Number),
  });
}

export function getProductSkus(params: QueryProductSkuParams) {
  return request.get<unknown, ProductSkuListResult>('/product-skus', { params });
}

export function getProductSku(id: number) {
  return request.get<unknown, ProductSku>(`/product-skus/${id}`);
}

export function createProductSku(data: ProductSkuForm) {
  return request.post<unknown, ProductSku>('/product-skus', data);
}

export function updateProductSku(id: number, data: ProductSkuForm) {
  return request.patch<unknown, ProductSku>(`/product-skus/${id}`, data);
}

export function deleteProductSku(id: number) {
  return request.delete<unknown, { id: number }>(`/product-skus/${id}`);
}

export function batchDeleteProductSkus(ids: Array<number | string>) {
  return request.post<unknown, { ids: number[] }>('/product-skus/batch-delete', {
    ids: ids.map(Number),
  });
}

/**
 * SKU 价格与毛利。
 *
 * 与产品库页面上的「毛利」列口径一致：毛利 = 售价 − 采购价 − 头程 − 平台费。
 * 亏损时 grossProfit 为负数，界面要原样显示而不是截成 0。
 */
export interface SkuPricing {
  skuId: number;
  costPrice: number;
  headFee: number;
  salePrice: number;
  platformFee: number;
  grossProfit: number;
  marginRate: number;
}

export interface SkuPricingInput {
  costPrice?: number;
  headFee?: number;
  salePrice?: number;
  platformFee?: number;
}

export interface SkuPriceSnapshot {
  id: number;
  skuId: number;
  costPrice: number;
  headFee: number;
  salePrice: number;
  platformFee: number;
  marginRate: number;
  grossProfit: number;
  changedBy: string;
  createdAt: string;
}

export interface SkuPriceSuggestion {
  skuId: number;
  totalCost: number;
  targetMarginRate: number;
  suggestedSalePrice: number;
  currentMarginRate: number;
}

export function getSkuPricing(skuId: number) {
  return request.get<unknown, SkuPricing>(`/product-skus/${skuId}/pricing`);
}

export function updateSkuPricing(skuId: number, data: SkuPricingInput) {
  return request.put<unknown, SkuPricing & { snapshot: unknown }>(`/product-skus/${skuId}/pricing`, data);
}

export function getSkuPricingHistory(skuId: number, limit = 50) {
  return request.get<unknown, SkuPriceSnapshot[]>(`/product-skus/${skuId}/pricing-history`, {
    params: { limit },
  });
}

export function suggestSkuSalePrice(skuId: number, targetMarginRate: number) {
  return request.post<unknown, SkuPriceSuggestion>(`/product-skus/${skuId}/pricing/suggest`, {
    targetMarginRate,
  });
}