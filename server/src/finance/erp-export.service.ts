import { Injectable } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SalesOrder } from '../order/entities/sales-order.entity';
import { SalesOrderItem } from '../order/entities/sales-order-item.entity';
import { FinanceService } from './finance.service';
import { normalizeTaxRate, splitTax } from './tax.util';

/** 导出上限：超过就报错而不是静默截断 —— 截断会让报表看起来「少了几单数据」 */
export const ERP_EXPORT_MAX_ROWS = 20000;

export interface SheetSpec {
  name: string;
  columns: Array<{ header: string; key: string; width: number }>;
  rows: Array<Record<string, string | number>>;
}

/** 按 SheetSpec 渲染 Excel：统一表头样式、冻结首行、自动筛选。 */
export function renderSheets(sheets: SheetSpec[]): Promise<Buffer> {
  const workbook = new Workbook();
  for (const spec of sheets) {
    const sheet = workbook.addWorksheet(spec.name);
    sheet.columns = spec.columns.map((item) => ({
      header: item.header,
      key: item.key,
      width: item.width,
    }));
    sheet.addRows(spec.rows);
    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF304156' },
    };
    header.height = 26;
    header.alignment = { vertical: 'middle' };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    if (spec.columns.length) {
      sheet.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: spec.columns.length },
      };
    }
  }
  return workbook.xlsx.writeBuffer().then((buffer) => Buffer.from(buffer));
}

@Injectable()
export class ErpExportService {
  constructor(
    @InjectRepository(SalesOrder)
    private readonly orderRepo: Repository<SalesOrder>,
    @InjectRepository(SalesOrderItem)
    private readonly orderItemRepo: Repository<SalesOrderItem>,
    private readonly financeService: FinanceService,
  ) {}

  /**
   * 订单导出：一行一个订单明细（一个订单多个 SKU 会展开成多行），
   * 附成本快照与毛利，方便业务直接在 Excel 里透视。
   *
   * 价税拆分：优先用订单自己的 taxRate，为 0 时回落参数 taxRate（导出接口可带）。
   */
  async exportOrders(options: { status?: string; keyword?: string; taxRate?: number } = {}) {
    const fallbackTaxRate = normalizeTaxRate(options.taxRate ?? 0);
    const qb = this.orderRepo.createQueryBuilder('o');
    if (options.status) qb.andWhere('o.status = :status', { status: options.status });
    if (options.keyword) qb.andWhere('o.platformOrderId LIKE :kw', { kw: `%${options.keyword}%` });
    const orders = await qb.orderBy('o.id', 'DESC').take(ERP_EXPORT_MAX_ROWS + 1).getMany();
    if (orders.length > ERP_EXPORT_MAX_ROWS) {
      throw new Error(`导出条数超过上限 ${ERP_EXPORT_MAX_ROWS}，请先按状态或订单号缩小范围`);
    }
    const items = orders.length
      ? await this.orderItemRepo.find({
          where: orders.map((o) => ({ orderId: o.id })),
          order: { id: 'ASC' },
        })
      : [];
    const itemsByOrder = new Map<number, SalesOrderItem[]>();
    for (const item of items) {
      const list = itemsByOrder.get(item.orderId) ?? [];
      list.push(item);
      itemsByOrder.set(item.orderId, list);
    }

    const rows: Array<Record<string, string | number>> = [];
    for (const order of orders) {
      const orderTaxRate = Number(order.taxRate) > 0 ? normalizeTaxRate(order.taxRate) : fallbackTaxRate;
      const orderItems = itemsByOrder.get(order.id) ?? [];
      if (!orderItems.length) {
        const split = splitTax(Number(order.totalAmount), orderTaxRate);
        rows.push({
          platformOrderId: order.platformOrderId,
          platform: order.platform,
          status: order.status,
          totalAmount: Number(order.totalAmount),
          taxRate: orderTaxRate,
          amountExTax: split.amountExTax,
          taxAmount: split.taxAmount,
          buyerName: order.buyerName ?? '',
          skuCode: '',
          productName: '',
          quantity: 0,
          unitPrice: 0,
          costPriceSnapshot: 0,
          grossProfit: 0,
          orderedAt: order.orderedAt ? order.orderedAt.toISOString() : '',
          financeError: order.financeError ?? '',
        });
        continue;
      }
      for (const item of orderItems) {
        const lineAmount = Math.round(Number(item.unitPrice) * Number(item.quantity) * 100) / 100;
        const split = splitTax(lineAmount, orderTaxRate);
        const grossProfit =
          Math.round((Number(item.unitPrice) - Number(item.costPriceSnapshot)) * Number(item.quantity) * 100) / 100;
        rows.push({
          platformOrderId: order.platformOrderId,
          platform: order.platform,
          status: order.status,
          totalAmount: Number(order.totalAmount),
          taxRate: orderTaxRate,
          amountExTax: split.amountExTax,
          taxAmount: split.taxAmount,
          buyerName: order.buyerName ?? '',
          skuCode: item.skuCode,
          productName: item.productName,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unitPrice),
          costPriceSnapshot: Number(item.costPriceSnapshot),
          grossProfit,
          orderedAt: order.orderedAt ? order.orderedAt.toISOString() : '',
          financeError: order.financeError ?? '',
        });
      }
    }

