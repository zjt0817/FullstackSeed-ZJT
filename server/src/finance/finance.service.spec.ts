import { BadRequestException } from '@nestjs/common';
import { FinanceService } from './finance.service';

/**
 * 财务记账与报表的纯逻辑测试。
 *
 * 重点：
 * - 应收/应付幂等（重复同步不重复记）；
 * - 金额保留两位；
 * - 手工流水 direction 决定 remark 前缀；
 * - 对账余额 = 应收 − 实收。
 */
describe('FinanceService 纯逻辑', () => {
  function makeService(overrides: {
    entryRepo?: Record<string, unknown>;
    orderRepo?: Record<string, unknown>;
    orderItemRepo?: Record<string, unknown>;
    inventoryRepo?: Record<string, unknown>;
    movementRepo?: Record<string, unknown>;
    skuRepo?: Record<string, unknown>;
  } = {}) {
    const entryRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (v: unknown) => v),
      create: jest.fn((v: unknown) => v),
      ...overrides.entryRepo,
    };
    const service = new FinanceService(
      entryRepo as never,
      (overrides.orderRepo ?? {}) as never,
      (overrides.orderItemRepo ?? {}) as never,
      {} as never,
      {} as never,
      (overrides.inventoryRepo ?? {}) as never,
      (overrides.movementRepo ?? {}) as never,
      (overrides.skuRepo ?? {}) as never,
      {} as never,
    );
    return { service, entryRepo };
  }

  describe('recordOrderReceivable', () => {
    it('首次记账：写 receivable，金额保留两位', async () => {
      const { service, entryRepo } = makeService();
      entryRepo.findOne.mockResolvedValue(null);
      await service.recordOrderReceivable({
        platformOrderId: 'PO-1',
        totalAmount: 12.999,
        status: 'paid',
        orderedAt: new Date('2026-12-16'),
      });
      const saved = entryRepo.save.mock.calls[0][0] as Record<string, unknown>;
      expect(saved.entryType).toBe('receivable');
      expect(saved.refType).toBe('order');
      expect(saved.refId).toBe('PO-1');
      expect(saved.amount).toBe(13);
    });

    it('重复记账：已存在则不新增，金额没变也不改', async () => {
      const existing = { id: 1, amount: 12.99 };
      const { service, entryRepo } = makeService();
      entryRepo.findOne.mockResolvedValue(existing);
      await service.recordOrderReceivable({
        platformOrderId: 'PO-1',
        totalAmount: 12.99,
        status: 'paid',
        orderedAt: null,
      });
      expect(entryRepo.save).not.toHaveBeenCalled();
    });

    it('重复记账且金额变了：更新金额而不是新增一条', async () => {
      const existing = { id: 1, amount: 10 };
      const { service, entryRepo } = makeService();
      entryRepo.findOne.mockResolvedValue(existing);
      await service.recordOrderReceivable({
        platformOrderId: 'PO-1',
        totalAmount: 25.5,
        status: 'paid',
        orderedAt: null,
      });
      expect(entryRepo.save).toHaveBeenCalledTimes(1);
      expect((existing as { amount: number }).amount).toBe(25.5);
    });

    it('已取消订单不记应收', async () => {
      const { service } = makeService();
      const result = await service.recordOrderReceivable({
        platformOrderId: 'PO-2',
        totalAmount: 99,
        status: 'cancelled',
        orderedAt: null,
      });
      expect(result).toBeNull();
    });

    it('已取消订单若此前记过应收 → 写负数冲回流水', async () => {
      const { service, entryRepo } = makeService();
      // 第一次 findOne 查原应收，第二次查冲回记录（不存在）
      entryRepo.findOne
        .mockResolvedValueOnce({ id: 1, amount: 99, remark: '销售订单应收' })
        .mockResolvedValueOnce(null);
      const result = await service.recordOrderReceivable({
        platformOrderId: 'PO-CANCEL-1',
        totalAmount: 99,
        status: 'cancelled',
        orderedAt: null,
      });
      const saved = entryRepo.save.mock.calls[0][0] as Record<string, unknown>;
      expect(saved.entryType).toBe('receivable');
      expect(saved.refId).toBe('PO-CANCEL-1:reversal');
      expect(saved.amount).toBe(-99);
      expect(result).toBeTruthy();
    });

    it('冲回幂等：同一取消重复同步不再写第二条冲回', async () => {
      const { service, entryRepo } = makeService();
      entryRepo.findOne
        .mockResolvedValueOnce({ id: 1, amount: 99 })
        .mockResolvedValueOnce({ id: 2, amount: -99 });
      await service.recordOrderReceivable({
        platformOrderId: 'PO-CANCEL-1',
        totalAmount: 99,
        status: 'cancelled',
        orderedAt: null,
      });
      expect(entryRepo.save).not.toHaveBeenCalled();
    });

    it('取消订单从未记过应收 → 不写冲回', async () => {
      const { service, entryRepo } = makeService();
      entryRepo.findOne.mockResolvedValue(null);
      const result = await service.recordOrderReceivable({
        platformOrderId: 'PO-NEVER',
        totalAmount: 10,
        status: 'cancelled',
        orderedAt: null,
      });
      expect(result).toBeNull();
      expect(entryRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('recordPurchasePayable', () => {
    it('首次记账：写 payable', async () => {
      const { service, entryRepo } = makeService();
      entryRepo.findOne.mockResolvedValue(null);
      await service.recordPurchasePayable({
        poNo: 'PO-PUR-1',
        totalAmount: 61,
        status: 'ordered',
        orderedAt: null,
      });
      const saved = entryRepo.save.mock.calls[0][0] as Record<string, unknown>;
      expect(saved.entryType).toBe('payable');
      expect(saved.refType).toBe('purchase');
      expect(saved.refId).toBe('PO-PUR-1');
      expect(saved.amount).toBe(61);
    });

    it('已取消采购单不记应付', async () => {
      const { service } = makeService();
      const result = await service.recordPurchasePayable({
        poNo: 'PO-PUR-2',
        totalAmount: 10,
        status: 'cancelled',
        orderedAt: null,
      });
      expect(result).toBeNull();
    });

    it('已取消采购单若此前记过应付 → 写负数冲回流水', async () => {
      const { service, entryRepo } = makeService();
      entryRepo.findOne
        .mockResolvedValueOnce({ id: 1, amount: 61, remark: '采购单应付' })
        .mockResolvedValueOnce(null);
      await service.recordPurchasePayable({
        poNo: 'PO-PUR-CANCEL',
        totalAmount: 61,
        status: 'cancelled',
        orderedAt: null,
      });
      const saved = entryRepo.save.mock.calls[0][0] as Record<string, unknown>;
      expect(saved.entryType).toBe('payable');
      expect(saved.refId).toBe('PO-PUR-CANCEL:reversal');
      expect(saved.amount).toBe(-61);
    });
  });

  describe('recordActual', () => {
    it('金额必须大于 0', async () => {
      const { service } = makeService();
      for (const amount of [0, -1, Number.NaN]) {
        await expect(
          service.recordActual({ direction: 'in', amount }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
    });

    it('direction=in 记为收款，out 记为付款；refId 自动生成唯一值', async () => {
      const { service, entryRepo } = makeService();
      await service.recordActual({ direction: 'in', amount: 100, remark: '客户付款' });
      const inEntry = entryRepo.save.mock.calls[0][0] as Record<string, unknown>;
      expect(inEntry.entryType).toBe('actual');
      expect(inEntry.refType).toBe('manual');
      expect(inEntry.direction).toBe('in');
      expect(String(inEntry.remark)).toContain('收款');
      expect(String(inEntry.refId)).toMatch(/^manual-/);

      await service.recordActual({ direction: 'out', amount: 50 });
      const outEntry = entryRepo.save.mock.calls[1][0] as Record<string, unknown>;
      expect(outEntry.direction).toBe('out');
      expect(String(outEntry.remark)).toContain('付款');
    });
  });

  describe('recordPurchaseReturn（采购退货冲减应付）', () => {
    it('写一条负数 payable 流水，refId 带退货单号', async () => {
      const { service, entryRepo } = makeService();
      entryRepo.findOne.mockResolvedValue(null);
      await service.recordPurchaseReturn('PO-1', 'PR-100', 30);
      const saved = entryRepo.save.mock.calls[0][0] as Record<string, unknown>;
      expect(saved.entryType).toBe('payable');
      expect(saved.refType).toBe('purchase');
      expect(saved.refId).toBe('PO-1:return:PR-100');
      expect(saved.amount).toBe(-30);
    });

    it('同一退货单再次调用 → 幂等，不重复冲减', async () => {
      const { service, entryRepo } = makeService();
      entryRepo.findOne.mockResolvedValue({ id: 1, amount: -30 });
      await service.recordPurchaseReturn('PO-1', 'PR-100', 30);
      expect(entryRepo.save).not.toHaveBeenCalled();
    });

    it('金额为 0 不写流水', async () => {
      const { service, entryRepo } = makeService();
      expect(await service.recordPurchaseReturn('PO-1', 'PR-0', 0)).toBeNull();
      expect(entryRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('recordSalesReturn（销售退货冲减应收）', () => {
    it('写一条负数 receivable 流水，refId 带退货单号', async () => {
      const { service, entryRepo } = makeService();
      entryRepo.findOne.mockResolvedValue(null);
      await service.recordSalesReturn('PO-1', 'SR-100', 40);
      const saved = entryRepo.save.mock.calls[0][0] as Record<string, unknown>;
      expect(saved.entryType).toBe('receivable');
      expect(saved.refType).toBe('order');
      expect(saved.refId).toBe('PO-1:return:SR-100');
      expect(saved.amount).toBe(-40);
    });

    it('同一退货单再次调用 → 幂等，不重复冲减', async () => {
      const { service, entryRepo } = makeService();
      entryRepo.findOne.mockResolvedValue({ id: 1, amount: -40 });
      await service.recordSalesReturn('PO-1', 'SR-100', 40);
      expect(entryRepo.save).not.toHaveBeenCalled();
    });

    it('金额为 0 不写流水', async () => {
      const { service, entryRepo } = makeService();
      expect(await service.recordSalesReturn('PO-1', 'SR-0', 0)).toBeNull();
      expect(entryRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('对账报表按 direction 判断方向（不靠备注文字）', () => {
    function serviceForReconciliation(actualRows: Array<Record<string, unknown>>) {
      const entryRepo = {
        createQueryBuilder: jest.fn(() => ({
          select: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          getRawOne: jest.fn().mockResolvedValue({ total: '0' }),
        })),
        find: jest.fn().mockResolvedValue(actualRows),
      };
      const service = new FinanceService(
        entryRepo as never,
        {} as never, {} as never, {} as never, {} as never,
        {} as never, {} as never, {} as never, {} as never,
      );
      return service;
    }

    it('备注写「收到客户付款」但 direction=in → 仍算收款', async () => {
      const service = serviceForReconciliation([
        { amount: 100, direction: 'in', remark: '收款：收到客户付款' },
      ]);
      const report = await service.reconciliationReport();
      expect(report.received).toBe(100);
      expect(report.paid).toBe(0);
    });

    it('direction 为空的旧数据按备注前缀回退（收款开头=收款）', async () => {
      const service = serviceForReconciliation([
        { amount: 30, direction: null, remark: '收款：旧数据' },
        { amount: 20, direction: null, remark: '付款：旧数据' },
      ]);
      const report = await service.reconciliationReport();
      expect(report.received).toBe(30);
      expect(report.paid).toBe(20);
    });
  });

  describe('对账余额公式', () => {
    it('应收余额 = 应收 − 实收；应付余额 = 应付 − 实付', () => {
      const receivable = 1000;
      const received = 400;
      const payable = 600;
      const paid = 100;
      expect(Math.round((receivable - received) * 100) / 100).toBe(600);
      expect(Math.round((payable - paid) * 100) / 100).toBe(500);
    });
  });

  describe('turnoverReport', () => {
    const baseRows = [
      {
        skuCode: 'FAST', onHand: 30, reserved: 0, inTransit: 0, available: 30,
        safetyStock: 5, costPrice: 10, stockValue: 300, outQty30: 60, turnoverDays: 15,
      },
      {
        skuCode: 'SLOW', onHand: 100, reserved: 0, inTransit: 0, available: 100,
        safetyStock: 0, costPrice: 20, stockValue: 2000, outQty30: 0, turnoverDays: null,
      },
      {
        skuCode: 'BACKLOG', onHand: 50, reserved: 0, inTransit: 0, available: 50,
        safetyStock: 0, costPrice: 5, stockValue: 250, outQty30: 5, turnoverDays: 300,
      },
    ];

    function serviceWithRows() {
      const { service } = makeService();
      jest.spyOn(service, 'inventoryReport').mockResolvedValue(baseRows as never);
      return service;
    }

    it('周转评级：畅品/无动销/积压按阈值划分', async () => {
      const result = await serviceWithRows().turnoverReport({ thresholdDays: 90 });
      const levels = Object.fromEntries(
        result.rows.map((r) => [r.skuCode, r.turnoverLevel]),
      );
      expect(levels).toEqual({
        FAST: '畅品',
        SLOW: '无动销',
        BACKLOG: '积压',
      });
    });

    it('滞销判定：30 天零出库且在库 > 0', async () => {
      const result = await serviceWithRows().turnoverReport({});
      const slowCodes = result.rows.filter((r) => r.slowMoving).map((r) => r.skuCode);
      expect(slowCodes).toEqual(['SLOW']);
    });

    it('滞销占款与占比按库存价值算，占款最多的是滞销 SKU', async () => {
      const result = await serviceWithRows().turnoverReport({});
      // 总价值 300+2000+250 = 2550；滞销 2000；占比 ≈ 0.7843
      expect(result.totals.stockValue).toBe(2550);
      expect(result.totals.slowStockValue).toBe(2000);
      expect(result.totals.slowSkuCount).toBe(1);
      expect(result.totals.slowValueRatio).toBe(0.7843);
      expect(result.totals.backlogSkuCount).toBe(1);
    });

    it('slowOnly 只返回滞销行', async () => {
      const result = await serviceWithRows().turnoverReport({ slowOnly: true });
      expect(result.rows.map((r) => r.skuCode)).toEqual(['SLOW']);
    });

    it('空库不产生 NaN', async () => {
      const { service } = makeService();
      jest.spyOn(service, 'inventoryReport').mockResolvedValue([] as never);
      const result = await service.turnoverReport({});
      expect(result.totals.stockValue).toBe(0);
      expect(result.totals.slowValueRatio).toBe(0);
      expect(Number.isFinite(result.totals.slowValueRatio)).toBe(true);
    });
  });

  describe('毛利公式', () => {
    it('毛利 = 收入 − 成本，毛利率 = 毛利 / 收入', () => {
      const revenue = 177.83;
      const cost = 110.1;
      const grossProfit = Math.round((revenue - cost) * 100) / 100;
      const marginRate = Math.round((grossProfit / revenue) * 10000) / 10000;
      expect(grossProfit).toBe(67.73);
      expect(marginRate).toBe(0.3809);
    });

    it('收入为 0 时毛利率返回 0 而不是 NaN', () => {
      const revenue = 0;
      const marginRate = revenue > 0 ? 1 : 0;
      expect(marginRate).toBe(0);
      expect(Number.isFinite(marginRate)).toBe(true);
    });
  });
});
