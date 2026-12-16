import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 订单与库存联动所需的标记列。
 *
 * 为什么需要标记：同步是幂等的，同一订单会被反复 upsert；
 * 如果每次同步都去扣一次库存，重复同步就会把库存扣穿。
 * 用 `inventoryReserved` / `inventoryShipped` 两个标记记录「这一步已经做过了」，
 * 同一订单的库存动作只会发生一次。
 */
export class AddOrderInventoryFlags1795001000000 implements MigrationInterface {
  name = 'AddOrderInventoryFlags1795001000000';

  private async hasColumn(queryRunner: QueryRunner, table: string, column: string) {
    const rows = await queryRunner.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column],
    );
    return rows.length > 0;
  }

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('sales_orders'))) return;

    if (!(await this.hasColumn(queryRunner, 'sales_orders', 'inventoryReserved'))) {
      await queryRunner.query(
        'ALTER TABLE sales_orders ADD COLUMN inventoryReserved tinyint NOT NULL DEFAULT 0',
      );
    }
    if (!(await this.hasColumn(queryRunner, 'sales_orders', 'inventoryShipped'))) {
      await queryRunner.query(
        'ALTER TABLE sales_orders ADD COLUMN inventoryShipped tinyint NOT NULL DEFAULT 0',
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('sales_orders'))) return;
    for (const column of ['inventoryReserved', 'inventoryShipped']) {
      if (await this.hasColumn(queryRunner, 'sales_orders', column)) {
        await queryRunner.query(`ALTER TABLE sales_orders DROP COLUMN \`${column}\``);
      }
    }
  }
}
