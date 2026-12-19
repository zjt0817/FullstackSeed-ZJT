import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 库存盘点（方向二，第 1 项）。
 *
 * 两张表：
 * - inventory_stocktakes：盘点单头（单号唯一，status draft/posted/cancelled）；
 * - inventory_stocktake_items：盘点明细（skuCode、warehouse、
 *   systemQty 建单时快照在库、countedQty 实盘数、diff 差异）。
 *
 * 盘点过账时按差异写 manual_adjust 流水并更新 onHand；
 * 状态 draft → posted（过账后不可改）。差异 = countedQty − systemQty。
 */
export class CreateInventoryStocktakes1795001700000 implements MigrationInterface {
  name = 'CreateInventoryStocktakes1795001700000';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('inventory_stocktakes'))) {
      await queryRunner.query(`
        CREATE TABLE inventory_stocktakes (
          id int NOT NULL AUTO_INCREMENT,
          code varchar(40) NOT NULL,
          warehouse varchar(64) NOT NULL DEFAULT 'default',
          status varchar(20) NOT NULL DEFAULT 'draft',
          remark varchar(255) NOT NULL DEFAULT '',
          createdBy varchar(64) NOT NULL DEFAULT '',
          postedAt timestamp NULL DEFAULT NULL,
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY UQ_inventory_stocktakes_code (code),
          KEY IDX_inventory_stocktakes_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await queryRunner.hasTable('inventory_stocktake_items'))) {
      await queryRunner.query(`
        CREATE TABLE inventory_stocktake_items (
          id int NOT NULL AUTO_INCREMENT,
          stocktakeId int NOT NULL,
          skuCode varchar(100) NOT NULL,
          systemQty int NOT NULL DEFAULT 0,
          countedQty int NULL DEFAULT NULL,
          diff int NOT NULL DEFAULT 0,
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY IDX_inventory_stocktake_items_st (stocktakeId),
          KEY IDX_inventory_stocktake_items_sku (skuCode),
          CONSTRAINT FK_inventory_stocktake_items_st
            FOREIGN KEY (stocktakeId) REFERENCES inventory_stocktakes (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('inventory_stocktake_items')) {
      await queryRunner.query('DROP TABLE inventory_stocktake_items');
    }
    if (await queryRunner.hasTable('inventory_stocktakes')) {
      await queryRunner.query('DROP TABLE inventory_stocktakes');
    }
  }
}
