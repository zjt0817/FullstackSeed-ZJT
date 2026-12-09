import {
  PRODUCT_EXPORT_HEADERS,
  buildExportRows,
  formatSpecifications,
} from './product-export.service';

/**
 * 导出格式是最容易在重构里被悄悄改坏的部分：
 * 列顺序一变，同事的既有模板就对不上，而且不会报错，只会「数据错位」。
 */
describe('buildExportRows', () => {
  it('一个 SKU 一行，产品字段跟着重复', () => {
    const rows = buildExportRows([
      {
        productCode: 'P001',
        name: '商务笔记本',
        category: '办公',
        aliases: ['笔记本', '记事本'],
        description: 'A5 硬面',
        isEnabled: true,
        skus: [
          { skuCode: 'S001', name: '黑色', specifications: { 颜色: '黑' }, isEnabled: true },
          { skuCode: 'S002', name: '蓝色', specifications: { 颜色: '蓝' }, isEnabled: false },
        ],
      },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0].productCode).toBe('P001');
    expect(rows[1].productCode).toBe('P001');
    expect(rows[0].skuCode).toBe('S001');
    expect(rows[1].skuCode).toBe('S002');
    expect(rows[1].skuEnabled).toBe('否');
  });

  it('没有 SKU 的产品也要出现，不能整条消失', () => {
    const rows = buildExportRows([
      {
        productCode: 'P002',
        name: '待补录产品',
        category: '',
        aliases: null,
        description: null,
        isEnabled: false,
        skus: [],
      },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].productName).toBe('待补录产品');
    expect(rows[0].skuCode).toBe('');
    expect(rows[0].isEnabled).toBe('否');
  });

  it('别名数组用顿号连接，空值不产生 undefined 字符串', () => {
    const rows = buildExportRows([
      {
        productCode: 'P003',
        name: 'X',
        category: '',
        aliases: null,
        description: null,
        isEnabled: true,
        skus: [],
      },
    ]);
    expect(rows[0].aliases).toBe('');
    expect(rows[0].description).toBe('');
    expect(JSON.stringify(rows[0])).not.toContain('undefined');
    expect(JSON.stringify(rows[0])).not.toContain('null');
  });

  it('空数组返回空结果，不会造出占位行', () => {
    expect(buildExportRows([])).toEqual([]);
  });
});

describe('formatSpecifications', () => {
  it('键值对用分号连接，方便 Excel 里阅读', () => {
    expect(formatSpecifications({ 颜色: '黑', 容量: '256G' })).toBe(
      '颜色=黑; 容量=256G',
    );
  });

  it('空值 / 空对象返回空串', () => {
    expect(formatSpecifications(null)).toBe('');
    expect(formatSpecifications(undefined)).toBe('');
    expect(formatSpecifications({})).toBe('');
  });

  it('嵌套值与空值不会输出 [object Object] 或 null', () => {
    const text = formatSpecifications({ 尺寸: { w: 10, h: 20 }, 备注: null });
    expect(text).toContain('尺寸={"w":10,"h":20}');
    expect(text).toContain('备注');
    expect(text).not.toContain('[object Object]');
    expect(text).not.toContain('null');
  });
});

describe('PRODUCT_EXPORT_HEADERS', () => {
  it('列顺序固定，改动会破坏同事的既有报表模板', () => {
    expect(PRODUCT_EXPORT_HEADERS.map((item) => item.header)).toEqual([
      '产品编码',
      '产品名称',
      '产品分类',
      '产品别名',
      '产品描述',
      '产品启用',
      'SKU 编码',
      'SKU 名称',
      'SKU 规格',
      'SKU 启用',
    ]);
  });

  it('每列都有正数宽度（0 宽会让列在 Excel 里看不见）', () => {
    for (const item of PRODUCT_EXPORT_HEADERS) {
      expect(item.width).toBeGreaterThan(0);
    }
  });
});
