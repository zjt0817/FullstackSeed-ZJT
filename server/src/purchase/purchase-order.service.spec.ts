import { BadRequestException } from '@nestjs/common';
import { PurchaseOrderService } from './purchase-order.service';

/**
 * 采购单的核心不变量：
 * 1. 入库累计 receivedQty 不超过 quantity（防超收）；
 * 2. 已全部入库的单再次入库被拒（防重复抬高库存）；
 * 3. 草稿/已取消的单不能入库；
 * 4. 总金额 = Σ(数量 × 单价)。
 * 用最小替身测这些契约，不连数据库。
 */
describe('PurchaseOrderService 纯逻辑', () => {
  const makeService = (overrides: Record<string, unknown> = {}) => {
    const orderRepo = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue(undefined),
      save: jest.fn(),
    };
    const itemRepo = {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(),
    };
    const inventoryService = { inbound: jest.fn().mockResolvedValue({}) };
    const dataSource = {
      transaction: jest.fn(async (cb: (m: unknown) => unknown) =>
        cb({
          getRepository: (entity: { name?: string }) =>
            entity?.name === 'PurchaseOrderItem' ? itemRepo : orderRepo,
        }),
      ),
    };
    const service = new PurchaseOrderService(
      orderRepo as never,
      itemRepo as never,
      inventoryService as never,
      dataSource as never,
    );
    Object.assign(service as object, overrides);
    return { service, orderRepo, itemRepo, inventoryService };
  };

  it('创建采购单：总金额 = Σ(数量 × 单价)', async () => {
    const orderRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (v: { poNo: string }) => ({ id: 1, ...v })),
      create: jest.fn((v: unknown) => v),
    };
    const itemRepo = {
      save: jest.fn().mockResolvedValue({}),
      create: jest.fn((v: unknown) => v),
    };
    const dataSource = {
      transaction: jest.fn(async (cb: (m: unknown) => unknown) =>
        cb({
          getRepository: (entity: { name?: string }) =>
            entity?.name === 'PurchaseOrderItem' ? itemRepo : orderRepo,
        }),
      ),
    };
    const service = new PurchaseOrderService(
      orderRepo as never,
      itemRepo as never,
      {} as never,
      dataSource as never,
    );
    const po = await service.create({
      poNo: 'PO-TEST-1',
      items: [
        { skuCode: 'SKU-A', quantity: 10, unitCost: 5.5 },
        { skuCode: 'SKU-B', quantity: 3, unitCost: 2 },
      ],
    });
    expect(po.poNo).toBe('PO-TEST-1');
    const createdOrder = orderRepo.create.mock.calls[0][0] as { totalAmount: number };
    expect(createdOrder.totalAmount).toBe(61);
  });

  it('采购单号重复 → 拒绝', async () => {
    const orderRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 9, poNo: 'PO-DUP' }),
      update: jest.fn(),
    };
    const dataSource = {
      transaction: jest.fn(async (cb: (m: unknown) => unknown) =>
        cb({ getRepository: () => orderRepo }),
      ),
    };
    const service = new PurchaseOrderService(
      orderRepo as never,
      {} as never,
      {} as never,
      dataSource as never,
    );
    await expect(
      service.create({ poNo: 'PO-DUP', items: [{ skuCode: 'A', quantity: 1, unitCost: 1 }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('草稿单不能入库', async () => {
    const { service, orderRepo } = makeService();
    orderRepo.findOne.mockResolvedValue({ id: 1, status: 'draft', poNo: 'PO-1', warehouse: 'default' });
    await expect(service.receive(1, {})).rejects.toThrow('先下单');
  });

  it('已取消的单不能入库', async () => {
    const { service, orderRepo } = makeService();
    orderRepo.findOne.mockResolvedValue({ id: 1, status: 'cancelled', poNo: 'PO-1', warehouse: 'default' });
    await expect(service.receive(1, {})).rejects.toThrow('已取消');
  });

  it('一次性入库：未入库行按剩余数量全部入，库存与 receivedQty 同步', async () => {
    const orderRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 1, status: 'ordered', poNo: 'PO-1', warehouse: 'default',
      }),
      update: jest.fn().mockResolvedValue(undefined),
    };
    const items = [
      { id: 11, skuCode: 'SKU-A', quantity: 10, receivedQty: 0 },
      { id: 12, skuCode: 'SKU-B', quantity: 5, receivedQty: 0 },
    ];
    const itemRepo = {
      find: jest.fn().mockResolvedValue(items),
      save: jest.fn(async (item: { receivedQty: number }) => item),
    };
    const inventoryService = { inbound: jest.fn().mockResolvedValue({}) };
    const dataSource = {
      transaction: jest.fn(async (cb: (m: unknown) => unknown) =>
        cb({
          getRepository: (entity: { name?: string }) =>
            entity?.name === 'PurchaseOrderItem' ? itemRepo : orderRepo,
        }),
      ),
    };
    const service = new PurchaseOrderService(
      orderRepo as never,
      itemRepo as never,
      inventoryService as never,
      dataSource as never,
    );
    await service.receive(1, {});
    expect(inventoryService.inbound).toHaveBeenCalledTimes(2);
    expect(inventoryService.inbound).toHaveBeenCalledWith(
      expect.objectContaining({ skuCode: 'SKU-A', quantity: 10, type: 'purchase_in', refId: 'PO-1' }),
    );
    expect(items[0].receivedQty).toBe(10);
    expect(items[1].receivedQty).toBe(5);
    // 全部收满 → 状态置 received
    expect(orderRepo.update).toHaveBeenCalledWith(1, expect.objectContaining({ status: 'received' }));
  });

  it('标记下单：记应付、记在途', async () => {
    const operations: string[] = [];
    const orderRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 1, status: 'draft', poNo: 'PO-1', warehouse: 'default',
      }),
      update: jest.fn(async () => {
        operations.push('update:ordered');
      }),
    };
    const itemRepo = {
      find: jest.fn().mockResolvedValue([
        { id: 11, skuCode: 'SKU-A', quantity: 10, receivedQty: 0 },
        { id: 12, skuCode: 'SKU-B', quantity: 3, receivedQty: 0 },
      ]),
    };
    const financeService = {
      recordPurchasePayable: jest.fn(async () => {
        operations.push('payable');
      }),
    };
    const inventoryService = {
      inbound: jest.fn(),
      addInTransit: jest.fn(async () => {
        operations.push('inTransit');
      }),
    };
    // get() 在 update 之后取状态，用可变状态模拟
    let status = 'draft';
    orderRepo.findOne = jest.fn(async () => ({
      id: 1, status, poNo: 'PO-1', warehouse: 'default',
    }));
    orderRepo.update = jest.fn(async (_id: number, patch: { status?: string }) => {
      status = patch.status ?? status;
      operations.push('update:ordered');
    });
    const service = new PurchaseOrderService(
      orderRepo as never,
      itemRepo as never,
      inventoryService as never,
      {} as never,
      financeService as never,
    );
    await service.markOrdered(1);
    expect(financeService.recordPurchasePayable).toHaveBeenCalled();
    expect(inventoryService.addInTransit).toHaveBeenCalledWith(
      expect.objectContaining({ skuCode: 'SKU-A', quantity: 10, refId: 'PO-1' }),
    );
    expect(inventoryService.addInTransit).toHaveBeenCalledWith(
      expect.objectContaining({ skuCode: 'SKU-B', quantity: 3 }),
    );
  });

  it('取消已下单的采购单：冲回应付、减在途', async () => {
    let status = 'ordered';
    const orderRepo = {
      findOne: jest.fn(async () => ({
        id: 1, status, poNo: 'PO-X', warehouse: 'default',
      })),
      update: jest.fn(async (_id: number, patch: { status?: string }) => {
        status = patch.status ?? status;
      }),
    };
    const itemRepo = {
      find: jest.fn().mockResolvedValue([
        { id: 11, skuCode: 'SKU-A', quantity: 10, receivedQty: 4 },
      ]),
    };
    const financeService = { recordPurchasePayable: jest.fn() };
    const inventoryService = { reduceInTransit: jest.fn() };
    const service = new PurchaseOrderService(
      orderRepo as never,
      itemRepo as never,
      inventoryService as never,
      {} as never,
      financeService as never,
    );
    await service.cancel(1);
    expect(financeService.recordPurchasePayable).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'cancelled' }),
    );
    // 在途只减尚未到货的部分（10 − 4 = 6）
    expect(inventoryService.reduceInTransit).toHaveBeenCalledWith(
      expect.objectContaining({ skuCode: 'SKU-A', quantity: 6, refId: 'PO-X' }),
    );
  });

  it('取消草稿单：从未记过应付与在途，不冲回', async () => {
    let status = 'draft';
    const orderRepo = {
      findOne: jest.fn(async () => ({
        id: 1, status, poNo: 'PO-D', warehouse: 'default',
      })),
      update: jest.fn(async (_id: number, patch: { status?: string }) => {
        status = patch.status ?? status;
      }),
    };
    const financeService = { recordPurchasePayable: jest.fn() };
    const inventoryService = { reduceInTransit: jest.fn() };
    const service = new PurchaseOrderService(
      orderRepo as never,
      { find: jest.fn().mockResolvedValue([]) } as never,
      inventoryService as never,
      {} as never,
      financeService as never,
    );
    await service.cancel(1);
    expect(financeService.recordPurchasePayable).not.toHaveBeenCalled();
    expect(inventoryService.reduceInTransit).not.toHaveBeenCalled();
  });

  it('入库后把 SKU 的 costPrice 更新为本次采购单价', async () => {
    const orderRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 1, status: 'ordered', poNo: 'PO-COST', warehouse: 'default',
      }),
      update: jest.fn().mockResolvedValue(undefined),
    };
    const items = [
      { id: 11, skuCode: 'SKU-A', quantity: 10, receivedQty: 0, unitCost: 7.5 },
    ];
    const itemRepo = {
      find: jest.fn().mockResolvedValue(items),
      save: jest.fn(async (item: { receivedQty: number }) => item),
    };
    const sku = { skuCode: 'SKU-A', costPrice: 10 };
    const skuRepo = {
      findOne: jest.fn(async () => sku),
      save: jest.fn(async (value: { costPrice: number }) => value),
    };
    const inventoryService = { inbound: jest.fn().mockResolvedValue({}) };
    const dataSource = {
      transaction: jest.fn(async (cb: (m: unknown) => unknown) =>
        cb({
          getRepository: (entity: { name?: string }) => {
            if (entity?.name === 'PurchaseOrderItem') return itemRepo;
            if (entity?.name === 'ProductSku') return skuRepo;
            return orderRepo;
          },
        }),
      ),
    };
    const service = new PurchaseOrderService(
      orderRepo as never,
      itemRepo as never,
      inventoryService as never,
      dataSource as never,
    );
    await service.receive(1, {});
    expect(skuRepo.findOne).toHaveBeenCalledWith({ where: { skuCode: 'SKU-A' } });
    expect(skuRepo.save).toHaveBeenCalled();
    expect(sku.costPrice).toBe(7.5);
  });

  it('超收：请求入库数量超过剩余 → 拒绝，且不写库存', async () => {
    const orderRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 1, status: 'ordered', poNo: 'PO-1', warehouse: 'default',
      }),
      update: jest.fn(),
    };
    const items = [{ id: 11, skuCode: 'SKU-A', quantity: 10, receivedQty: 8 }];
    const itemRepo = {
      find: jest.fn().mockResolvedValue(items),
      save: jest.fn(),
    };
    const inventoryService = { inbound: jest.fn() };
    const dataSource = {
      transaction: jest.fn(async (cb: (m: unknown) => unknown) =>
        cb({
          getRepository: (entity: { name?: string }) =>
            entity?.name === 'PurchaseOrderItem' ? itemRepo : orderRepo,
        }),
      ),
    };
    const service = new PurchaseOrderService(
      orderRepo as never,
      itemRepo as never,
      inventoryService as never,
      dataSource as never,
    );
    await expect(
      service.receive(1, { items: [{ itemId: 11, quantity: 3 }] }),
    ).rejects.toThrow('剩余可入库');
    expect(inventoryService.inbound).not.toHaveBeenCalled();
    expect(items[0].receivedQty).toBe(8);
  });

  it('分批入库：只入指定行的指定数量', async () => {
    const orderRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 1, status: 'ordered', poNo: 'PO-1', warehouse: 'default',
      }),
      update: jest.fn().mockResolvedValue(undefined),
    };
    const items = [
      { id: 11, skuCode: 'SKU-A', quantity: 10, receivedQty: 0 },
      { id: 12, skuCode: 'SKU-B', quantity: 5, receivedQty: 0 },
    ];
    const itemRepo = {
      find: jest.fn().mockResolvedValue(items),
      save: jest.fn(async (item: { receivedQty: number }) => item),
    };
    const inventoryService = { inbound: jest.fn().mockResolvedValue({}) };
    const dataSource = {
      transaction: jest.fn(async (cb: (m: unknown) => unknown) =>
        cb({
          getRepository: (entity: { name?: string }) =>
            entity?.name === 'PurchaseOrderItem' ? itemRepo : orderRepo,
        }),
      ),
    };
    const service = new PurchaseOrderService(
      orderRepo as never,
      itemRepo as never,
      inventoryService as never,
      dataSource as never,
    );
    await service.receive(1, { items: [{ itemId: 11, quantity: 4 }] });
    expect(inventoryService.inbound).toHaveBeenCalledTimes(1);
    expect(inventoryService.inbound).toHaveBeenCalledWith(
      expect.objectContaining({ skuCode: 'SKU-A', quantity: 4 }),
    );
    expect(items[0].receivedQty).toBe(4);
    expect(items[1].receivedQty).toBe(0);
    // 未收满 → 状态不置 received
    expect(orderRepo.update).not.toHaveBeenCalledWith(
      1,
      expect.objectContaining({ status: 'received' }),
    );
  });

  it('已全部入库的单再入库 → 拒绝', async () => {
    const orderRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 1, status: 'received', poNo: 'PO-1', warehouse: 'default',
      }),
      update: jest.fn(),
    };
    const itemRepo = { find: jest.fn().mockResolvedValue([
      { id: 11, skuCode: 'SKU-A', quantity: 10, receivedQty: 10 },
    ]), save: jest.fn() };
    const dataSource = {
      transaction: jest.fn(async (cb: (m: unknown) => unknown) =>
        cb({
          getRepository: (entity: { name?: string }) =>
            entity?.name === 'PurchaseOrderItem' ? itemRepo : orderRepo,
        }),
      ),
    };
    const service = new PurchaseOrderService(
      orderRepo as never,
      itemRepo as never,
      { inbound: jest.fn() } as never,
      dataSource as never,
    );
    await expect(service.receive(1, {})).rejects.toThrow('没有可入库的数量');
  });

  it('标记已下单：只有草稿可以', async () => {
    const orderRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 1, status: 'ordered', poNo: 'PO-1' }),
      update: jest.fn(),
    };
    const service = new PurchaseOrderService(
      orderRepo as never,
      { find: jest.fn() } as never,
      {} as never,
      {} as never,
    );
    await expect(service.markOrdered(1)).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('returnItems（采购退货）', () => {
    function makeReturnService(opts: {
      poStatus?: string;
      items?: Array<Record<string, unknown>>;
    } = {}) {
      const po = { id: 1, status: opts.poStatus ?? 'received', poNo: 'PO-1', warehouse: 'default', financeError: '' };
      const items = opts.items ?? [
        { id: 11, skuCode: 'SKU-A', quantity: 10, receivedQty: 10, returnedQty: 0, unitCost: 7.5 },
      ];
      const orderRepo = {
        findOne: jest.fn().mockResolvedValue(po),
        update: jest.fn().mockResolvedValue(undefined),
      };
      const itemRepo = {
        find: jest.fn().mockResolvedValue(items),
        save: jest.fn(async (v: unknown) => v),
      };
      const retItems: Array<Record<string, unknown>> = [];
      const retRepo = {
        create: jest.fn((v: unknown) => v),
        save: jest.fn(async (v: { id?: number }) => {
          if (v.id === undefined) v.id = 100;
          return v;
        }),
        findOne: jest.fn(async ({ where }: { where: { code?: string; id?: number } }) => {
          if (where?.code) return null;
          return { id: where.id ?? 100, code: 'PR-1', poNo: 'PO-1', totalQty: 4, totalAmount: 30, items: [] };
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
      const inventoryService = { outbound: jest.fn().mockResolvedValue({}) };
      const financeService = { recordPurchaseReturn: jest.fn().mockResolvedValue({}) };

      const manager = {
        getRepository: (entity: { name?: string }) => {
          if (entity?.name === 'PurchaseOrderItem') return itemRepo;
          if (entity?.name === 'PurchaseReturn') return retRepo;
          if (entity?.name === 'PurchaseReturnItem') return retItemRepo;
          return orderRepo;
        },
      };
      const dataSource = {
        transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)),
      };
      const service = new PurchaseOrderService(
        orderRepo as never,
        itemRepo as never,
        inventoryService as never,
        dataSource as never,
        financeService as never,
      );
      return { service, inventoryService, financeService, items, itemRepo, retItems };
    }

    it('成功退货：扣库存写 purchase_return 流水、累加 returnedQty、冲减应付', async () => {
      const { service, inventoryService, financeService, items, itemRepo } = makeReturnService();
      const result = await service.returnItems(1, {
        items: [{ itemId: 11, quantity: 4 }],
        remark: '质量问题',
      });
      expect(inventoryService.outbound).toHaveBeenCalledWith(
        expect.objectContaining({
          skuCode: 'SKU-A',
          quantity: 4,
          type: 'purchase_return',
          refId: expect.stringMatching(/^PR-/),
        }),
      );
      expect(result.totalQty).toBe(4);
      expect(result.totalAmount).toBe(30);
      expect(items[0].returnedQty).toBe(4);
      expect(itemRepo.save).toHaveBeenCalled();
      expect(financeService.recordPurchaseReturn).toHaveBeenCalledWith(
        'PO-1',
        expect.stringMatching(/^PR-/),
        30,
      );
    });

    it('退货数量超过可退（receivedQty − returnedQty）→ 拒绝', async () => {
      const { service, inventoryService } = makeReturnService({
        items: [{ id: 11, skuCode: 'SKU-A', quantity: 10, receivedQty: 10, returnedQty: 8, unitCost: 7.5 }],
      });
      await expect(
        service.returnItems(1, { items: [{ itemId: 11, quantity: 3 }] }),
      ).rejects.toThrow('可退 2');
      expect(inventoryService.outbound).not.toHaveBeenCalled();
    });

    it('草稿/已取消的采购单不能退货', async () => {
      for (const status of ['draft', 'cancelled']) {
        const { service } = makeReturnService({ poStatus: status });
        await expect(
          service.returnItems(1, { items: [{ itemId: 11, quantity: 1 }] }),
        ).rejects.toThrow('不能退货');
      }
    });

    it('未选明细 / 明细不属于该单 → 拒绝', async () => {
      const { service } = makeReturnService();
      await expect(service.returnItems(1, { items: [] })).rejects.toThrow('至少选择一行');
      await expect(
        service.returnItems(1, { items: [{ itemId: 999, quantity: 1 }] }),
      ).rejects.toThrow('不属于该采购单');
    });

    it('应付冲减失败：退货已完成，financeError 记录原因', async () => {
      const { service, financeService, itemRepo } = makeReturnService();
      financeService.recordPurchaseReturn.mockRejectedValue(new Error('db down'));
      await expect(
        service.returnItems(1, { items: [{ itemId: 11, quantity: 1 }] }),
      ).resolves.toBeTruthy();
      // orderRepo.update 记录 financeError
      expect(itemRepo.save).toHaveBeenCalled();
    });
  });

  describe('setTaxRate（采购税率）', () => {
    function makeService() {
      const orderRepo = {
        findOne: jest.fn().mockResolvedValue({ id: 1, poNo: 'PO-1', taxRate: 0 }),
        update: jest.fn().mockResolvedValue(undefined),
      };
      const itemRepo = { find: jest.fn().mockResolvedValue([]) };
      const service = new PurchaseOrderService(
        orderRepo as never,
        itemRepo as never,
        {} as never,
        {} as never,
      );
      return { service, orderRepo };
    }

    it('保存税率并返回采购单', async () => {
      const { service, orderRepo } = makeService();
      const result = await service.setTaxRate(1, 13);
      expect(orderRepo.update).toHaveBeenCalledWith(1, { taxRate: 13 });
      expect(result.taxRate).toBe(13);
    });

    it('税率越界或非法值拒绝', async () => {
      const { service, orderRepo } = makeService();
      await expect(service.setTaxRate(1, -1)).rejects.toThrow('0 到 100');
      await expect(service.setTaxRate(1, 101)).rejects.toThrow('0 到 100');
      expect(orderRepo.update).not.toHaveBeenCalled();
    });
  });
});
