import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * SKU 价格字段 + 价格快照表。
 *
 * 背景：product_skus 原来没有价格字段，售价只在浏览器里按模板公式算出来
 * （模板的 pricing 存在 miaoshou_temu_templates.pricing），刷新页面就没了。
 * 结果是「这个 SKU 上个月卖多少钱」「毛利多少」都查不到。
 *
 * 本次改动：
 * - 给 product_skus 加 costPrice / headFee / salePrice / platformFee 四列；
 * - 新建 product_price_snapshots，每次改价追加一条，历史可查。
 *
 * 四列都设 NOT NULL DEFAULT 0：老 SKU 读出来就是 0（「尚未定价」），
 * 而不是 NULL 导致前端判断分支变复杂。
 */
export class AddSkuPricingAndSnapshots1795000700000
  implements MigrationInterface
{
  name = 'AddSkuPricingAndSnapshots1795000700000';

  /** 给表补列；MySQL 没有 ADD COLUMN IF NOT EXISTS，先查 INFORMATION_SCHEMA */
  private async addColumnIfMissing(
    queryRunner: QueryRunner,
    table: string,
    column: string,
    definition: string,
  ) {
    const rows = await queryRunner.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column],
    );
    if (rows.length) return;
    await queryRunner.query(`ALTER TABLE \`${table}\` ADD COLUMN ${definition}`);
  }

  private async dropColumnIfExists(
    queryRunner: QueryRunner,
    table: string,
    column: string,
  ) {
    const rows = await queryRunner.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column],
    );
    if (!rows.length) return;
    await queryRunner.query(
      `ALTER TABLE \`${table}\` DROP COLUMN \`${column}\``,
    );
  }

  async up(queryRunner: QueryRunner): Promise<void> {
    await this.addColumnIfMissing(
      queryRunner,
      'product_skus',
      'costPrice',
      'costPrice decimal(12,2) NOT NULL DEFAULT 0',
    );
    await this.addColumnIfMissing(
      queryRunner,
      'product_skus',
      'headFee',
      'headFee decimal(12,2) NOT NULL DEFAULT 0',
    );
    await this.addColumnIfMissing(
      queryRunner,
      'product_skus',
      'salePrice',
      'salePrice decimal(12,2) NOT NULL DEFAULT 0',
    );
    await this.addColumnIfMissing(
      queryRunner,
      'product_skus',
      'platformFee',
      'platformFee decimal(12,2) NOT NULL DEFAULT 0',
    );

    if (!(await queryRunner.hasTable('product_price_snapshots'))) {
      await queryRunner.query(`
        CREATE TABLE product_price_snapshots (
          id int NOT NULL AUTO_INCREMENT,
          skuId int NOT NULL,
          costPrice decimal(12,2) NOT NULL DEFAULT 0,
          headFee decimal(12,2) NOT NULL DEFAULT 0,
          salePrice decimal(12,2) NOT NULL DEFAULT 0,
          platformFee decimal(12,2) NOT NULL DEFAULT 0,
          marginRate decimal(8,4) NOT NULL DEFAULT 0,
          changedBy varchar(64) NOT NULL DEFAULT '',
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY IDX_pps_sku (skuId),
          KEY IDX_pps_created (createdAt)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('product_price_snapshots')) {
      await queryRunner.query('DROP TABLE product_price_snapshots');
    }
    for (const column of ['costPrice', 'headFee', 'salePrice', 'platformFee']) {
      await this.dropColumnIfExists(queryRunner, 'product_skus', column);
    }
  }
}
