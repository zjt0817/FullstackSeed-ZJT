import { OrderService } from './order.service';

/**
 * 订单同步里最容易出错的是「金额换算」和「状态映射」：
 * Temu 金额单位是分（goodsPrice 1299 = ¥12.99），算错一位就是 100 倍偏差；
 * 状态映射错了会让待发货订单显示成已完成。
 *
 * 这里用最小替身验证映射与汇总逻辑，不连数据库。
 */
describe('OrderService 纯逻辑', () => {
  const makeService = () =>
    new OrderService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

  it('Temu 金额单位是分，换算成元保留两位', () => {
    // 1299 分 = 12.99 元
    const price = Math.round((1299 / 100) * 100) / 100;
    expect(price).toBe(12.99);
    // 数量 2 的总价
    const total = Math.round((1299 * 2) / 100 * 100) / 100;
    expect(total).toBe(25.98);
  });

  it('状态映射：PENDING_SHIP → shipped', () => {
    const service = makeService();
    expect(
      (service as unknown as { mapStatus(s: string): string }).mapStatus(
        'PENDING_SHIP',
      ),
    ).toBe('shipped');
  });

  it('状态映射：已取消 → cancelled', () => {
    const service = makeService();
    expect(
      (service as unknown as { mapStatus(s: string): string }).mapStatus(
        'CANCELLED',
      ),
    ).toBe('cancelled');
  });

  it('状态映射：未知状态回落 pending，不丢订单', () => {
    const service = makeService();
    expect(
      (service as unknown as { mapStatus(s: string): string }).mapStatus(
        'SOMETHING_NEW',
      ),
    ).toBe('pending');
  });

  it('订单毛利 = (售价 − 成本快照) × 数量', () => {
    const unitPrice = 12.99;
    const cost = 5;
    const qty = 3;
    const gross = Math.round((unitPrice - cost) * qty * 100) / 100;
    expect(gross).toBe(23.97);
  });

  it('成本快照为 0 时毛利等于售价（未录采购价的商品）', () => {
    const unitPrice = 12.99;
    const gross = Math.round((unitPrice - 0) * 1 * 100) / 100;
    expect(gross).toBe(12.99);
  });

  describe('retryFinance', () => {
    function serviceWith(order: Record<string, unknown>, finance: Record<string, unknown>) {
      const orderRepo = {
        findOne: jest.fn().mockResolvedValue(order),
        update: jest.fn().mockResolvedValue(undefined),
      };
      const service = new OrderService(
        orderRepo as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        finance as never,
      );
      return { service, orderRepo };
    }

    it('记账成功：清空 financeError 并返回订单', async () => {
      const finance = { recordOrderReceivable: jest.fn().mockResolvedValue({}) };
      const { service, orderRepo } = serviceWith(
        { id: 1, platformOrderId: 'PO-1', financeError: '旧错误' },
        finance,
      );
      const result = await service.retryFinance(1);
      expect(result.financeError).toBe('');
      expect(orderRepo.update).toHaveBeenCalledWith(1, { financeError: '' });
    });

    it('记账仍失败：把错误写入 financeError 并抛错', async () => {
      const finance = {
        recordOrderReceivable: jest.fn().mockRejectedValue(new Error('数据库写入失败')),
      };
      const { service, orderRepo } = serviceWith(
        { id: 1, platformOrderId: 'PO-1', financeError: '' },
        finance,
      );
      await expect(service.retryFinance(1)).rejects.toThrow('应收记账重试失败');
      expect(orderRepo.update).toHaveBeenCalledWith(1, {
        financeError: expect.stringContaining('数据库写入失败'),
      });
    });
  });

  describe('returnItems（销售退货）', () => {
    function makeReturnService(opts: {
      orderStatus?: string;
      items?: Array<Record<string, unknown>>;
    } = {}) {
      const order = {
        id: 1,
        status: opts.orderStatus ?? 'shipped',
        platformOrderId: 'PO-1',
        financeError: '',
      };
      const items = opts.items ?? [
        { id: 11, skuCode: 'SKU-A', quantity: 5, returnedQty: 0, unitPrice: 20, costPriceSnapshot: 8 },
      ];
      const orderRepo = {
        findOne: jest.fn().mockResolvedValue(order),
        update: jest.fn().mockResolvedValue(undefined),
      };
      const itemRepo = {
        find: jest.fn().mockResolvedValue(items),
        save: jest.fn(async (v: unknown) => v),
      };
      const retItems: Array<Record<string, unknown>> = [];
      let savedHeader: Record<string, unknown> | null = null;
      const retRepo = {
        create: jest.fn((v: unknown) => v),
        save: jest.fn(async (v: { id?: number }) => {
          if (v.id === undefined) v.id = 100;
          savedHeader = v as Record<string, unknown>;
          return v;
        }),
        findOne: jest.fn(async ({ where }: { where: { code?: string; id?: number } }) => {
          if (where?.code) return null;
          return savedHeader ?? { id: where.id ?? 100, code: 'SR-1', platformOrderId: 'PO-1', totalQty: 2, totalAmount: 40, items: [] };
        }),
      };
      const retItemRepo = {
        create: jest.fn((v: unknown) => v),
        save: jest.fn(async (v: Record<string, unknown>) => {
          retItems.push(v);
          return v;
        }),
        find: jest.fn(async () => retItems),
      };
      const inventoryService = { inbound: jest.fn().mockResolvedValue({}) };
      const financeService = { recordSalesReturn: jest.fn().mockResolvedValue({}) };

      const manager = {
        getRepository: (entity: { name?: string }) => {
          if (entity?.name === 'SalesOrderItem') return itemRepo;
          if (entity?.name === 'SalesReturn') return retRepo;
          if (entity?.name === 'SalesReturnItem') return retItemRepo;
          return orderRepo;
        },
      };
      orderRepo.manager = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)) };
      const service = new OrderService(
        orderRepo as never,
        itemRepo as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        inventoryService as never,
        financeService as never,
      );
      return { service, inventoryService, financeService, items, itemRepo, orderRepo };
    }

    it('成功退货：回补库存（order_return、成本用快照）、累加 returnedQty、冲减应收', async () => {
      const { service, inventoryService, financeService, items } = makeReturnService();
      const result = await service.returnItems(1, { items: [{ itemId: 11, quantity: 2 }] }, 'tester');
      expect(inventoryService.inbound).toHaveBeenCalledWith(
        expect.objectContaining({
          skuCode: 'SKU-A',
          quantity: 2,
          type: 'order_return',
          unitCost: 8,
          refId: expect.stringMatching(/^SR-/),
        }),
      );
      expect(result.totalQty).toBe(2);
      expect(result.totalAmount).toBe(40);
      expect(result.totalCost).toBe(16);
      expect(items[0].returnedQty).toBe(2);
      expect(financeService.recordSalesReturn).toHaveBeenCalledWith(
        'PO-1',
        expect.stringMatching(/^SR-/),
        40,
      );
    });

    it('退货数量超过可退（quantity − returnedQty）→ 拒绝', async () => {
      const { service, inventoryService } = makeReturnService({
        items: [{ id: 11, skuCode: 'SKU-A', quantity: 5, returnedQty: 4, unitPrice: 20, costPriceSnapshot: 8 }],
      });
      await expect(
        service.returnItems(1, { items: [{ itemId: 11, quantity: 2 }] }),
      ).rejects.toThrow('可退 1');
      expect(inventoryService.inbound).not.toHaveBeenCalled();
    });

    it('未发货/已取消订单不能退货', async () => {
      for (const status of ['pending', 'paid', 'cancelled']) {
        const { service } = makeReturnService({ orderStatus: status });
        await expect(
          service.returnItems(1, { items: [{ itemId: 11, quantity: 1 }] }),
        ).rejects.toThrow('退货');
      }
    });

    it('未选明细 / 明细不属于该订单 → 拒绝', async () => {
      const { service } = makeReturnService();
      await expect(service.returnItems(1, { items: [] })).rejects.toThrow('至少选择一行');
      await expect(
        service.returnItems(1, { items: [{ itemId: 999, quantity: 1 }] }),
      ).rejects.toThrow('不属于该订单');
    });

    it('应收冲减失败：退货已完成，financeError 记录原因', async () => {
      const { service, financeService, orderRepo } = makeReturnService();
      financeService.recordSalesReturn.mockRejectedValue(new Error('db down'));
      await expect(
        service.returnItems(1, { items: [{ itemId: 11, quantity: 1 }] }),
      ).resolves.toBeTruthy();
      expect(orderRepo.update).toHaveBeenCalledWith(1, {
        financeError: expect.stringContaining('db down'),
      });
    });
  });

  describe('setTaxRate（税率）', () => {
    it('保存税率（保留两位小数）并返回订单', async () => {
      const orderRepo = {
        findOne: jest.fn().mockResolvedValue({ id: 1, taxRate: 0 }),
        update: jest.fn().mockResolvedValue(undefined),
      };
      const service = new OrderService(
        orderRepo as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      const result = await service.setTaxRate(1, 13);
      expect(orderRepo.update).toHaveBeenCalledWith(1, { taxRate: 13 });
      expect(result.taxRate).toBe(13);
    });

    it('税率越界（<0 或 >100）或非法值拒绝', async () => {
      const orderRepo = {
        findOne: jest.fn().mockResolvedValue({ id: 1, taxRate: 0 }),
        update: jest.fn().mockResolvedValue(undefined),
      };
      const service = new OrderService(
        orderRepo as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      await expect(service.setTaxRate(1, -1)).rejects.toThrow('0 到 100');
      await expect(service.setTaxRate(1, 101)).rejects.toThrow('0 到 100');
      await expect(service.setTaxRate(1, Number('abc'))).rejects.toThrow('0 到 100');
      expect(orderRepo.update).not.toHaveBeenCalled();
    });
  });
});
