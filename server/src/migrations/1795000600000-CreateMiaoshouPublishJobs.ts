import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 发布任务与逐商品状态。
 *
 * 背景：批量发布原来是一次性提交 detailIds 数组，中途失败就整批重来，
 * 而妙手侧可能已经搬走了一部分——重复发布会产生重复商品，同事也不知道
 * 到底哪些成功了。
 *
 * 这两张表把「一次批量发布」和「其中每个商品的结果」拆开：
 * - publish_jobs：一次批量操作，记录筛选范围与汇总计数；
 * - publish_job_items：每个商品的独立状态（pending/success/failed/unknown），
 *   失败可单独重试，成功的不再重发。
 *
 * 状态用 varchar 而不是 enum：TypeORM 的 enum 在 MySQL 里改值要 ALTER，
 * 而这类状态后续很可能增加（比如 cancelled）。
 */
export class CreateMiaoshouPublishJobs1795000600000
  implements MigrationInterface
{
  name = 'CreateMiaoshouPublishJobs1795000600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('miaoshou_publish_jobs'))) {
      await queryRunner.query(`
        CREATE TABLE miaoshou_publish_jobs (
          id int NOT NULL AUTO_INCREMENT,
          shopIds json NOT NULL,
          totalItems int NOT NULL DEFAULT 0,
          succeededItems int NOT NULL DEFAULT 0,
          failedItems int NOT NULL DEFAULT 0,
          unknownItems int NOT NULL DEFAULT 0,
          status varchar(20) NOT NULL DEFAULT 'running',
          createdBy varchar(64) NOT NULL DEFAULT '',
          requestId varchar(64) NOT NULL DEFAULT '',
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          deletedAt timestamp NULL DEFAULT NULL,
          PRIMARY KEY (id),
          KEY IDX_miaoshou_publish_jobs_status (status),
          KEY IDX_miaoshou_publish_jobs_created (createdAt)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await queryRunner.hasTable('miaoshou_publish_job_items'))) {
      await queryRunner.query(`
        CREATE TABLE miaoshou_publish_job_items (
          id int NOT NULL AUTO_INCREMENT,
          jobId int NOT NULL,
          detailId int NOT NULL,
          title varchar(255) NOT NULL DEFAULT '',
          status varchar(20) NOT NULL DEFAULT 'pending',
          reason text NULL,
          platformItemId varchar(64) NULL,
          itemEditUrl varchar(512) NULL,
          attempts int NOT NULL DEFAULT 0,
          createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          deletedAt timestamp NULL DEFAULT NULL,
          PRIMARY KEY (id),
          UNIQUE KEY UQ_miaoshou_publish_job_items_job_detail (jobId, detailId),
          KEY IDX_miaoshou_publish_job_items_status (status),
          CONSTRAINT FK_miaoshou_publish_job_items_job
            FOREIGN KEY (jobId) REFERENCES miaoshou_publish_jobs (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // 先删子表（外键依赖）
    if (await queryRunner.hasTable('miaoshou_publish_job_items')) {
      await queryRunner.query('DROP TABLE miaoshou_publish_job_items');
    }
    if (await queryRunner.hasTable('miaoshou_publish_jobs')) {
      await queryRunner.query('DROP TABLE miaoshou_publish_jobs');
    }
  }
}
