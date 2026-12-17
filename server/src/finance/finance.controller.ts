import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { FinanceService } from './finance.service';

@ApiTags('Finance')
@ApiBearerAuth()
@Controller('finance')
export class FinanceController {
  constructor(private readonly service: FinanceService) {}

  @Get('entries')
  @RequirePermissions('Sourcing.read')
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
  @RequirePermissions('Sourcing.update')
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
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '毛利报表：按 SKU 聚合收入/成本/毛利/毛利率' })
  profitReport(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.profitReport({ from, to });
  }

  @Get('reports/reconciliation')
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '对账报表：应收/应付/实收/实付/余额' })
  reconciliationReport() {
    return this.service.reconciliationReport();
  }

  @Get('reports/inventory')
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '库存报表：在库/预留/在途/库存价值/周转天数' })
  inventoryReport() {
    return this.service.inventoryReport();
  }

  @Get('reports/turnover')
  @RequirePermissions('Sourcing.read')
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
}
