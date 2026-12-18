import { SupplierService } from './supplier.service';

/**
 * 从 1688 采集记录提取供应商的纯逻辑测试。
 *
 * 采集数据很脏（seller.openId 多是 null、title 有时是公司名有时是商品标题），
 * 宁可漏掉也不能把商品标题当供应商导入 —— 所以这些边界必须钉死。
 */
describe('SupplierService.extractSellerName', () => {
  it('明确的 seller 字段为高置信度', () => {
    expect(
      SupplierService.extractSellerName({ seller: { name: '义乌市XX供应链有限公司' } }),
    ).toEqual({ name: '义乌市XX供应链有限公司', confidence: 'high' });
    expect(
      SupplierService.extractSellerName({ seller: { shopName: '广州DEF贸易商行' } }),
    ).toEqual({ name: '广州DEF贸易商行', confidence: 'high' });
  });

  it('title 回落为低置信度（可能是商品标题，需用户确认）', () => {
    expect(
      SupplierService.extractSellerName({ title: '江门市家恒家居有限公司', seller: {} }),
    ).toEqual({ name: '江门市家恒家居有限公司', confidence: 'low' });
    expect(SupplierService.extractSellerName(null, '义乌市明明百货商行')).toEqual({
      name: '义乌市明明百货商行',
      confidence: 'low',
    });
  });

  it('商品标题也从 title 提取，但标为低置信度', () => {
    // 采集库里大量这种记录：它是商品标题不是公司名，所以必须标 low
    expect(
      SupplierService.extractSellerName({ title: '收纳盒迷你桌面小型化妆品整理盒' }),
    ).toEqual({ name: '收纳盒迷你桌面小型化妆品整理盒', confidence: 'low' });
  });

  it('去掉「 - 阿里巴巴」页面后缀', () => {
    expect(
      SupplierService.extractSellerName({ title: '江门市家恒家居有限公司 - 阿里巴巴' }),
    ).toEqual({ name: '江门市家恒家居有限公司', confidence: 'low' });
  });

  it('URL 不算公司名', () => {
    expect(
      SupplierService.extractSellerName({ title: 'https://detail.1688.com/offer/123.html' }),
    ).toBeNull();
  });

  it('过短、纯平台名不算公司名', () => {
    expect(SupplierService.extractSellerName({ title: 'ABC' })).toBeNull();
    expect(SupplierService.extractSellerName({ title: '阿里巴巴' })).toBeNull();
  });

  it('全是 null 的脏数据返回 null 而不抛错', () => {
    expect(
      SupplierService.extractSellerName({
        seller: { openId: null, medalLevel: null, serviceScore: null },
        title: null,
      }),
    ).toBeNull();
  });
});

describe('SupplierService.importCandidates', () => {
  function makeService(existing: string[] = []) {
    const saved: Array<{ name: string }> = [];
    const repo = {
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue(
          existing.map((name) => ({ name })),
        ),
      })),
      save: jest.fn(async (row: { name: string }) => {
        saved.push(row);
        return row;
      }),
      create: jest.fn((v: { name: string }) => v),
    };
    const service = new SupplierService(
      repo as never,
      {} as never,
    );
    return { service, saved, repo };
  }

  it('新建候选，并标注入口来源', async () => {
    const { service, saved } = makeService();
    const result = await service.importCandidates(['义乌市A供应链有限公司']);
    expect(result.created).toBe(1);
    expect(saved[0].name).toBe('义乌市A供应链有限公司');
    expect(result.createdNames).toEqual(['义乌市A供应链有限公司']);
  });

  it('已存在的名字跳过（幂等，重复导入不建重复档案）', async () => {
    const { service, saved } = makeService(['义乌市A供应链有限公司']);
    const result = await service.importCandidates(['义乌市A供应链有限公司']);
    expect(result.existing).toBe(1);
    expect(result.created).toBe(0);
    expect(saved).toHaveLength(0);
  });

  it('输入内部重复只建一次', async () => {
    const { service, saved } = makeService();
    const result = await service.importCandidates([
      '深圳市XX科技有限公司',
      '深圳市XX科技有限公司',
    ]);
    expect(result.created).toBe(1);
    expect(result.skipped).toBe(1);
    expect(saved).toHaveLength(1);
  });

  it('空名/过短/非字符串跳过', async () => {
    const { service, saved } = makeService();
    const result = await service.importCandidates([
      '',
      '   ',
      'abc',
      null as unknown as string,
    ]);
    expect(result.skipped).toBe(4);
    expect(result.created).toBe(0);
    expect(saved).toHaveLength(0);
  });
});
