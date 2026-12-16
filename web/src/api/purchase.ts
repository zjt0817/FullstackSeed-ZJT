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

export interface PurchaseOrderItem {
  id: number;
  poId: number;
  skuCode: string;
  productName: string;
  quantity: number;
  unitCost: number;
  receivedQty: number;
}

export interface PurchaseOrder {
  id: number;
  poNo: string;
  supplierId: number | null;
  status: 'draft' | 'ordered' | 'received' | 'cancelled' | string;
  totalAmount: number;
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
