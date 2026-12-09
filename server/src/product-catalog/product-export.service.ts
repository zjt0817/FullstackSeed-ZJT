import { Injectable } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Product } from './entities/product.entity';
import { ProductSku } from './entities/product-sku.entity';

/**
 * 产品目录导出。
 *
 * 此前只有导入（`products/template` + `products/import`），同事要把数据做成报表
 * 只能手动截图或复制，这是运营侧反馈最集中的缺口。
 *
 * 设计取舍：
 * - 一次最多导 20000 行，超出直接报错而不是悄悄截断（截断会让报表看起来「少了数据」，更难排查）；
 * - 关键字 / 启用状态过滤与列表页一致，导出的是「你正在看的那批」，不是全库；
 * - SKU 展开成多行（一个 SKU 一行），产品的重复字段跟着重复，方便 Excel 直接透视。
 */
export const PRODUCT_EXPORT_MAX_ROWS = 20000;

export interface ProductExportRow {
  productCode: string;
  productName: string;
  category: string;
  aliases: string;
  description: string;
  isEnabled: string;
  skuCode: string;
  skuName: string;
  skuSpecifications: string;
  skuEnabled: string;
}

export const PRODUCT_EXPORT_HEADERS: Array<{
  header: string;
  width: number;
  key: keyof ProductExportRow;
}> = [
  { header: '产品编码', width: 24, key: 'productCode' },
  { header: '产品名称', width: 30, key: 'productName' },
  { header: '产品分类', width: 20, key: 'category' },
  { header: '产品别名', width: 30, key: 'aliases' },
  { header: '产品描述', width: 45, key: 'description' },
  { header: '产品启用', width: 12, key: 'isEnabled' },
  { header: 'SKU 编码', width: 24, key: 'skuCode' },
  { header: 'SKU 名称', width: 24, key: 'skuName' },
  { header: 'SKU 规格', width: 40, key: 'skuSpecifications' },
  { header: 'SKU 启用', width: 12, key: 'skuEnabled' },
];

/** 规格对象拍平成 `键=值; 键=值`，避免把 JSON 直接塞进单元格（Excel 里不可读） */
export function formatSpecifications(
  value: Record<string, unknown> | null | undefined,
): string {
  if (!value || typeof value !== 'object') return '';
  const entries = Object.entries(value);
  if (!entries.length) return '';
  return entries
    .map(([key, raw]) => {
      const text =
        raw === null || raw === undefined
          ? ''
          : typeof raw === 'object'
            ? JSON.stringify(raw)
            : String(raw);
      return text ? `${key}=${text}` : key;
    })
    .join('; ');
}

const yesNo = (value: boolean | null | undefined) =>
  value ? '是' : '否';

/**
 * 产品 + SKU 展开成导出行。
 *
 * 抽成纯函数：导出格式是最容易在重构中被悄悄改坏的东西，
 * 用固定输入断言输出，比对着真实 Excel 肉眼核对可靠。
 */
export function buildExportRows(
  products: Array<
    Pick<Product, 'productCode' | 'name' | 'category' | 'aliases' | 'description' | 'isEnabled'> & {
      skus?: Array<Pick<ProductSku, 'skuCode' | 'name' | 'specifications' | 'isEnabled'>>;
    }
  >,
): ProductExportRow[] {
  const rows: ProductExportRow[] = [];
  for (const product of products) {
    const base = {
      productCode: product.productCode ?? '',
      productName: product.name ?? '',
      category: product.category ?? '',
      aliases: Array.isArray(product.aliases) ? product.aliases.join('、') : '',
      description: product.description ?? '',
      isEnabled: yesNo(product.isEnabled),
    };
    const skus = product.skus ?? [];
    if (!skus.length) {
      // 没有 SKU 的产品也要出现在导出里，否则「库里明明有却导不出来」
      rows.push({
        ...base,
        skuCode: '',
        skuName: '',
        skuSpecifications: '',
        skuEnabled: '',
      });
      continue;
    }
    for (const sku of skus) {
      rows.push({
        ...base,
        skuCode: sku.skuCode ?? '',
        skuName: sku.name ?? '',
        skuSpecifications: formatSpecifications(sku.specifications),
        skuEnabled: yesNo(sku.isEnabled),
      });
    }
  }
  return rows;
}

@Injectable()
export class ProductExportService {
  constructor(
    @InjectRepository(Product)
    private readonly products: Repository<Product>,
    @InjectRepository(ProductSku)
    private readonly skus: Repository<ProductSku>,
  ) {}

  async exportProducts(options: {
    keyword?: string;
    isEnabled?: boolean;
  }): Promise<{ buffer: Buffer; rowCount: number }> {
    const query = this.products.createQueryBuilder('product');
    const keyword = options.keyword?.trim();
    if (keyword) {
      query.andWhere(
        '(product.name LIKE :kw OR product.productCode LIKE :kw OR product.category LIKE :kw)',
        { kw: `%${keyword}%` },
      );
    }
    if (options.isEnabled !== undefined) {
      query.andWhere('product.isEnabled = :enabled', {
        enabled: options.isEnabled,
      });
    }
    const products = await query
      .orderBy('product.id', 'ASC')
      .take(PRODUCT_EXPORT_MAX_ROWS + 1)
      .getMany();

    if (products.length > PRODUCT_EXPORT_MAX_ROWS) {
      throw new Error(
        `导出条数超过上限 ${PRODUCT_EXPORT_MAX_ROWS}，请先按关键字或启用状态缩小范围`,
      );
    }

    // 一次批量取 SKU，避免 N+1（产品多的时候逐个查会明显变慢）
    const skus = products.length
      ? await this.skus.find({
          where: products.map((item) => ({ productId: item.id })),
          order: { id: 'ASC' },
        })
      : [];
    const skusByProduct = new Map<number, ProductSku[]>();
    for (const sku of skus) {
      const list = skusByProduct.get(sku.productId) ?? [];
      list.push(sku);
      skusByProduct.set(sku.productId, list);
    }

    const rows = buildExportRows(
      products.map((product) => ({
        ...product,
        skus: skusByProduct.get(product.id) ?? [],
      })),
    );

    return { buffer: await this.renderWorkbook(rows), rowCount: rows.length };
  }

  async renderWorkbook(rows: ProductExportRow[]): Promise<Buffer> {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('产品与SKU');
    sheet.columns = PRODUCT_EXPORT_HEADERS.map((item) => ({
      header: item.header,
      key: item.key,
      width: item.width,
    }));
    sheet.addRows(rows);

    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF304156' },
    };
    header.height = 26;
    header.alignment = { vertical: 'middle' };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    // 文本列强制按文本存：SKU 编码里的长数字被 Excel 转成科学计数法就不可用了
    sheet.eachRow((row, index) => {
      if (index === 1) return;
      row.alignment = { vertical: 'top', wrapText: true };
      for (const column of [1, 7]) row.getCell(column).numFmt = '@';
    });
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: PRODUCT_EXPORT_HEADERS.length },
    };

    return Buffer.from(await workbook.xlsx.writeBuffer());
  }
}
