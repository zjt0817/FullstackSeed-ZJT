import { BadRequestException } from '@nestjs/common';
import { InventoryService } from './inventory.service';

/**
 * 库存里「算错不报错、只会让人少赚钱」的逻辑必须用固定输入钉死。
 * 这里测纯函数（available / isLowStock）与校验分支，不连数据库。
 */
describe('InventoryService 纯逻辑', () => {
  const makeService = () =>
    new InventoryService({} as never, {} as never, {} as never, {} as never);

  describe('weightedAvgCost（移动加权平均成本）', () => {
    it('加权平均：(原在库×原均价 + 本次数量×本次价) ÷ 总量', () => {
      // (10×10 + 10×20) / 20 = 15
      expect(InventoryService.weightedAvgCost(10, 10, 10, 20)).toBe(15);
      // (30×10 + 10×20) / 40 = 12.5
      expect(InventoryService.weightedAvgCost(30, 10, 10, 20)).toBe(12.5);
    });

    it('原在库为 0（新 SKU）直接取本次采购价', () => {
      expect(InventoryService.weightedAvgCost(0, 0, 10, 7.5)).toBe(7.5);
    });

    it('本次采购价 <= 0（未填单价）保持原均价，不被拉低', () => {
      expect(InventoryService.weightedAvgCost(10, 12, 10, 0)).toBe(12);
    });

    it('总数量为 0 返回 0', () => {
      expect(InventoryService.weightedAvgCost(0, 0, 0, 10)).toBe(0);
    });

    it('保留 4 位小数', () => {
      // (1×10 + 1×11) / 2 = 10.5；再取 1/3
      expect(InventoryService.weightedAvgCost(1, 10, 1, 11)).toBe(10.5);
      // (1×10 + 2×11)/3 = 10.6667
      expect(InventoryService.weightedAvgCost(1, 10, 2, 11)).toBe(10.6667);
    });
  });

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

  describe('在途 inTransit 联动', () => {
    function inventoryServiceWithRow(row: Record<string, number>) {
      const saved: Array<Record<string, number>> = [];
      const fakeInventoryRepo = {
        findOne: jest.fn(async () => row),
        save: jest.fn(async (r: Record<string, number>) => {
          saved.push({ ...r });
          return r;
        }),
        create: jest.fn((v: Record<string, number>) => v),
      };
      const fakeMovements = { save: jest.fn().mockResolvedValue({}) };
      const dataSource = {
        transaction: jest.fn(async (cb: (m: unknown) => unknown) =>
          cb({
            getRepository: (entity: { name?: string }) =>
              entity?.name === 'InventoryMovement' ? fakeMovements : fakeInventoryRepo,
          }),
        ),
      };
      const service = new InventoryService(
        fakeInventoryRepo as never,
        fakeMovements as never,
        {} as never,
        dataSource as never,
      );
      return { service, saved, fakeMovements, fakeInventoryRepo };
    }

    it('采购入库（purchase_in）同时扣减在途', async () => {
      const { service, saved } = inventoryServiceWithRow({
        skuCode: 'S1', warehouse: 'default', onHand: 10, reserved: 0, inTransit: 20, safetyStock: 0,
      });
      await service.inbound({ skuCode: 'S1', quantity: 8, type: 'purchase_in' });
      expect(saved[0].onHand).toBe(18);
      expect(saved[0].inTransit).toBe(12);
    });

    it('在途不会减成负数（人工入库无在途时保持 0）', async () => {
      const { service, saved } = inventoryServiceWithRow({
        skuCode: 'S1', warehouse: 'default', onHand: 0, reserved: 0, inTransit: 3, safetyStock: 0,
      });
      await service.inbound({ skuCode: 'S1', quantity: 10, type: 'purchase_in' });
      expect(saved[0].inTransit).toBe(0);
    });

    it('人工调整入库不动在途', async () => {
      const { service, saved } = inventoryServiceWithRow({
        skuCode: 'S1', warehouse: 'default', onHand: 0, reserved: 0, inTransit: 20, safetyStock: 0,
      });
      await service.inbound({ skuCode: 'S1', quantity: 5, type: 'manual_adjust' });
      expect(saved[0].inTransit).toBe(20);
    });

    it('采购下单记在途（addInTransit）', async () => {
      const { service, saved } = inventoryServiceWithRow({
        skuCode: 'S1', warehouse: 'default', onHand: 0, reserved: 0, inTransit: 0, safetyStock: 0,
      });
      await service.addInTransit({ skuCode: 'S1', quantity: 10, refId: 'PO-1' });
      expect(saved[0].inTransit).toBe(10);
    });

    it('采购取消减在途，不低于 0', async () => {
      const { service, saved } = inventoryServiceWithRow({
        skuCode: 'S1', warehouse: 'default', onHand: 0, reserved: 0, inTransit: 4, safetyStock: 0,
      });
      await service.reduceInTransit({ skuCode: 'S1', quantity: 10, refId: 'PO-1' });
      expect(saved[0].inTransit).toBe(0);
    });
  });
});
