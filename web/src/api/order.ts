import request from '@/utils/request';

/** 订单（ERP 阶段二）——对应后端 /orders 接口 */
export interface SalesOrder {
  id: number;
  platform: string;
  shopId: number;
  platformOrderId: string;
  status: 'pending' | 'paid' | 'shipped' | 'completed' | 'cancelled' | string;
  buyerName: string | null;
  totalAmount: number;
  currency: string;
  /** 税率（百分比，13 = 13%）；金额为含税金额 */
  taxRate?: number;
  orderedAt: string | null;
  paidAt: string | null;
  shippedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SalesOrderItem {
  id: number;
  orderId: number;
  skuCode: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  costPriceSnapshot: number;
  /** 已退货数量 */
  returnedQty?: number;
  grossProfit?: number;
}

export interface OrderListResult {
  list: SalesOrder[];
  total: number;
}

export function getOrders(params: {
  page?: number;
  pageSize?: number;
  status?: string;
  keyword?: string;
}) {
  return request.get<unknown, OrderListResult>('/orders', { params });
}

export function getOrder(id: number) {
  return request.get<unknown, SalesOrder & { items: SalesOrderItem[] }>(`/orders/${id}`);
}

export function syncOrders(data: { shopId?: number; maxPages?: number; pageSize?: number } = {}) {
  return request.post<
    unknown,
    { scanned: number; created: number; updated: number; skipped: Array<{ platformOrderId: string; reason: string }> }
  >('/orders/sync', data, { timeout: 300000 });
}

export function getOrderSummary() {
  return request.get<unknown, Array<{ status: string; count: number; amount: number }>>(
    '/orders/summary',
  );
}

export interface SalesReturn {
  id: number;
  code: string;
  orderId: number;
  platformOrderId: string;
  warehouse: string;
  totalQty: number;
  totalAmount: number;
  totalCost: number;
  remark: string;
  createdBy: string;
  createdAt: string;
}

/** 销售退货：按已发货未退数量退（回补库存、冲减应收） */
export function returnOrder(
  id: number,
  data: { items: Array<{ itemId: number; quantity: number }>; remark?: string },
) {
  return request.post<unknown, SalesReturn>(`/orders/${id}/return`, data);
}

/** 导出订单明细（Excel）。带上当前筛选条件，导出的就是正在看的那批。 */
export async function exportOrders(params: { status?: string; keyword?: string; taxRate?: number } = {}): Promise<{
  blob: Blob;
  filename: string;
}> {
  const blob = await request.get<unknown, Blob>('/orders/export', {
    responseType: 'blob',
    timeout: 120000,
    params: {
      ...(params.status ? { status: params.status } : {}),
      ...(params.keyword ? { keyword: params.keyword } : {}),
      ...(params.taxRate ? { taxRate: params.taxRate } : {}),
    },
  });
  return { blob, filename: `订单明细-${stamp()}.xlsx` };
}

/** 设置订单税率（百分比 0–100） */
export function setOrderTaxRate(id: number, taxRate: number) {
  return request.patch<unknown, SalesOrder>(`/orders/${id}/tax-rate`, { taxRate });
}

function stamp() {
  const now = new Date();
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}
