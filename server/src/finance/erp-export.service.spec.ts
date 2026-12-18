import { Workbook } from 'exceljs';
import { renderSheets, type SheetSpec } from './erp-export.service';

/**
 * 导出渲染的契约：
 * - 表头在第一行，冻结首行；
 * - 行数 / 列数与 spec 一致；
 * - 空 rows 也能渲染（只有表头不报错）。
 */
describe('renderSheets', () => {
  const spec: SheetSpec = {
    name: '测试表',
    columns: [
      { header: 'SKU 编码', key: 'skuCode', width: 20 },
      { header: '数量', key: 'qty', width: 10 },
    ],
    rows: [
      { skuCode: 'A-001', qty: 3 },
      { skuCode: 'B-002', qty: 5 },
    ],
  };

  it('能渲染出合法的 xlsx（表头 + 数据行）', async () => {
    const buffer = await renderSheets([spec]);
    expect(buffer.length).toBeGreaterThan(0);
    const workbook = new Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.getWorksheet('测试表');
    expect(sheet).toBeDefined();
    expect(sheet!.getRow(1).getCell(1).value).toBe('SKU 编码');
    expect(sheet!.getRow(2).getCell(1).value).toBe('A-001');
    expect(sheet!.getRow(3).getCell(2).value).toBe(5);
    expect(sheet!.rowCount).toBe(3);
  });

  it('多 sheet 各归各的表', async () => {
    const buffer = await renderSheets([
      spec,
      { name: '第二张', columns: [{ header: '项目', key: 'item', width: 10 }], rows: [{ item: '合计' }] },
    ]);
    const workbook = new Workbook();
    await workbook.xlsx.load(buffer);
    expect(workbook.worksheets.map((s) => s.name)).toEqual(['测试表', '第二张']);
  });

  it('空 rows 只有表头也不报错', async () => {
    const buffer = await renderSheets([{ ...spec, rows: [] }]);
    const workbook = new Workbook();
    await workbook.xlsx.load(buffer);
    expect(workbook.getWorksheet('测试表')!.rowCount).toBe(1);
  });
});
