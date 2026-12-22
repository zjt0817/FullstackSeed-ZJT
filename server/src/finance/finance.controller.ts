import { Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { FinanceService } from './finance.service';
import { ErpExportService } from './erp-export.service';

@ApiTags('Finance')
@ApiBearerAuth()
@Controller('finance')
export class FinanceController {
  constructor(
    private readonly service: FinanceService,
    private readonly exportService: ErpExportService,
  ) {}

  /** 发送 xlsx 附件。文件名带时间戳，多次导出能区分。 */
  private sendXlsx(response: Response, buffer: Buffer, filename: string) {
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    response.send(buffer);
  }

  @Get('entries')
  @RequirePermissions('Finance.read')
  @ApiOperation({ summary: '财务流水列表（receivable/payable/actual）' })
  listEntries(
    @Query('entryType') entryType?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.service.listEntries({
      entryType,
      page: Number(page) || 1,
      pageSize: Number(pageSize) || 20,
    });
  }

  @Post('entries')
  @RequirePermissions('Finance.update')
  @ApiOperation({ summary: '手工登记实际收款/付款' })
  recordActual(
    @Body()
    body: {
      direction?: 'in' | 'out';
      amount: number;
      occurredAt?: string;
      remark?: string;
    },
  ) {
    return this.service.recordActual({
      direction: body.direction === 'out' ? 'out' : 'in',
      amount: body.amount,
      occurredAt: body.occurredAt,
      remark: body.remark,
    });
  }

  @Get('reports/profit')
  @RequirePermissions('Finance.read')
  @ApiOperation({ summary: '毛利报表：按 SKU 聚合收入/不含税收入/税额/成本/毛利/毛利率' })
  profitReport(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('taxRate') taxRate?: string,
  ) {
    return this.service.profitReport({ from, to, taxRate: Number(taxRate) || undefined });
  }

  @Get('reports/reconciliation')
  @RequirePermissions('Finance.read')
  @ApiOperation({ summary: '对账报表：应收/应付/实收/实付/余额' })
  reconciliationReport() {
    return this.service.reconciliationReport();
  }

  @Get('reports/inventory')
  @RequirePermissions('Finance.read')
  @ApiOperation({ summary: '库存报表：在库/预留/在途/库存价值/周转天数' })
  inventoryReport() {
    return this.service.inventoryReport();
  }

  @Get('reports/turnover')
  @RequirePermissions('Finance.read')
  @ApiOperation({ summary: '库存周转与滞销预警：周转评级、滞销占款、积压 SKU' })
  turnoverReport(
    @Query('thresholdDays') thresholdDays?: string,
    @Query('slowOnly') slowOnly?: string,
  ) {
    return this.service.turnoverReport({
      thresholdDays: Number(thresholdDays) || undefined,
      slowOnly: slowOnly === 'true' || slowOnly === '1',
    });
  }

  @Get('reports/export')
  @RequirePermissions('Finance.read')
  @ApiOperation({ summary: '导出财务报表（毛利 / 对账 / 周转）为 Excel' })
  async exportFinance(
    @Res() response: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('taxRate') taxRate?: string,
  ) {
    const { buffer, rowCount } = await this.exportService.exportFinanceReports({
      from,
      to,
      taxRate: Number(taxRate) || undefined,
    });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    this.sendXlsx(response, buffer, `财务报表-${rowCount}行-${stamp}.xlsx`);
  }

  @Get('reports/inventory/export')
  @RequirePermissions('Finance.read')
  @ApiOperation({ summary: '导出库存周转报表为 Excel' })
  async exportInventory(@Res() response: Response) {
    const { buffer, rowCount } = await this.exportService.exportInventory();
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    this.sendXlsx(response, buffer, `库存周转-${rowCount}行-${stamp}.xlsx`);
  }
}
