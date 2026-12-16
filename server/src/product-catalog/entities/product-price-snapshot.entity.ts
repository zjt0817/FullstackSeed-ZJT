import { Column, Entity, Index } from 'typeorm';

const decimalTransformer = {
  to: (value?: number | null) => value ?? 0,
  from: (value: string | number | null) => (value === null ? 0 : Number(value)),
};

/**
 * 价格快照：SKU 每次改价留一条历史记录。
 *
 * 为什么需要它：`product_skus` 原来连价格字段都没有，售价只在浏览器内存里
 * 按模板公式算出来 —— 这意味着「这个商品上个月卖多少钱」根本查不到，
 * 毛利报表也就无从做起。
 *
 * 快照冻结当时的成本与售价，后续改采购价不会污染历史毛利。
 */
@Entity('product_price_snapshots')
@Index('IDX_pps_sku', ['skuId'])
@Index('IDX_pps_created', ['createdAt'])
export class ProductPriceSnapshot {
  @Column({ type: 'int', primary: true, generated: true })
  id: number;

  /** 关联 product_skus.id（不设外键：SKU 软删后历史价格仍要保留） */
  @Column({ type: 'int' })
  skuId: number;

  /** 采购价（人民币） */
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  costPrice: number;

  /** 头程费用（人民币） */
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  headFee: number;

  /** 售价（人民币） */
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  salePrice: number;

  /** 平台抽成/其他费用（人民币） */
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  platformFee: number;

  /** 毛利率分母用：（售价 − 成本）/ 售价；保留 4 位小数避免 37.5% 这类数被截断 */
  @Column({
    type: 'decimal',
    precision: 8,
    scale: 4,
    default: 0,
    transformer: decimalTransformer,
  })
  marginRate: number;

  /** 改价人用户名 */
  @Column({ type: 'varchar', length: 64, default: '' })
  changedBy: string;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;
}
