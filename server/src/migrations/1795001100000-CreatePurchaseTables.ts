import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ERP 阶段四：供应商与采购单。
 *
 * 三张表：
 * - suppliers：供应商主档（1688 卖家信息只是采集字段，这里才建真正的供应商档案）；
 * - purchase_orders：采购单头（poNo 唯一，状态 draft/ordered/received/cancelled）；
 * - purchase_order_items：采购明细，receivedQty 记录已入库数量，支持分批到货。
 *
 * 金额字段 NOT NULL DEFAULT 0，避免 NULL 参与运算变成 NaN。
 */
export class CreatePurchaseTables1795001100000 implements MigrationInterface {
  name = 'CreatePurchaseTables1795001100000';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('suppliers'))) {
      await queryRunner.query(`
        CREATE TABLE suppliers (
          id int NOT NULL AUTO_INCREMENT,
          name varchar(160) NOT NULL,
          alibabaSellerId varchar(80) NULL,
          contact varchar(120) NULL,
          rating varchar(16) NULL,
          paymentTerms varchar(120) NULL,
          remark varchar(255) NULL,
          isActive tinyint NOT NULL DEFAULT 1,
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY IDX_suppliers_name (name),
          KEY IDX_suppliers_seller (alibabaSellerId)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await queryRunner.hasTable('purchase_orders'))) {
      await queryRunner.query(`
        CREATE TABLE purchase_orders (
          id int NOT NULL AUTO_INCREMENT,
          poNo varchar(40) NOT NULL,
          supplierId int NULL,
          status varchar(20) NOT NULL DEFAULT 'draft',
          totalAmount decimal(14,2) NOT NULL DEFAULT 0,
          warehouse varchar(64) NOT NULL DEFAULT 'default',
          remark varchar(255) NOT NULL DEFAULT '',
          createdBy varchar(64) NOT NULL DEFAULT '',
          orderedAt timestamp NULL DEFAULT NULL,
          receivedAt timestamp NULL DEFAULT NULL,
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY UQ_purchase_orders_po_no (poNo),
          KEY IDX_purchase_orders_supplier (supplierId),
          KEY IDX_purchase_orders_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await queryRunner.hasTable('purchase_order_items'))) {
      await queryRunner.query(`
        CREATE TABLE purchase_order_items (
          id int NOT NULL AUTO_INCREMENT,
          poId int NOT NULL,
          skuCode varchar(100) NOT NULL DEFAULT '',
          productName varchar(255) NOT NULL DEFAULT '',
          quantity int NOT NULL DEFAULT 0,
          unitCost decimal(12,2) NOT NULL DEFAULT 0,
          receivedQty int NOT NULL DEFAULT 0,
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY IDX_purchase_order_items_po (poId),
          KEY IDX_purchase_order_items_sku (skuCode),
          CONSTRAINT FK_purchase_order_items_po
            FOREIGN KEY (poId) REFERENCES purchase_orders (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('purchase_order_items')) {
      await queryRunner.query('DROP TABLE purchase_order_items');
    }
    if (await queryRunner.hasTable('purchase_orders')) {
      await queryRunner.query('DROP TABLE purchase_orders');
    }
    if (await queryRunner.hasTable('suppliers')) {
      await queryRunner.query('DROP TABLE suppliers');
    }
  }
}
