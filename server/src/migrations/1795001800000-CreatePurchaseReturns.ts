import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 采购退货（方向二，第 2 项）。
 *
 * 三处改动：
 * - purchase_order_items 增加 returnedQty：累计已退数量，不能超过 receivedQty；
 * - 新建 purchase_returns / purchase_return_items：每次退货一张退货单；
 * - 财务用负数 payable 流水冲减应付（由服务层写入 finance_entries）。
 */
export class CreatePurchaseReturns1795001800000 implements MigrationInterface {
  name = 'CreatePurchaseReturns1795001800000';

  private async hasColumn(queryRunner: QueryRunner, table: string, column: string) {
    const rows = await queryRunner.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column],
    );
    return rows.length > 0;
  }

  async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('purchase_order_items')) {
      if (!(await this.hasColumn(queryRunner, 'purchase_order_items', 'returnedQty'))) {
        await queryRunner.query(
          'ALTER TABLE purchase_order_items ADD COLUMN returnedQty int NOT NULL DEFAULT 0',
        );
      }
    }

    if (!(await queryRunner.hasTable('purchase_returns'))) {
      await queryRunner.query(`
        CREATE TABLE purchase_returns (
          id int NOT NULL AUTO_INCREMENT,
          code varchar(40) NOT NULL,
          poId int NOT NULL,
          poNo varchar(40) NOT NULL,
          warehouse varchar(64) NOT NULL DEFAULT 'default',
          totalQty int NOT NULL DEFAULT 0,
          totalAmount decimal(14,2) NOT NULL DEFAULT 0,
          remark varchar(255) NOT NULL DEFAULT '',
          createdBy varchar(64) NOT NULL DEFAULT '',
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY UQ_purchase_returns_code (code),
          KEY IDX_purchase_returns_po (poId)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await queryRunner.hasTable('purchase_return_items'))) {
      await queryRunner.query(`
        CREATE TABLE purchase_return_items (
          id int NOT NULL AUTO_INCREMENT,
          returnId int NOT NULL,
          poItemId int NOT NULL,
          skuCode varchar(100) NOT NULL,
          quantity int NOT NULL DEFAULT 0,
          unitCost decimal(12,2) NOT NULL DEFAULT 0,
          amount decimal(14,2) NOT NULL DEFAULT 0,
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY IDX_purchase_return_items_return (returnId),
          KEY IDX_purchase_return_items_sku (skuCode),
          CONSTRAINT FK_purchase_return_items_return
            FOREIGN KEY (returnId) REFERENCES purchase_returns (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('purchase_return_items')) {
      await queryRunner.query('DROP TABLE purchase_return_items');
    }
    if (await queryRunner.hasTable('purchase_returns')) {
      await queryRunner.query('DROP TABLE purchase_returns');
    }
    if (
      (await queryRunner.hasTable('purchase_order_items')) &&
      (await this.hasColumn(queryRunner, 'purchase_order_items', 'returnedQty'))
    ) {
      await queryRunner.query('ALTER TABLE purchase_order_items DROP COLUMN returnedQty');
    }
  }
}
