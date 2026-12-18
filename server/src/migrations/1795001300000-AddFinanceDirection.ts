import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 财务流水增加独立的方向字段。
 *
 * 原来「实际收款 / 实际付款」靠 remark 里是否含「收款」「付款」来判断：
 *   if (row.remark.includes('收款')) received += amount;
 * 用户填一句「收到客户付款」就会被误判成付款，对账余额跟着错。
 * 这里加 direction 列（in=收款、out=付款，应收应付为空），并回填历史数据。
 */
export class AddFinanceDirection1795001300000 implements MigrationInterface {
  name = 'AddFinanceDirection1795001300000';

  private async hasColumn(queryRunner: QueryRunner, table: string, column: string) {
    const rows = await queryRunner.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column],
    );
    return rows.length > 0;
  }

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('finance_entries'))) return;

    if (!(await this.hasColumn(queryRunner, 'finance_entries', 'direction'))) {
      await queryRunner.query(
        "ALTER TABLE finance_entries ADD COLUMN direction varchar(8) NULL DEFAULT NULL AFTER entryType",
      );
    }

    // 回填历史 actual 流水：按旧规则（remark 前缀）推断方向
    await queryRunner.query(
      `UPDATE finance_entries SET direction = 'in'
       WHERE entryType = 'actual' AND direction IS NULL AND remark LIKE '收款%'`,
    );
    await queryRunner.query(
      `UPDATE finance_entries SET direction = 'out'
       WHERE entryType = 'actual' AND direction IS NULL AND remark LIKE '付款%'`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('finance_entries'))) return;
    if (await this.hasColumn(queryRunner, 'finance_entries', 'direction')) {
      await queryRunner.query('ALTER TABLE finance_entries DROP COLUMN direction');
    }
  }
}
