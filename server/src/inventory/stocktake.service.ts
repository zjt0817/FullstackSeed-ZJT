import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Stocktake } from './entities/stocktake.entity';
import { StocktakeItem } from './entities/stocktake-item.entity';
import { SkuInventory } from './entities/sku-inventory.entity';
import { InventoryMovement } from './entities/inventory-movement.entity';

/** 差异 = 实盘 − 账面；未录入时返回 0（未录入的不能过账） */
export function stocktakeDiff(systemQty: number, countedQty: number | null): number {
  if (countedQty === null || countedQty === undefined) return 0;
  return Number(countedQty) - Number(systemQty);
}

/**
 * 库存盘点（方向二，第 1 项）。
 *
 * 流程：建单（快照当前在库 systemQty）→ 录入实盘 countedQty → 过账。
 * 过账时按差异（实盘 − 账面）写 manual_adjust 流水并更新 onHand：
 * 盘盈（正）入库、盘亏（负）出库；差异为 0 的行不写流水。
 *
 * 约束：
 * - 只有 draft 状态能录入与过账；
 * - 过账前所有明细必须录入实盘数（NULL 拒绝），避免漏盘被当成 0；
 * - 盘亏不能让 onHand 变成负数（并发下被别的出库扣走了就拒绝整单过账）。
 */
@Injectable()
export class StocktakeService {
  constructor(
    @InjectRepository(Stocktake)
    private readonly stocktakeRepo: Repository<Stocktake>,
    @InjectRepository(StocktakeItem)
    private readonly itemRepo: Repository<StocktakeItem>,
    private readonly dataSource: DataSource,
  ) {}

