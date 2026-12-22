import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 销售退货（方向二，第 3 项）。
 *
 * - sales_order_items 增加 returnedQty（累计已退数量，可退 = quantity − returnedQty）；
 * - 新建 sales_returns（退货单头：code 唯一、orderId、platformOrderId、warehouse、
 *   totalQty、totalAmount、totalCost、remark、createdBy）；
 * - 新建 sales_return_items（returnId、orderItemId、skuCode、quantity、unitPrice、
 *   costPriceSnapshot、amount）。
 *
 * 退货入库回补成本按原订单明细的 costPriceSnapshot；应收冲减由服务层写负数 receivable 流水。
 */
export class CreateSalesReturns1795001900000 implements MigrationInterface {
  name = 'CreateSalesReturns1795001900000';

  private async hasColumn(queryRunner: QueryRunner, table: string, column: string) {
    const rows = await queryRunner.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column],
    );
    return rows.length > 0;
  }

  async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('sales_order_items')) {
      if (!(await this.hasColumn(queryRunner, 'sales_order_items', 'returnedQty'))) {
        await queryRunner.query(
          'ALTER TABLE sales_order_items ADD COLUMN returnedQty int NOT NULL DEFAULT 0',
        );
      }
    }

    if (!(await queryRunner.hasTable('sales_returns'))) {
      await queryRunner.query(`
        CREATE TABLE sales_returns (
          id int NOT NULL AUTO_INCREMENT,
          code varchar(40) NOT NULL,
          orderId int NOT NULL,
          platformOrderId varchar(80) NOT NULL,
          warehouse varchar(64) NOT NULL DEFAULT 'default',
          totalQty int NOT NULL DEFAULT 0,
          totalAmount decimal(14,2) NOT NULL DEFAULT 0,
          totalCost decimal(14,2) NOT NULL DEFAULT 0,
          remark varchar(255) NOT NULL DEFAULT '',
          createdBy varchar(64) NOT NULL DEFAULT '',
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY UQ_sales_returns_code (code),
          KEY IDX_sales_returns_order (orderId),
          KEY IDX_sales_returns_platform_order (platformOrderId)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await queryRunner.hasTable('sales_return_items'))) {
      await queryRunner.query(`
        CREATE TABLE sales_return_items (
          id int NOT NULL AUTO_INCREMENT,
          returnId int NOT NULL,
          orderItemId int NOT NULL,
          skuCode varchar(100) NOT NULL,
          quantity int NOT NULL DEFAULT 0,
          unitPrice decimal(12,2) NOT NULL DEFAULT 0,
          costPriceSnapshot decimal(12,2) NOT NULL DEFAULT 0,
          amount decimal(14,2) NOT NULL DEFAULT 0,
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY IDX_sales_return_items_return (returnId),
          KEY IDX_sales_return_items_sku (skuCode),
          CONSTRAINT FK_sales_return_items_return
            FOREIGN KEY (returnId) REFERENCES sales_returns (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('sales_return_items')) {
      await queryRunner.query('DROP TABLE sales_return_items');
    }
    if (await queryRunner.hasTable('sales_returns')) {
      await queryRunner.query('DROP TABLE sales_returns');
    }
    if (
      (await queryRunner.hasTable('sales_order_items')) &&
      (await this.hasColumn(queryRunner, 'sales_order_items', 'returnedQty'))
    ) {
      await queryRunner.query('ALTER TABLE sales_order_items DROP COLUMN returnedQty');
    }
  }
}
