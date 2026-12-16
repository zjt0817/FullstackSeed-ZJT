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
