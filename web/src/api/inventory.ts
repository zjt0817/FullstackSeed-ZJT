import request from '@/utils/request';

/** 库存（ERP 阶段三）——对应后端 /inventory 接口 */
export interface SkuInventory {
  id: number;
  skuCode: string;
  warehouse: string;
  onHand: number;
  reserved: number;
  inTransit: number;
  safetyStock: number;
  /** 后端算好的可用量 = onHand − reserved */
  available?: number;
  isLowStock?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryMovement {
  id: number;
  skuCode: string;
  warehouse: string;
  delta: number;
  type: string;
  refId: string;
  note: string;
  operator: string;
  createdAt: string;
}

export function getInventory(params: {
  skuCode?: string;
  warehouse?: string;
  lowStockOnly?: boolean;
} = {}) {
  return request.get<unknown, SkuInventory[]>('/inventory', { params });
}

export function inboundInventory(data: {
  skuCode: string;
  warehouse?: string;
  quantity: number;
  type?: 'purchase_in' | 'return' | 'manual_adjust';
  refId?: string;
  note?: string;
}) {
  return request.post<unknown, SkuInventory>('/inventory/inbound', data);
}

export function outboundInventory(data: {
  skuCode: string;
  warehouse?: string;
  quantity: number;
  note?: string;
}) {
  return request.post<unknown, SkuInventory>('/inventory/outbound', data);
}

export function setSafetyStock(data: {
  skuCode: string;
  warehouse?: string;
  safetyStock: number;
}) {
  return request.put<unknown, SkuInventory>('/inventory/safety-stock', data);
}

export function getInventoryMovements(skuCode: string, limit = 100) {
  return request.get<unknown, InventoryMovement[]>(
    `/inventory/${encodeURIComponent(skuCode)}/movements`,
    { params: { limit } },
  );
}

export function reconcileInventory(skuCode: string, warehouse = 'default') {
  return request.get<
    unknown,
    { skuCode: string; warehouse: string; onHand: number; computedFromMovements: number; diff: number }
  >(`/inventory/${encodeURIComponent(skuCode)}/reconcile`, { params: { warehouse } });
}

/** 库存盘点单（方向二） */
export interface StocktakeItem {
  id: number;
  stocktakeId: number;
  skuCode: string;
  systemQty: number;
  countedQty: number | null;
  diff: number;
}

export interface Stocktake {
  id: number;
  code: string;
  warehouse: string;
  status: 'draft' | 'posted' | 'cancelled' | string;
  remark: string;
  createdBy: string;
  postedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items?: StocktakeItem[];
}

export function getStocktakes(params: { status?: string; page?: number; pageSize?: number } = {}) {
  return request.get<unknown, { list: Stocktake[]; total: number }>('/inventory/stocktakes', {
    params,
  });
}

export function getStocktake(id: number) {
  return request.get<unknown, Stocktake & { items: StocktakeItem[] }>(`/inventory/stocktakes/${id}`);
}

export function createStocktake(data: {
  code?: string;
  warehouse?: string;
  remark?: string;
  skuCodes?: string[];
}) {
  return request.post<unknown, Stocktake>('/inventory/stocktakes', data);
}

export function setStocktakeCounts(
  id: number,
  items: Array<{ itemId: number; countedQty: number }>,
) {
  return request.post<unknown, Stocktake>(`/inventory/stocktakes/${id}/counts`, { items });
}

export function postStocktake(id: number) {
  return request.post<unknown, Stocktake>(`/inventory/stocktakes/${id}/post`);
}

export function cancelStocktake(id: number) {
  return request.post<unknown, Stocktake>(`/inventory/stocktakes/${id}/cancel`);
}
