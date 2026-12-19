import { StocktakeService, stocktakeDiff } from './stocktake.service';

/**
 * 盘点纯逻辑与过账规则测试。
 * 重点：差异计算、未录入不能过账、盘亏不能把库存扣成负、差异为 0 不写流水。
 */
describe('stocktakeDiff', () => {
  it('差异 = 实盘 − 账面', () => {
    expect(stocktakeDiff(10, 12)).toBe(2);
    expect(stocktakeDiff(10, 7)).toBe(-3);
    expect(stocktakeDiff(10, 10)).toBe(0);
  });

  it('未录入返回 0（过账前会被拦下）', () => {
    expect(stocktakeDiff(10, null)).toBe(0);
  });
});

describe('StocktakeService', () => {
  function makeService(options: {
    stocktake?: Record<string, unknown> | null;
    items?: Array<Record<string, unknown>>;
    inventoryRows?: Record<string, Record<string, unknown>>;
  }) {
    const stocktake = options.stocktake === undefined
      ? { id: 1, code: 'PD-1', warehouse: 'default', status: 'draft' }
      : options.stocktake;
    const items = options.items ?? [];
    const inventoryRows = options.inventoryRows ?? {};
    const savedInventory: Array<Record<string, unknown>> = [];
    const savedMovements: Array<Record<string, unknown>> = [];
    const savedItems: Array<Record<string, unknown>> = [];

    const stocktakeRepo = {
      findOne: jest.fn(async () => stocktake),
      update: jest.fn(async () => undefined),
      createQueryBuilder: jest.fn(() => ({
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[stocktake], stocktake ? 1 : 0]),
      })),
    };
    const itemRepo = {
      find: jest.fn(async () => items),
      save: jest.fn(async (v: Record<string, unknown>) => {
        savedItems.push(v);
        return v;
      }),
    };
    const invRepo = {
      findOne: jest.fn(async ({ where }: { where: { skuCode: string } }) =>
        inventoryRows[where.skuCode] ?? null),
      save: jest.fn(async (v: Record<string, unknown>) => {
        savedInventory.push({ ...v });
        return v;
      }),
    };
    const mvRepo = {
      save: jest.fn(async (v: Record<string, unknown>) => {
        savedMovements.push(v);
        return v;
      }),
      create: jest.fn((v: Record<string, unknown>) => v),
    };
    const manager = {
      getRepository: (entity: { name?: string }) => {
        if (entity?.name === 'Stocktake') return stocktakeRepo;
        if (entity?.name === 'StocktakeItem') return itemRepo;
        if (entity?.name === 'InventoryMovement') return mvRepo;
        return invRepo;
      },
    };
    const dataSource = {
      transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)),
    };
    const service = new StocktakeService(
      stocktakeRepo as never,
      itemRepo as never,
      dataSource as never,
    );
    return { service, stocktakeRepo, itemRepo, invRepo, mvRepo, savedInventory, savedMovements, savedItems };
  }

  it('过账：盘盈写正流水、盘亏写负流水、差异 0 不写流水', async () => {
    const { service, savedInventory, savedMovements, invRepo } = makeService({
      items: [
        { id: 1, stocktakeId: 1, skuCode: 'A', systemQty: 10, countedQty: 12, diff: 0 },
        { id: 2, stocktakeId: 1, skuCode: 'B', systemQty: 10, countedQty: 7, diff: 0 },
        { id: 3, stocktakeId: 1, skuCode: 'C', systemQty: 5, countedQty: 5, diff: 0 },
      ],
      inventoryRows: {
        A: { skuCode: 'A', warehouse: 'default', onHand: 10 },
        B: { skuCode: 'B', warehouse: 'default', onHand: 10 },
        C: { skuCode: 'C', warehouse: 'default', onHand: 5 },
      },
    });
    await service.post(1);
    expect(invRepo.findOne).toHaveBeenCalledTimes(2); // C 差异 0 不查库存
    expect(savedInventory.map((r) => [r.skuCode, r.onHand])).toEqual([
      ['A', 12],
      ['B', 7],
    ]);
    expect(savedMovements.map((m) => [m.skuCode, m.delta])).toEqual([
      ['A', 2],
      ['B', -3],
    ]);
  });

  it('有明细未录入实盘：拒绝过账', async () => {
    const { service } = makeService({
      items: [{ id: 1, stocktakeId: 1, skuCode: 'A', systemQty: 10, countedQty: null }],
    });
    await expect(service.post(1)).rejects.toThrow('未录入实盘');
  });

  it('盘亏超过当前在库：拒绝过账', async () => {
    const { service } = makeService({
      items: [{ id: 1, stocktakeId: 1, skuCode: 'A', systemQty: 10, countedQty: 0 }],
      inventoryRows: { A: { skuCode: 'A', warehouse: 'default', onHand: 3 } },
    });
    await expect(service.post(1)).rejects.toThrow('超过当前在库');
  });

  it('已过账的单不能再次过账', async () => {
    const { service } = makeService({
      stocktake: { id: 1, code: 'PD-1', warehouse: 'default', status: 'posted' },
    });
    await expect(service.post(1)).rejects.toThrow('只有草稿状态');
  });

  it('非草稿不能录入实盘', async () => {
    const { service } = makeService({
      stocktake: { id: 1, status: 'posted' },
      items: [{ id: 1, skuCode: 'A', systemQty: 10 }],
    });
    await expect(service.setCounts(1, [{ itemId: 1, countedQty: 9 }])).rejects.toThrow('草稿');
  });

  it('实盘数量为负或非整数拒绝', async () => {
    const { service } = makeService({
      items: [{ id: 1, stocktakeId: 1, skuCode: 'A', systemQty: 10, countedQty: null }],
    });
    await expect(service.setCounts(1, [{ itemId: 1, countedQty: -1 }])).rejects.toThrow('非负整数');
    await expect(service.setCounts(1, [{ itemId: 1, countedQty: 1.5 }])).rejects.toThrow('非负整数');
  });

  it('取消：仅草稿可取消', async () => {
    const { service, stocktakeRepo } = makeService({
      stocktake: { id: 1, status: 'draft' },
    });
    await service.cancel(1);
    expect(stocktakeRepo.update).toHaveBeenCalledWith(1, { status: 'cancelled' });
  });
});
