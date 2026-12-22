import request from '@/utils/request';

/** 供应商与采购单（ERP 阶段四） */

export interface Supplier {
  id: number;
  name: string;
  alibabaSellerId: string | null;
  contact: string | null;
  rating: string | null;
  paymentTerms: string | null;
  remark: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierForm {
  name: string;
  alibabaSellerId?: string;
  contact?: string;
  rating?: string;
  paymentTerms?: string;
  remark?: string;
  isActive?: boolean;
}

export function getSuppliers(params: { keyword?: string; isActive?: boolean } = {}) {
  return request.get<unknown, { list: Supplier[]; total: number }>('/suppliers', { params });
}

export function createSupplier(data: SupplierForm) {
  return request.post<unknown, Supplier>('/suppliers', data);
}

export function updateSupplier(id: number, data: Partial<SupplierForm>) {
  return request.patch<unknown, Supplier>(`/suppliers/${id}`, data);
}

export function deleteSupplier(id: number) {
  return request.delete<unknown, { id: number }>(`/suppliers/${id}`);
}

/** 从 1688 采集记录提取的候选供应商（未入库） */
export interface SupplierCandidate {
  name: string;
  alibabaSellerId: string | null;
  productCount: number;
  sampleOfferId: string | null;
  sampleDetailUrl: string | null;
  /** high=明确卖家字段；low=来自商品标题，需人工确认 */
  confidence: 'high' | 'low';
  alreadyExists: boolean;
}

export function getSupplierCandidates() {
  return request.get<unknown, SupplierCandidate[]>('/suppliers/candidates');
}

export function importSupplierCandidates(names: string[]) {
  return request.post<
    unknown,
    { created: number; skipped: number; existing: number; createdNames: string[] }
  >('/suppliers/import-candidates', { names });
}

export interface PurchaseOrderItem {
  id: number;
  poId: number;
  skuCode: string;
  productName: string;
  quantity: number;
  unitCost: number;
  receivedQty: number;
  /** 已退货数量 */
  returnedQty: number;
}

export interface PurchaseOrder {
  id: number;
  poNo: string;
  supplierId: number | null;
  status: 'draft' | 'ordered' | 'received' | 'cancelled' | string;
  totalAmount: number;
  /** 税率（百分比，13 = 13%）；金额为含税金额 */
  taxRate?: number;
  warehouse: string;
  remark: string;
  orderedAt: string | null;
  receivedAt: string | null;
  createdAt: string;
  items?: PurchaseOrderItem[];
}

export interface CreatePurchaseOrderInput {
  poNo: string;
  supplierId?: number;
  warehouse?: string;
  remark?: string;
  taxRate?: number;
  items: Array<{ skuCode: string; productName?: string; quantity: number; unitCost: number }>;
}

export function getPurchaseOrders(params: {
  status?: string;
  supplierId?: number;
  keyword?: string;
  page?: number;
  pageSize?: number;
} = {}) {
  return request.get<unknown, { list: PurchaseOrder[]; total: number }>('/purchase-orders', { params });
}

export function getPurchaseOrder(id: number) {
  return request.get<unknown, PurchaseOrder & { items: PurchaseOrderItem[] }>(`/purchase-orders/${id}`);
}

export function createPurchaseOrder(data: CreatePurchaseOrderInput) {
  return request.post<unknown, PurchaseOrder>('/purchase-orders', data);
}

export function markPurchaseOrdered(id: number) {
  return request.post<unknown, PurchaseOrder>(`/purchase-orders/${id}/order`);
}

export function receivePurchaseOrder(
  id: number,
  data: { items?: Array<{ itemId: number; quantity: number }>; warehouse?: string; remark?: string } = {},
) {
  return request.post<unknown, PurchaseOrder>(`/purchase-orders/${id}/receive`, data);
}

export function cancelPurchaseOrder(id: number) {
  return request.patch<unknown, PurchaseOrder>(`/purchase-orders/${id}/status`, { status: 'cancelled' });
}

/** 设置采购单税率（百分比 0–100） */
export function setPurchaseOrderTaxRate(id: number, taxRate: number) {
  return request.patch<unknown, PurchaseOrder>(`/purchase-orders/${id}/tax-rate`, { taxRate });
}

export interface PurchaseReturn {
  id: number;
  code: string;
  poId: number;
  poNo: string;
  warehouse: string;
  totalQty: number;
  totalAmount: number;
  remark: string;
  createdBy: string;
  createdAt: string;
}

/** 采购退货：按已入库未退的数量退，扣库并冲减应付 */
export function returnPurchaseOrder(
  id: number,
  data: { items: Array<{ itemId: number; quantity: number }>; remark?: string },
) {
  return request.post<unknown, PurchaseReturn>(`/purchase-orders/${id}/return`, data);
}
