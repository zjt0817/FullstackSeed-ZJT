import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ERP 阶段五：财务流水（应收应付）。
 *
 * finance_entries 只追加、不修改：
 * - entryType：receivable（应收）/ payable（应付）/ actual（实际收付）；
 * - refType / refId：关联订单号或采购单号，用于对账；
 * - 唯一键 (entryType, refType, refId) 保证「同一订单的应收只记一次」——
 *   同步接口可以反复调用，不会把金额翻倍。
 *
 * 手工录入的流水 refId 由服务端生成唯一值，不会与自动流水冲突。
 */
export class CreateFinanceEntries1795001200000 implements MigrationInterface {
  name = 'CreateFinanceEntries1795001200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('finance_entries'))) {
      await queryRunner.query(`
        CREATE TABLE finance_entries (
          id int NOT NULL AUTO_INCREMENT,
          entryType varchar(20) NOT NULL,
          refType varchar(20) NOT NULL,
          refId varchar(80) NOT NULL DEFAULT '',
          amount decimal(14,2) NOT NULL DEFAULT 0,
          currency varchar(8) NOT NULL DEFAULT 'CNY',
          occurredAt timestamp NULL DEFAULT NULL,
          remark varchar(255) NOT NULL DEFAULT '',
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY UQ_finance_entries_ref (entryType, refType, refId),
          KEY IDX_finance_entries_type (entryType),
          KEY IDX_finance_entries_occurred (occurredAt)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('finance_entries')) {
      await queryRunner.query('DROP TABLE finance_entries');
    }
  }
}
