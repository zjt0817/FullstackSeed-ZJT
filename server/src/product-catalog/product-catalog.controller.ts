import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { ProductExcelService } from './product-excel.service';
import { ProductExportService } from './product-export.service';
import { SkuPricingService } from './sku-pricing.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import {
  BatchDeleteProductDto,
  BatchDeleteProductSkuDto,
  CreateProductDto,
  CreateProductSkuDto,
  QueryProductDto,
  QueryProductSkuDto,
  UpdateProductDto,
  UpdateSkuPricingDto,
  SuggestSkuPriceDto,
  UpdateProductSkuDto,
} from './dto/product-catalog.dto';
import { ProductCatalogService } from './product-catalog.service';

@ApiTags('ProductCatalog')
@ApiBearerAuth()
@Controller()
export class ProductCatalogController {
  constructor(
    private readonly productCatalogService: ProductCatalogService,
    private readonly productExcelService: ProductExcelService,
    private readonly productExportService: ProductExportService,
    private readonly skuPricingService: SkuPricingService,
  ) {}

  @Get('products/template')
  @RequirePermissions('Product.read')
  @ApiOperation({ summary: '导出中文产品导入模板' })
  async template(@Res() response: Response) {
    const buffer = await this.productExcelService.createTemplate();
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent('产品导入模板.xlsx')}`);
    response.send(buffer);
  }

  /**
   * 导出产品与 SKU。
   *
   * 过滤条件与列表页一致（关键字 / 启用状态），导出的是「当前筛选结果」。
   * 用 GET + query 而不是 POST：同事可以直接把浏览器地址栏的链接发给别人复用。
   */
  @Get('products/export')
  @RequirePermissions('Product.read')
  @ApiOperation({ summary: '导出产品与 SKU 为 Excel' })
  async exportProducts(
    @Res() response: Response,
    @Query('keyword') keyword?: string,
    @Query('isEnabled') isEnabled?: string,
  ) {
    const parsedEnabled =
      isEnabled === 'true' ? true : isEnabled === 'false' ? false : undefined;
    const { buffer, rowCount } = await this.productExportService.exportProducts({
      keyword,
      isEnabled: parsedEnabled,
    });
    const stamp = new Date()
      .toISOString()
      .slice(0, 19)
      .replace(/[:T]/g, '-');
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    // 文件名带行数与时间，同事拿到多份文件时能区分
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(
        `产品导出-${rowCount}行-${stamp}.xlsx`,
      )}`,
    );
    response.send(buffer);
  }

  @Post('products/import')
  @RequirePermissions('Product.create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  @ApiOperation({ summary: '通过中文模板批量导入产品' })
  importProducts(@UploadedFile() file?: { originalname: string; buffer: Buffer }) {
    return this.productExcelService.importProducts(file);
  }

  @Get('products')
  @RequirePermissions('Product.read')
  @ApiOperation({ summary: '分页查询产品' })
  findProducts(@Query() query: QueryProductDto) {
    return this.productCatalogService.findProducts(query);
  }

  @Get('products/options')
  @RequirePermissions('Product.read')
  @ApiOperation({ summary: '查询可选产品' })
  findProductOptions() {
    return this.productCatalogService.findProductOptions();
  }

  @Get('products/chat-context')
  @RequirePermissions('Product.read')
  @ApiOperation({ summary: '按问题测试产品/SKU 事实查询' })
  findSkuContextForChat(@Query('question') question = '') {
    return this.productCatalogService.findSkuContextForChat(question);
  }

  @Get('products/:id')
  @RequirePermissions('Product.read')
  @ApiOperation({ summary: '查询产品详情' })
  findProduct(@Param('id', ParseIntPipe) id: number) {
    return this.productCatalogService.findProduct(id);
  }

  @Get('products/:id/next-sku-code')
  @RequirePermissions('Product.read')
  @ApiOperation({ summary: '预览产品的下一个 SKU 编码，保存时最终分配' })
  nextSkuCode(@Param('id', ParseIntPipe) id: number) {
    return this.productCatalogService.nextSkuCode(id);
  }

  @Post('products')
  @RequirePermissions('Product.create')
  @ApiOperation({ summary: '创建产品' })
  createProduct(@Body() dto: CreateProductDto) {
    return this.productCatalogService.createProduct(dto);
  }

  @Patch('products/:id')
  @RequirePermissions('Product.update')
  @ApiOperation({ summary: '更新产品' })
  updateProduct(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateProductDto) {
    return this.productCatalogService.updateProduct(id, dto);
  }

  @Delete('products/:id')
  @RequirePermissions('Product.delete')
  @ApiOperation({ summary: '删除产品及其 SKU' })
  removeProduct(@Param('id', ParseIntPipe) id: number) {
    return this.productCatalogService.removeProduct(id);
  }

  @Post('products/batch-delete')
  @RequirePermissions('Product.batchDelete')
  @ApiOperation({ summary: '批量删除产品及其 SKU' })
  batchRemoveProducts(@Body() dto: BatchDeleteProductDto) {
    return this.productCatalogService.batchRemoveProducts(dto.ids);
  }

  @Get('product-skus')
  @RequirePermissions('ProductSku.read')
  @ApiOperation({ summary: '分页查询 SKU' })
  findSkus(@Query() query: QueryProductSkuDto) {
    return this.productCatalogService.findSkus(query);
  }

  @Get('product-skus/:id')
  @RequirePermissions('ProductSku.read')
  @ApiOperation({ summary: '查询 SKU 详情' })
  findSku(@Param('id', ParseIntPipe) id: number) {
    return this.productCatalogService.findSku(id);
  }

  /** SKU 价格与毛利（采购价/头程/平台费/售价都落库后，毛利可直接算）。 */
  @Get('product-skus/:id/pricing')
  @RequirePermissions('ProductSku.read')
  @ApiOperation({ summary: '查询 SKU 价格与毛利' })
  getPricing(@Param('id', ParseIntPipe) id: number) {
    return this.skuPricingService.getPricing(id);
  }

  /** 修改 SKU 价格；只有值真的变了才写快照，避免重复保存刷出行。 */
  @Put('product-skus/:id/pricing')
  @RequirePermissions('ProductSku.update')
  @ApiOperation({ summary: '修改 SKU 价格并写价格快照' })
  updatePricing(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSkuPricingDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.skuPricingService.updatePricing(id, dto, user?.username ?? '');
  }

  /** SKU 价格历史（倒序，最新在前）。 */
  @Get('product-skus/:id/pricing-history')
  @RequirePermissions('ProductSku.read')
  @ApiOperation({ summary: 'SKU 价格历史' })
  getPricingHistory(
    @Param('id', ParseIntPipe) id: number,
    @Query('limit') limit?: string,
  ) {
    return this.skuPricingService.getHistory(id, Number(limit) || 50);
  }

  /** 按目标毛利率反推建议售价：售价 = 成本 ÷ (1 − 目标毛利率)。 */
  @Post('product-skus/:id/pricing/suggest')
  @RequirePermissions('ProductSku.read')
  @ApiOperation({ summary: '按目标毛利率反推建议售价' })
  suggestSalePrice(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SuggestSkuPriceDto,
  ) {
    return this.skuPricingService.suggestSalePrice(id, dto?.targetMarginRate ?? 0.3);
  }

  @Post('product-skus')
  @RequirePermissions('ProductSku.create')
  @ApiOperation({ summary: '创建 SKU' })
  createSku(@Body() dto: CreateProductSkuDto) {
    return this.productCatalogService.createSku(dto);
  }

  @Patch('product-skus/:id')
  @RequirePermissions('ProductSku.update')
  @ApiOperation({ summary: '更新 SKU' })
  updateSku(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateProductSkuDto) {
    return this.productCatalogService.updateSku(id, dto);
  }

  @Delete('product-skus/:id')
  @RequirePermissions('ProductSku.delete')
  @ApiOperation({ summary: '删除 SKU' })
  removeSku(@Param('id', ParseIntPipe) id: number) {
    return this.productCatalogService.removeSku(id);
  }

  @Post('product-skus/batch-delete')
  @RequirePermissions('ProductSku.batchDelete')
  @ApiOperation({ summary: '批量删除 SKU' })
  batchRemoveSkus(@Body() dto: BatchDeleteProductSkuDto) {
    return this.productCatalogService.batchRemoveSkus(dto.ids);
  }
}