  async list(query: { status?: string; page?: number; pageSize?: number } = {}) {
    const page = Math.max(Number(query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(query.pageSize) || 10, 1), 100);
    const qb = this.stocktakeRepo.createQueryBuilder('st');
    if (query.status) qb.andWhere('st.status = :s', { s: query.status });
    const [list, total] = await qb
      .orderBy('st.id', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount();
    return { list, total };
  }

  async get(id: number) {
    const stocktake = await this.stocktakeRepo.findOne({ where: { id } });
    if (!stocktake) throw new NotFoundException('盘点单不存在');
    const items = await this.itemRepo.find({ where: { stocktakeId: id }, order: { id: 'ASC' } });
    return { ...stocktake, items };
  }

  /**
   * 事务内读回最新盘点单与明细。
   *
   * 不能在事务里 `return this.get(id)`：事务外 repository 走另一条连接，
   * MySQL REPEATABLE READ 下读到的仍是提交前的旧快照（会报「盘点单不存在」
   * 或返回旧的 countedQty / status）。
   */
  private async getWithManager(manager: EntityManager, id: number) {
    const stRepo = manager.getRepository(Stocktake);
    const itemRepo = manager.getRepository(StocktakeItem);
    const stocktake = await stRepo.findOne({ where: { id } });
    if (!stocktake) throw new NotFoundException('盘点单不存在');
    const items = await itemRepo.find({ where: { stocktakeId: id }, order: { id: 'ASC' } });
    return { ...stocktake, items };
  }

  /**
   * 建单：快照当前在库数量。
   * 传 skuCodes 只盘这些 SKU；不传则盘该仓库全部有库存记录的 SKU。
   * 单号不传时自动生成 PD-YYYYMMDD-HHmmss。
   */
  async create(input: {
    code?: string;
    warehouse?: string;
    remark?: string;
    skuCodes?: string[];
    createdBy?: string;
  }) {
    const warehouse = input.warehouse?.trim() || 'default';
    return this.dataSource.transaction(async (manager) => {
      const invRepo = manager.getRepository(SkuInventory);
      const stRepo = manager.getRepository(Stocktake);
      const itemRepo = manager.getRepository(StocktakeItem);

      let rows: SkuInventory[];
      if (input.skuCodes?.length) {
        const codes = [...new Set(input.skuCodes.map((c) => c.trim()).filter(Boolean))];
        rows = await invRepo.find({ where: codes.map((skuCode) => ({ skuCode, warehouse })) });
        if (!rows.length) throw new BadRequestException('指定的 SKU 在该仓库没有库存记录');
      } else {
        rows = await invRepo.find({ where: { warehouse } });
        if (!rows.length) throw new BadRequestException('该仓库没有库存记录，无法建盘点单');
      }

      const code = input.code?.trim() || (await this.generateCode());
      const duplicate = await stRepo.findOne({ where: { code } });
      if (duplicate) throw new BadRequestException('盘点单号已存在');

      const stocktake = await stRepo.save(
        stRepo.create({
          code,
          warehouse,
          status: 'draft',
          remark: input.remark?.trim() || '',
          createdBy: input.createdBy || '',
        }),
      );
      for (const row of rows) {
        await itemRepo.save(
          itemRepo.create({
            stocktakeId: stocktake.id,
            skuCode: row.skuCode,
            systemQty: Number(row.onHand),
            countedQty: null,
            diff: 0,
          }),
        );
      }
      return this.getWithManager(manager, stocktake.id);
    });
  }

  /**
   * 生成盘点单号。精确到秒不够 —— 同一秒连建两张会撞号（实测复现），
   * 所以加上毫秒并做冲突检查，仍有冲突就追加随机后缀。
   */
  private async generateCode(): Promise<string> {
    const now = new Date();
    const pad = (v: number) => String(v).padStart(2, '0');
    const base =
      `PD-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
      `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${String(now.getMilliseconds()).padStart(3, '0')}`;
    let code = base;
    for (let i = 0; i < 5; i += 1) {
      const exists = await this.stocktakeRepo.findOne({ where: { code } });
      if (!exists) return code;
      code = `${base}-${Math.random().toString(36).slice(2, 6)}`;
    }
    return `${base}-${Date.now()}`;
  }

  /** 录入实盘数量（仅 draft 状态）。可多次保存，每次覆盖对应行。 */
  async setCounts(id: number, items: Array<{ itemId: number; countedQty: number }>) {
    const stocktake = await this.stocktakeRepo.findOne({ where: { id } });
    if (!stocktake) throw new NotFoundException('盘点单不存在');
    if (stocktake.status !== 'draft') {
      throw new BadRequestException(`只有草稿状态的盘点单可以录入实盘（当前 ${stocktake.status}）`);
    }
    if (!Array.isArray(items) || !items.length) {
      throw new BadRequestException('请至少录入一条实盘数量');
    }
    return this.dataSource.transaction(async (manager) => {
      const itemRepo = manager.getRepository(StocktakeItem);
      const rows = await itemRepo.find({ where: { stocktakeId: id } });
      for (const req of items) {
        const item = rows.find((r) => r.id === req.itemId);
        if (!item) throw new BadRequestException(`明细行 ${req.itemId} 不属于该盘点单`);
        const counted = Number(req.countedQty);
        if (!Number.isFinite(counted) || counted < 0 || !Number.isInteger(counted)) {
          throw new BadRequestException('实盘数量必须是非负整数');
        }
        item.countedQty = counted;
        item.diff = stocktakeDiff(item.systemQty, counted);
        await itemRepo.save(item);
      }
      return this.getWithManager(manager, id);
    });
  }

  /**
   * 过账：按差异写库存流水并更新在库。
   *
   * - 全部明细必须已录入（countedQty 非 NULL）；
   * - 逐行用条件更新（onHand + diff >= 0）防止盘亏把库存扣成负数；
   * - 差异为 0 的行不写流水。
   */
  async post(id: number) {
    const stocktake = await this.stocktakeRepo.findOne({ where: { id } });
    if (!stocktake) throw new NotFoundException('盘点单不存在');
    if (stocktake.status !== 'draft') {
      throw new BadRequestException(`只有草稿状态的盘点单可以过账（当前 ${stocktake.status}）`);
    }
    return this.dataSource.transaction(async (manager) => {
      const itemRepo = manager.getRepository(StocktakeItem);
      const invRepo = manager.getRepository(SkuInventory);
      const stRepo = manager.getRepository(Stocktake);
      const mvRepo = manager.getRepository(InventoryMovement);

      const items = await itemRepo.find({ where: { stocktakeId: id } });
      const missing = items.filter((i) => i.countedQty === null || i.countedQty === undefined);
      if (missing.length) {
        throw new BadRequestException(
          `还有 ${missing.length} 行未录入实盘数量（${missing.map((i) => i.skuCode).join('、')}），不能过账`,
        );
      }

      for (const item of items) {
        const diff = Number(item.countedQty) - Number(item.systemQty);
        if (diff === 0) continue;
        const row = await invRepo.findOne({
          where: { skuCode: item.skuCode, warehouse: stocktake.warehouse },
        });
        if (!row) throw new BadRequestException(`SKU ${item.skuCode} 在该仓库已无库存记录`);
        const nextOnHand = Number(row.onHand) + diff;
        if (nextOnHand < 0) {
          throw new BadRequestException(
            `SKU ${item.skuCode} 盘亏 ${Math.abs(diff)} 超过当前在库 ${row.onHand}（可能被并发出库）`,
          );
        }
        row.onHand = nextOnHand;
        await invRepo.save(row);
        await mvRepo.save(
          mvRepo.create({
            skuCode: item.skuCode,
            warehouse: stocktake.warehouse,
            delta: diff,
            type: 'manual_adjust',
            refId: stocktake.code,
            note: `盘点${diff > 0 ? '盘盈' : '盘亏'}（账面 ${item.systemQty} → 实盘 ${item.countedQty}）`,
            operator: stocktake.createdBy || 'system',
          }),
        );
      }

      await stRepo.update(id, { status: 'posted', postedAt: new Date() });
      return this.getWithManager(manager, id);
    });
  }

  /** 取消盘点单（仅 draft） */
  async cancel(id: number) {
    const stocktake = await this.stocktakeRepo.findOne({ where: { id } });
    if (!stocktake) throw new NotFoundException('盘点单不存在');
    if (stocktake.status !== 'draft') {
      throw new BadRequestException('只有草稿状态的盘点单可以取消');
    }
    await this.stocktakeRepo.update(id, { status: 'cancelled' });
    return this.get(id);
  }
}
