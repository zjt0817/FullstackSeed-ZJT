import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 权限拆分：ERP 独立权限点 + 角色平移。
 *
 * 背景：订单 / 库存 / 供应商 / 采购 / 财务 接口原来全部复用 Sourcing.*，
 * 运营角色能改财务流水，权限过宽。现在拆成四个独立模块权限：
 *   Order.read/update、Inventory.read/update、Purchase.read/update、Finance.read/update。
 *
 * 两个必须同时做的动作：
 * 1. 菜单 permissionCode 换成新的（否则菜单树与接口权限对不上）；
 * 2. 角色平移：原来拥有 Sourcing.read 的角色，给它补上
 *    Order/Inventory/Purchase/Finance 的 read 与 update —— 不能因为拆分
 *    让现有角色突然失去访问权限（默认保持原能力，要收紧由管理员手动取消）。
 *
 * 只做「补」不做「删」：Sourcing.* 继续保留（1688 选品仍在用）。
 */
export class SplitErpPermissions1795001500000 implements MigrationInterface {
  name = 'SplitErpPermissions1795001500000';

  private readonly menuUpdates: Array<{ path: string; permissionCode: string }> = [
    { path: '/business-data/orders', permissionCode: 'Order.read' },
    { path: '/business-data/inventory', permissionCode: 'Inventory.read' },
    { path: '/business-data/suppliers', permissionCode: 'Purchase.read' },
    { path: '/business-data/purchase-orders', permissionCode: 'Purchase.read' },
    { path: '/business-data/finance', permissionCode: 'Finance.read' },
    { path: '/business-data/reports', permissionCode: 'Finance.read' },
  ];

  async up(queryRunner: QueryRunner): Promise<void> {
    // 1) 菜单权限码切换到独立模块权限（只更新已存在的菜单行）
    if (await queryRunner.hasTable('menus')) {
      for (const menu of this.menuUpdates) {
        await queryRunner.query(
          'UPDATE menus SET permissionCode = ? WHERE path = ?',
          [menu.permissionCode, menu.path],
        );
      }
    }

    // 2) 角色权限平移：原来有 Sourcing.read 的角色补上 4 组 read；
    //    有 Sourcing.update 的补上 4 组 update。
    if (!(await queryRunner.hasTable('roles'))) return;
    const roles = await queryRunner.query(
      'SELECT id, code, permissionCodes FROM roles',
    ) as Array<{ id: number; code: string; permissionCodes: string | null }>;

    const erpModules = ['Order', 'Inventory', 'Purchase', 'Finance'];
    for (const role of roles) {
      // admin 是超管（isAdmin 由角色 code 判定），不需要平移
      if (role.code === 'admin') continue;
      let codes: string[];
      try {
        codes = role.permissionCodes ? JSON.parse(role.permissionCodes) : [];
        if (!Array.isArray(codes)) codes = [];
      } catch {
        codes = [];
      }
      const set = new Set(codes.filter((c) => typeof c === 'string'));
      const hasRead = set.has('Sourcing.read');
      const hasUpdate = set.has('Sourcing.update');
      if (!hasRead && !hasUpdate) continue;

      let changed = false;
      for (const mod of erpModules) {
        if (hasRead && !set.has(`${mod}.read`)) {
          set.add(`${mod}.read`);
          changed = true;
        }
        if (hasUpdate && !set.has(`${mod}.update`)) {
          set.add(`${mod}.update`);
          changed = true;
        }
      }
      if (changed) {
        await queryRunner.query('UPDATE roles SET permissionCodes = ? WHERE id = ?', [
          JSON.stringify([...set]),
          role.id,
        ]);
      }
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // 回滚菜单权限码到 Sourcing.read（角色里的新权限点保留，避免回滚误删）
    if (await queryRunner.hasTable('menus')) {
      for (const menu of this.menuUpdates) {
        await queryRunner.query(
          "UPDATE menus SET permissionCode = 'Sourcing.read' WHERE path = ?",
          [menu.path],
        );
      }
    }
  }
}
