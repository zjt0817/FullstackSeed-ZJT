import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ERP 阶段三：库存管理。
 *
 * 两张表：
 * - sku_inventory：每个 SKU（+ 仓库）一行，onHand/reserved/inTransit/safetyStock；
 * - inventory_movements：所有库存变更的流水（正=入库，负=出库）。
 *
 * 库存数量永远可以由流水重算校验 —— 这是对账的基础，也是「为什么必须有流水」的原因：
 * 只改数字不留痕，出了偏差就再也查不清是哪一步错的。
 */
export class CreateInventoryTables1795000900000 implements MigrationInterface {
  name = 'CreateInventoryTables1795000900000';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('sku_inventory'))) {
      await queryRunner.query(`
        CREATE TABLE sku_inventory (
          id int NOT NULL AUTO_INCREMENT,
          skuCode varchar(100) NOT NULL,
          warehouse varchar(64) NOT NULL DEFAULT 'default',
          onHand int NOT NULL DEFAULT 0,
          reserved int NOT NULL DEFAULT 0,
          inTransit int NOT NULL DEFAULT 0,
          safetyStock int NOT NULL DEFAULT 0,
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY UQ_sku_inventory_sku_wh (skuCode, warehouse),
          KEY IDX_sku_inventory_sku (skuCode)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await queryRunner.hasTable('inventory_movements'))) {
      await queryRunner.query(`
        CREATE TABLE inventory_movements (
          id int NOT NULL AUTO_INCREMENT,
          skuCode varchar(100) NOT NULL,
          warehouse varchar(64) NOT NULL DEFAULT 'default',
          delta int NOT NULL,
          type varchar(24) NOT NULL,
          refId varchar(80) NOT NULL DEFAULT '',
          note varchar(255) NOT NULL DEFAULT '',
          operator varchar(64) NOT NULL DEFAULT '',
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY IDX_inventory_movements_sku (skuCode),
          KEY IDX_inventory_movements_created (createdAt),
          KEY IDX_inventory_movements_type (type)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('inventory_movements')) {
      await queryRunner.query('DROP TABLE inventory_movements');
    }
    if (await queryRunner.hasTable('sku_inventory')) {
      await queryRunner.query('DROP TABLE sku_inventory');
    }
  }
}
