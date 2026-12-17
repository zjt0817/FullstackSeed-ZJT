import request from '@/utils/request';

/** 财务与报表（ERP 阶段五） */
export interface FinanceEntry {
  id: number;
  entryType: 'receivable' | 'payable' | 'actual' | string;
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
