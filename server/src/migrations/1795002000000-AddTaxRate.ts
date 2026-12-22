import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 税率字段（方向二第 4 项：财税轻量）。
 *
 * 订单 / 采购单各加 taxRate（百分比，例如 13 表示 13%），默认 0。
 * 价税拆分在报表与导出时按「含税金额 ÷ (1 + 税率%)」实时计算，不存冗余字段，
 * 避免改了税率后历史冗余金额不同步。
 */
export class AddTaxRate1795002000000 implements MigrationInterface {
  name = 'AddTaxRate1795002000000';

  private async hasColumn(queryRunner: QueryRunner, table: string, column: string) {
    const rows = await queryRunner.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column],
    );
    return rows.length > 0;
  }

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['sales_orders', 'purchase_orders']) {
      if (!(await queryRunner.hasTable(table))) continue;
      if (!(await this.hasColumn(queryRunner, table, 'taxRate'))) {
        await queryRunner.query(
          `ALTER TABLE ${table} ADD COLUMN taxRate decimal(5,2) NOT NULL DEFAULT 0`,
        );
      }
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['sales_orders', 'purchase_orders']) {
      if (!(await queryRunner.hasTable(table))) continue;
      if (await this.hasColumn(queryRunner, table, 'taxRate')) {
        await queryRunner.query(`ALTER TABLE ${table} DROP COLUMN taxRate`);
      }
    }
  }
}