    const buffer = await renderSheets([
      {
        name: '订单明细',
        columns: [
          { header: '平台订单号', key: 'platformOrderId', width: 22 },
          { header: '平台', key: 'platform', width: 10 },
          { header: '状态', key: 'status', width: 12 },
          { header: '订单金额', key: 'totalAmount', width: 12 },
          { header: '税率(%)', key: 'taxRate', width: 10 },
          { header: '行不含税金额', key: 'amountExTax', width: 14 },
          { header: '行税额', key: 'taxAmount', width: 12 },
          { header: '买家', key: 'buyerName', width: 16 },
          { header: 'SKU 编码', key: 'skuCode', width: 20 },
          { header: '商品名称', key: 'productName', width: 30 },
          { header: '数量', key: 'quantity', width: 8 },
          { header: '单价', key: 'unitPrice', width: 10 },
          { header: '成本快照', key: 'costPriceSnapshot', width: 12 },
          { header: '毛利', key: 'grossProfit', width: 12 },
          { header: '下单时间', key: 'orderedAt', width: 22 },
          { header: '记账异常', key: 'financeError', width: 24 },
        ],
        rows,
      },
    ]);
    return { buffer, rowCount: rows.length };
  }

  /** 库存报表导出：在库/预留/在途/可用/采购价/库存价值/周转天数/滞销标记 */
  async exportInventory() {
    const report = await this.financeService.turnoverReport({});
    const rows = report.rows.map((row) => ({
      skuCode: row.skuCode,
      warehouse: row.warehouse,
      onHand: row.onHand,
      reserved: row.reserved,
      inTransit: row.inTransit,
      available: row.available,
      safetyStock: row.safetyStock,
      costPrice: row.costPrice,
      stockValue: row.stockValue,
      outQty30: row.outQty30,
      turnoverDays: row.turnoverDays ?? '',
      turnoverLevel: row.turnoverLevel,
      slowMoving: row.slowMoving ? '是' : '否',
    }));
    const buffer = await renderSheets([
      {
        name: '库存周转',
        columns: [
          { header: 'SKU 编码', key: 'skuCode', width: 22 },
          { header: '仓库', key: 'warehouse', width: 12 },
          { header: '在库', key: 'onHand', width: 8 },
          { header: '预留', key: 'reserved', width: 8 },
          { header: '在途', key: 'inTransit', width: 8 },
          { header: '可用', key: 'available', width: 8 },
          { header: '安全库存', key: 'safetyStock', width: 10 },
          { header: '采购价', key: 'costPrice', width: 10 },
          { header: '库存价值', key: 'stockValue', width: 12 },
          { header: '30天出库', key: 'outQty30', width: 10 },
          { header: '周转天数', key: 'turnoverDays', width: 10 },
          { header: '周转评级', key: 'turnoverLevel', width: 10 },
          { header: '是否滞销', key: 'slowMoving', width: 10 },
        ],
        rows,
      },
    ]);
    return { buffer, rowCount: rows.length, totals: report.totals };
  }

  /** 财务报表导出：毛利 / 对账 / 周转 三个 sheet 一次导出 */
  async exportFinanceReports(options: { from?: string; to?: string; taxRate?: number } = {}) {
    const [profit, reconciliation, turnover] = await Promise.all([
      this.financeService.profitReport(options),
      this.financeService.reconciliationReport(),
      this.financeService.turnoverReport({}),
    ]);

    const profitRows = [
      ...profit.items.map((item) => ({
        skuCode: item.skuCode,
        quantity: item.quantity,
        revenue: item.revenue,
        revenueExTax: item.revenueExTax,
        taxAmount: item.taxAmount,
        cost: item.cost,
        grossProfit: item.grossProfit,
        marginRate: item.marginRate,
      })),
      {
        skuCode: '合计',
        quantity: profit.items.reduce((s, i) => s + i.quantity, 0),
        revenue: profit.totals.revenue,
        revenueExTax: profit.totals.revenueExTax,
        taxAmount: profit.totals.taxAmount,
        cost: profit.totals.cost,
        grossProfit: profit.totals.grossProfit,
        marginRate: profit.totals.marginRate,
      },
    ];

    const reconciliationRows = [
      { item: '应收合计', value: reconciliation.receivable },
      { item: '实际收款', value: reconciliation.received },
      { item: '应收余额', value: reconciliation.receivableBalance },
      { item: '应付合计', value: reconciliation.payable },
      { item: '实际付款', value: reconciliation.paid },
      { item: '应付余额', value: reconciliation.payableBalance },
    ];

    const turnoverRows = [
      { item: 'SKU 数', value: turnover.totals.skuCount },
      { item: '库存总值', value: turnover.totals.stockValue },
      { item: '滞销 SKU 数', value: turnover.totals.slowSkuCount },
      { item: '滞销占款', value: turnover.totals.slowStockValue },
      { item: '滞销占比', value: turnover.totals.slowValueRatio },
      { item: '积压 SKU 数', value: turnover.totals.backlogSkuCount },
    ];

    const buffer = await renderSheets([
      {
        name: '毛利报表',
        columns: [
          { header: 'SKU 编码', key: 'skuCode', width: 22 },
          { header: '销量', key: 'quantity', width: 10 },
          { header: '收入(含税)', key: 'revenue', width: 12 },
          { header: '不含税收入', key: 'revenueExTax', width: 12 },
          { header: '税额', key: 'taxAmount', width: 10 },
          { header: '成本', key: 'cost', width: 12 },
          { header: '毛利', key: 'grossProfit', width: 12 },
          { header: '毛利率', key: 'marginRate', width: 10 },
        ],
        rows: profitRows,
      },
      {
        name: '对账报表',
        columns: [
          { header: '项目', key: 'item', width: 16 },
          { header: '金额', key: 'value', width: 14 },
        ],
        rows: reconciliationRows,
      },
      {
        name: '周转概览',
        columns: [
          { header: '指标', key: 'item', width: 16 },
          { header: '数值', key: 'value', width: 14 },
        ],
        rows: turnoverRows,
      },
    ]);
    return { buffer, rowCount: profitRows.length + reconciliationRows.length + turnoverRows.length };
  }
}
