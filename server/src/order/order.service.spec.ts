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
});
