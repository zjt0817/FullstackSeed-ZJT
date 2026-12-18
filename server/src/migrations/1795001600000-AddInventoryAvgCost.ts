import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 移动加权平均成本（成本核算方向一）。
 *
 * sku_inventory 增加 avgCost：每次采购入库时重算：
 *   新均价 = (原在库 × 原均价 + 本次数量 × 本次采购价) ÷ (原在库 + 本次数量)
 *
 * 出库不改变均价（加权平均法下出库按当前均价结转成本）。
 * 回填：用 product_skus.costPrice 初始化现有库存行的均价。
 */
export class AddInventoryAvgCost1795001600000 implements MigrationInterface {
  name = 'AddInventoryAvgCost1795001600000';

  private async hasColumn(queryRunner: QueryRunner, table: string, column: string) {
    const rows = await queryRunner.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column],
    );
    return rows.length > 0;
  }

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('sku_inventory'))) return;

    if (!(await this.hasColumn(queryRunner, 'sku_inventory', 'avgCost'))) {
      await queryRunner.query(
        'ALTER TABLE sku_inventory ADD COLUMN avgCost decimal(12,4) NOT NULL DEFAULT 0 AFTER onHand',
      );
    }

    // 回填：现有库存行用 product_skus.costPrice 初始化（若存在该 SKU 且均价仍为 0）。
    // 两张表的 skuCode collation 不同（sku_inventory 是 utf8mb4_0900_ai_ci，
    // product_skus 是 utf8mb4_unicode_ci），直接 JOIN 会报 ER_CANT_AGGREGATE_2COLLATIONS，
    // 所以显式 COLLATE 统一到 unicode_ci（老表用的排序规则）。
    if (await queryRunner.hasTable('product_skus')) {
      await queryRunner.query(`
        UPDATE sku_inventory si
        JOIN product_skus ps
          ON ps.skuCode COLLATE utf8mb4_unicode_ci = si.skuCode COLLATE utf8mb4_unicode_ci
         AND ps.deletedAt IS NULL
        SET si.avgCost = ps.costPrice
        WHERE si.avgCost = 0 AND ps.costPrice > 0
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('sku_inventory'))) return;
    if (await this.hasColumn(queryRunner, 'sku_inventory', 'avgCost')) {
      await queryRunner.query('ALTER TABLE sku_inventory DROP COLUMN avgCost');
    }
  }
}
