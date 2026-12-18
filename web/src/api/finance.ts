import request from '@/utils/request';

/** 财务与报表（ERP 阶段五） */
export interface FinanceEntry {
  id: number;
  entryType: 'receivable' | 'payable' | 'actual' | string;
  /** 实际收付方向：in=收款，out=付款；应收应付为空 */
  direction?: 'in' | 'out' | null;
  refType: string;
  refId: string;
  amount: number;
  currency: string;
  occurredAt: string | null;
  remark: string;
  createdAt: string;
}

export interface ProfitReportItem {
  skuCode: string;
  quantity: number;
  revenue: number;
  cost: number;
  grossProfit: number;
  marginRate: number;
}

export interface ProfitReport {
  items: ProfitReportItem[];
  totals: {
    revenue: number;
    cost: number;
    grossProfit: number;
    marginRate: number;
  };
}

export interface ReconciliationReport {
  receivable: number;
  payable: number;
  received: number;
  paid: number;
  receivableBalance: number;
  payableBalance: number;
}

export interface InventoryReportRow {
  skuCode: string;
  warehouse: string;
  onHand: number;
  reserved: number;
  inTransit: number;
  available: number;
  safetyStock: number;
  costPrice: number;
  stockValue: number;
  outQty30: number;
  turnoverDays: number | null;
}

export function getFinanceEntries(params: { entryType?: string; page?: number; pageSize?: number } = {}) {
  return request.get<unknown, { list: FinanceEntry[]; total: number }>('/finance/entries', { params });
}

export function createFinanceEntry(data: {
  direction: 'in' | 'out';
  amount: number;
  occurredAt?: string;
  remark?: string;
}) {
  return request.post<unknown, FinanceEntry>('/finance/entries', data);
}

export function getProfitReport(params: { from?: string; to?: string } = {}) {
  return request.get<unknown, ProfitReport>('/finance/reports/profit', { params });
}

export function getReconciliationReport() {
  return request.get<unknown, ReconciliationReport>('/finance/reports/reconciliation');
}

export function getInventoryReport() {
  return request.get<unknown, InventoryReportRow[]>('/finance/reports/inventory');
}

export interface TurnoverReportRow extends InventoryReportRow {
  /** 畅品 / 正常 / 积压 / 无动销 */
  turnoverLevel: string;
  slowMoving: boolean;
}

export interface TurnoverReport {
  rows: TurnoverReportRow[];
  totals: {
    skuCount: number;
    stockValue: number;
    slowSkuCount: number;
    slowStockValue: number;
    backlogSkuCount: number;
    slowValueRatio: number;
  };
  thresholdDays: number;
}

export function getTurnoverReport(params: { thresholdDays?: number; slowOnly?: boolean } = {}) {
  return request.get<unknown, TurnoverReport>('/finance/reports/turnover', { params });
}
