import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrderService } from './order.service';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import { ErpExportService } from '../finance/erp-export.service';

/**
 * 订单接口（ERP 阶段二）。
 *
 * 权限：已从 Sourcing.* 拆分为 Order.read / Order.update，
 * 与其他 ERP 模块（库存/财务）各自独立授权。
 */
@ApiTags('Order')
@ApiBearerAuth()
@Controller('orders')
export class OrderController {
  constructor(
    private readonly orderService: OrderService,
    private readonly exportService: ErpExportService,
  ) {}

  @Post('sync')
  @RequirePermissions('Order.update')
  @ApiOperation({ summary: '从 Temu 拉取订单并落库（幂等，可重复调用）' })
  syncOrders(
    @Body() body: { shopId?: number; maxPages?: number; pageSize?: number } = {},
  ) {
    return this.orderService.syncOrders({
      shopId: body?.shopId,
      maxPages: body?.maxPages,
      pageSize: body?.pageSize,
    });
  }

  @Get()
  @RequirePermissions('Order.read')
  @ApiOperation({ summary: '订单列表' })
  listOrders(
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('status') status?: string,
    @Query('keyword') keyword?: string,
  ) {
    return this.orderService.listOrders({
      page: Number(page) || 1,
      pageSize: Number(pageSize) || 10,
      status,
      keyword,
    });
  }

  @Get('summary')
  @RequirePermissions('Order.read')
  @ApiOperation({ summary: '订单汇总（按状态计数与金额）' })
  summary() {
    return this.orderService.summary();
  }

  // 固定路径必须放在 :id 之前，否则 'export' 会被当成 id 解析。
  @Get('export')
  @RequirePermissions('Order.read')
  @ApiOperation({ summary: '导出订单明细为 Excel' })
  async exportOrders(
    @Res() response: Response,
    @Query('status') status?: string,
    @Query('keyword') keyword?: string,
    @Query('taxRate') taxRate?: string,
  ) {
    const { buffer, rowCount } = await this.exportService.exportOrders({
      status,
      keyword,
      taxRate: Number(taxRate) || undefined,
    });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`订单明细-${rowCount}行-${stamp}.xlsx`)}`,
    );
    response.send(buffer);
  }

  @Get(':id')
  @RequirePermissions('Order.read')
  @ApiOperation({ summary: '订单详情（含明细与毛利）' })
  getOrder(@Param('id', ParseIntPipe) id: number) {
    return this.orderService.getOrder(id);
  }

  @Post(':id/retry-finance')
  @RequirePermissions('Order.update')
  @ApiOperation({ summary: '重试该订单的应收记账（此前记账失败的补记）' })
  retryFinance(@Param('id', ParseIntPipe) id: number) {
    return this.orderService.retryFinance(id);
  }

  @Post(':id/return')
  @RequirePermissions('Order.update')
  @ApiOperation({ summary: '销售退货：按明细行退（回补库存、写 order_return 流水、冲减应收）' })
  returnItems(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { items?: Array<{ itemId: number; quantity: number }>; remark?: string },
    @CurrentUser() user: AuthUser,
  ) {
    return this.orderService.returnItems(
      id,
      { items: body?.items, remark: body?.remark },
      user?.username ?? '',
    );
  }

  @Patch(':id/tax-rate')
  @RequirePermissions('Order.update')
  @ApiOperation({ summary: '设置订单税率（百分比，报表/导出按此拆分价税）' })
  setTaxRate(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { taxRate: number },
  ) {
    return this.orderService.setTaxRate(id, body?.taxRate);
  }
}
