import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';

/** decimal 在 MySQL 里以字符串返回，统一转成 number，避免前端拿到 "0.00" */
const decimalTransformer = {
  to: (value?: number | null) => value ?? 0,
  from: (value: string | number | null) => (value === null ? 0 : Number(value)),
};

@Entity('product_skus')
export class ProductSku extends BaseEntity {
  @Index()
  @Column({ type: 'int' })
  productId: number;

  @Index({ unique: true })
  @Column({ length: 100 })
  skuCode: string;

  /** 同一产品下可用于区分 SKU 的展示名称，例如「蓝色 / 256G」。 */
  @Column({ length: 160, default: '' })
  name: string;

  /** SKU 的真实业务参数，例如颜色、容量、重量、尺寸。 */
  @Column({ type: 'simple-json' })
  specifications: Record<string, unknown>;

  @Column({ type: 'tinyint', default: true })
  isEnabled: boolean;

  /**
   * 价格四件套。
   *
   * 原来 SKU 没有价格字段，售价只在浏览器里按模板公式临时算 —— 刷新就没了，
   * 也无法回答「这个 SKU 上个月卖多少钱 / 毛利多少」。这里落库后：
   * - 采购价用于毛利核算；
   * - 售价是最终对外价格（人工改价或模板重算后写回）；
   * - 每次改价同时写一条 product_price_snapshots，历史可查。
   *
   * 全部 NOT NULL DEFAULT 0：老数据读出来就是 0（尚未定价），
   * 不用额外处理 NULL 分支。是否「已定价」用 salePrice > 0 判断。
   */
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  costPrice: number;

  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  headFee: number;

  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  salePrice: number;

  @Column({
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  platformFee: number;

  /** 内部 Agent 写入幂等键；普通 CRUD 不接收或展示此字段。 */
  @Index('UQ_product_skus_agent_operation', { unique: true })
  @Column({ type: 'varchar', length: 120, nullable: true, select: false })
  agentOperationKey: string | null;
}
