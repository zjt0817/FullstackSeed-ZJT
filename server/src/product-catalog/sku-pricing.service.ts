import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProductSku } from './entities/product-sku.entity';
import { ProductPriceSnapshot } from './entities/product-price-snapshot.entity';

/**
 * SKU 价格与毛利。
 *
 * 价格落库之后，毛利可以直接从 SKU 行上的四个金额算出来：
 *   毛利 = 售价 − 采购价 − 头程 − 平台费
 *   毛利率 = 毛利 / 售价
 *
 * 与妙手模板里的定价公式（pricing.ts）是两回事：那个是「按货源价算售价」的
 * 规则，这个算「已经定好价之后实际赚多少」。两者都保留，各管一段。
 */
export interface SkuPricingInput {
  costPrice?: number;
  headFee?: number;
  salePrice?: number;
  platformFee?: number;
}

export interface SkuPricingResult {
  costPrice: number;
  headFee: number;
  salePrice: number;
  platformFee: number;
  /** 毛利 = 售价 − 成本项；亏损时为负数，不能被截成 0 */
  grossProfit: number;
  /** 毛利率 = 毛利 / 售价；售价为 0 时返回 0 */
  marginRate: number;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundRate(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** 负值按 0：采购价/头程/平台费为负没有业务含义 */
function nonNegative(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return num < 0 ? 0 : round(num);
}

/**
 * 从 SKU 的四个金额算毛利。
 *
 * 抽成纯函数便于单测：毛利算错不会报错，只会让人少赚钱 —— 必须用固定输入钉死。
 * 注意 `grossProfit` 允许为负（亏损），只有成本项做非负钳制。
 */
export function computeSkuMargin(input: SkuPricingInput): SkuPricingResult {
  const costPrice = nonNegative(input.costPrice);
  const headFee = nonNegative(input.headFee);
  const platformFee = nonNegative(input.platformFee);
  const salePrice = nonNegative(input.salePrice);

  const totalCost = costPrice + headFee + platformFee;
  const grossProfit = round(salePrice - totalCost);
  const marginRate = salePrice > 0 ? roundRate(grossProfit / salePrice) : 0;

  return {
    costPrice,
    headFee,
    salePrice,
    platformFee,
    grossProfit,
    marginRate,
  };
}

@Injectable()
export class SkuPricingService {
  constructor(
    @InjectRepository(ProductSku)
    private readonly skuRepository: Repository<ProductSku>,
    @InjectRepository(ProductPriceSnapshot)
    private readonly snapshotRepository: Repository<ProductPriceSnapshot>,
  ) {}

  /** 读取 SKU 当前价格与毛利 */
  async getPricing(skuId: number) {
    const sku = await this.skuRepository.findOne({ where: { id: skuId } });
    if (!sku) throw new NotFoundException('SKU 不存在');
    return { skuId, ...computeSkuMargin(sku) };
  }

  /**
   * 改价并留下快照。
   *
   * 只有值真的变了才写快照 —— 否则重复点保存会刷出一堆无意义的行。
   * 快照与 SKU 更新放在同一事务里：不会出现「价格改了但快照没记」。
   */
  async updatePricing(
    skuId: number,
    input: SkuPricingInput,
    changedBy = '',
  ) {
    if (
      input.costPrice !== undefined &&
      (!Number.isFinite(Number(input.costPrice)) || Number(input.costPrice) < 0)
    ) {
      throw new BadRequestException('采购价不能为负数');
    }
    if (
      input.headFee !== undefined &&
      (!Number.isFinite(Number(input.headFee)) || Number(input.headFee) < 0)
    ) {
      throw new BadRequestException('头程费用不能为负数');
    }
    if (
      input.salePrice !== undefined &&
      (!Number.isFinite(Number(input.salePrice)) || Number(input.salePrice) < 0)
    ) {
      throw new BadRequestException('售价不能为负数');
    }
    if (
      input.platformFee !== undefined &&
      (!Number.isFinite(Number(input.platformFee)) ||
        Number(input.platformFee) < 0)
    ) {
      throw new BadRequestException('平台费用不能为负数');
    }

    return this.skuRepository.manager.transaction(async (manager) => {
      const skuRepo = manager.getRepository(ProductSku);
      const snapshotRepo = manager.getRepository(ProductPriceSnapshot);
      const sku = await skuRepo.findOne({ where: { id: skuId } });
      if (!sku) throw new NotFoundException('SKU 不存在');

      const before = computeSkuMargin(sku);
      const next = computeSkuMargin({
        costPrice: input.costPrice ?? before.costPrice,
        headFee: input.headFee ?? before.headFee,
        salePrice: input.salePrice ?? before.salePrice,
        platformFee: input.platformFee ?? before.platformFee,
      });

      const changed =
        next.costPrice !== before.costPrice ||
        next.headFee !== before.headFee ||
        next.salePrice !== before.salePrice ||
        next.platformFee !== before.platformFee;
      if (!changed) {
        return { skuId, ...before, snapshot: null };
      }

      sku.costPrice = next.costPrice;
      sku.headFee = next.headFee;
      sku.salePrice = next.salePrice;
      sku.platformFee = next.platformFee;
      await skuRepo.save(sku);

      const snapshot = snapshotRepo.create({
        skuId,
        costPrice: next.costPrice,
        headFee: next.headFee,
        salePrice: next.salePrice,
        platformFee: next.platformFee,
        marginRate: next.marginRate,
        changedBy,
      });
      await snapshotRepo.save(snapshot);

      return { skuId, ...next, snapshot };
    });
  }

  /** 某 SKU 的价格历史（倒序，最新在前） */
  async getHistory(skuId: number, limit = 50) {
    const sku = await this.skuRepository.findOne({ where: { id: skuId } });
    if (!sku) throw new NotFoundException('SKU 不存在');
    const take = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const rows = await this.snapshotRepository.find({
      where: { skuId },
      order: { id: 'DESC' },
      take,
    });
    return rows.map((row) => ({
      ...row,
      grossProfit: round(row.salePrice - row.costPrice - row.headFee - row.platformFee),
    }));
  }

  /**
   * 按当前采购价反推建议售价（成本加成）。
   *
   * 给定目标毛利率 m：售价 = 成本 / (1 − m)。
   * 用这个比「成本 × (1+m)」更适合零售：毛利率的口径就是 (售价−成本)/售价，
   * 商家说「我要 30% 毛利」时指的就是这个 m。
   */
  async suggestSalePrice(skuId: number, targetMarginRate: number) {
    const sku = await this.skuRepository.findOne({ where: { id: skuId } });
    if (!sku) throw new NotFoundException('SKU 不存在');
    const rate = Number(targetMarginRate);
    if (!Number.isFinite(rate) || rate < 0 || rate >= 1) {
      throw new BadRequestException('目标毛利率必须在 0 到 1 之间');
    }
    const totalCost = sku.costPrice + sku.headFee + sku.platformFee;
    const suggested = round(totalCost / (1 - rate));
    return {
      skuId,
      totalCost: round(totalCost),
      targetMarginRate: rate,
      suggestedSalePrice: suggested,
      // 售价为 0 时毛利率无意义，这里给 0 而不是 NaN
      currentMarginRate: computeSkuMargin(sku).marginRate,
    };
  }
}
