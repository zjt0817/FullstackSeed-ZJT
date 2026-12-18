import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 应收/应付记账失败可见。
 *
 * 此前记账失败只写一行日志、接口仍返回成功 —— 对账时这笔应收会凭空消失，
 * 没人知道少记了哪一单。这里给订单与采购单各加一个 financeError 字段：
 * - 记账成功：清空；
 * - 记账失败：写入失败原因（截断 500 字），列表页能直接看到；
 * - 提供「重试记账」接口，人工可补记。
 */
export class AddFinanceErrorColumns1795001400000 implements MigrationInterface {
  name = 'AddFinanceErrorColumns1795001400000';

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
      if (await this.hasColumn(queryRunner, table, 'financeError')) continue;
      await queryRunner.query(
        `ALTER TABLE \`${table}\` ADD COLUMN financeError varchar(500) NOT NULL DEFAULT ''`,
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['sales_orders', 'purchase_orders']) {
      if (!(await queryRunner.hasTable(table))) continue;
      if (await this.hasColumn(queryRunner, table, 'financeError')) {
        await queryRunner.query(`ALTER TABLE \`${table}\` DROP COLUMN financeError`);
      }
    }
  }
}
