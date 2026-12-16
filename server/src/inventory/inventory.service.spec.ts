import { BadRequestException } from '@nestjs/common';
import { InventoryService } from './inventory.service';

/**
 * 库存里「算错不报错、只会让人少赚钱」的逻辑必须用固定输入钉死。
 * 这里测纯函数（available / isLowStock）与校验分支，不连数据库。
 */
describe('InventoryService 纯逻辑', () => {
  const makeService = () =>
    new InventoryService({} as never, {} as never, {} as never, {} as never);

  describe('available', () => {
    it('可用量 = 在库 − 已锁定', () => {
      expect(InventoryService.available({ onHand: 100, reserved: 30 })).toBe(70);
    });

    it('全部锁定时可用量为 0', () => {
      expect(InventoryService.available({ onHand: 50, reserved: 50 })).toBe(0);
    });

    it('防御性：锁定超过在库时返回 0 而不是负数', () => {
      expect(InventoryService.available({ onHand: 10, reserved: 20 })).toBe(0);
    });
  });

  describe('isLowStock', () => {
    it('可用量低于安全库存 → 低库存', () => {
      expect(
        InventoryService.isLowStock({ onHand: 70, reserved: 0, safetyStock: 80 }),
      ).toBe(true);
    });

    it('可用量等于安全库存 → 不算低（边界）', () => {
      expect(
        InventoryService.isLowStock({ onHand: 80, reserved: 0, safetyStock: 80 }),
      ).toBe(false);
    });

    it('未设安全库存（0）永不告警', () => {
      expect(
        InventoryService.isLowStock({ onHand: 0, reserved: 0, safetyStock: 0 }),
      ).toBe(false);
    });

    it('锁定数量计入判定（在库够但锁定后不够 → 低库存）', () => {
      expect(
        InventoryService.isLowStock({ onHand: 100, reserved: 50, safetyStock: 80 }),
      ).toBe(true);
    });
  });

  describe('入出库入参校验', () => {
    it('入库数量为 0 / 负数 / 非数字时拒绝', async () => {
      const service = makeService();
      for (const q of [0, -5, Number.NaN, 'abc']) {
        await expect(
          service.inbound({ skuCode: 'X', quantity: q as number }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
    });

    it('出库数量为 0 / 负数时拒绝', async () => {
      const service = makeService();
      for (const q of [0, -1]) {
        await expect(
          service.outbound({ skuCode: 'X', quantity: q }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
    });

    it('安全库存为负数时拒绝', async () => {
      const service = makeService();
      await expect(
        service.setSafetyStock('X', 'default', -1),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('超卖防护（条件 UPDATE 的影响行数）', () => {
    /**
     * reserveForOrder 不先读后写，而是用一条带条件的 UPDATE 让数据库判定；
     * 影响行数 0 就是库存不够。这里用一个替身验证「0 行 → 抛错」这个契约。
     */
    it('条件更新影响 0 行 → 抛库存不足，而不是静默成功', async () => {
      const fakeInventory = {
        query: jest.fn().mockResolvedValue({ affectedRows: 0 }),
      };
      const fakeMovements = { save: jest.fn().mockResolvedValue({}) };
      const service = new InventoryService(
        fakeInventory as never,
        fakeMovements as never,
        {} as never,
        {} as never,
      );
      await expect(
        service.reserveForOrder({ skuCode: 'X', quantity: 1, refId: 'PO-1' }),
      ).rejects.toThrow('库存不足');
      // 库存不足时不能写锁定流水
      expect(fakeMovements.save).not.toHaveBeenCalled();
    });

    it('条件更新影响 1 行 → 成功并写锁定流水', async () => {
      const fakeInventory = {
        query: jest.fn().mockResolvedValue({ affectedRows: 1 }),
      };
      const fakeMovements = { save: jest.fn().mockResolvedValue({}) };
      const service = new InventoryService(
        fakeInventory as never,
        fakeMovements as never,
        {} as never,
        {} as never,
      );
      await service.reserveForOrder({ skuCode: 'X', quantity: 2, refId: 'PO-2' });
      expect(fakeMovements.save).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'order_reserve', delta: 0, refId: 'PO-2' }),
      );
    });
  });
});
