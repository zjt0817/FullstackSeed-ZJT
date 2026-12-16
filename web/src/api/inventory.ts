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
