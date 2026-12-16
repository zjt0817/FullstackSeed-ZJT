import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ERP 阶段二：订单接入。
 *
 * Temu 订单接口（bg.order.list.v2.get / bg.order.detail.v2.get）此前只在
 * temu-endpoints.ts 里定义了常量、从未被调用。这里落库两张表：
 * - sales_orders：一单一行，以 (platform, platformOrderId) 唯一约束做幂等；
 * - sales_order_items：SKU 明细，下单时冻结 costPriceSnapshot，
 *   后续改采购价不会污染历史毛利。
 *
 * 金额字段全部 NOT NULL DEFAULT 0，避免 NULL 参与运算变成 NaN。
 */
export class CreateSalesOrders1795000800000 implements MigrationInterface {
  name = 'CreateSalesOrders1795000800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('sales_orders'))) {
      await queryRunner.query(`
        CREATE TABLE sales_orders (
          id int NOT NULL AUTO_INCREMENT,
          platform varchar(24) NOT NULL DEFAULT 'temu',
          shopId int NOT NULL,
          platformOrderId varchar(80) NOT NULL,
          status varchar(24) NOT NULL DEFAULT 'pending',
          buyerName varchar(160) NULL,
          totalAmount decimal(14,2) NOT NULL DEFAULT 0,
          currency varchar(8) NOT NULL DEFAULT 'CNY',
          orderedAt timestamp NULL DEFAULT NULL,
          paidAt timestamp NULL DEFAULT NULL,
          shippedAt timestamp NULL DEFAULT NULL,
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY UQ_sales_orders_platform_order (platform, platformOrderId),
          KEY IDX_sales_orders_shop (shopId),
          KEY IDX_sales_orders_status (status),
          KEY IDX_sales_orders_ordered (orderedAt)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await queryRunner.hasTable('sales_order_items'))) {
      await queryRunner.query(`
        CREATE TABLE sales_order_items (
          id int NOT NULL AUTO_INCREMENT,
          orderId int NOT NULL,
          skuCode varchar(100) NOT NULL DEFAULT '',
          productName varchar(255) NOT NULL DEFAULT '',
          quantity int NOT NULL DEFAULT 1,
          unitPrice decimal(12,2) NOT NULL DEFAULT 0,
          costPriceSnapshot decimal(12,2) NOT NULL DEFAULT 0,
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY IDX_sales_order_items_order (orderId),
          KEY IDX_sales_order_items_sku (skuCode),
          CONSTRAINT FK_sales_order_items_order
            FOREIGN KEY (orderId) REFERENCES sales_orders (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('sales_order_items')) {
      await queryRunner.query('DROP TABLE sales_order_items');
    }
    if (await queryRunner.hasTable('sales_orders')) {
      await queryRunner.query('DROP TABLE sales_orders');
    }
  }
}
