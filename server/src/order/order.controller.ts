import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrderService } from './order.service';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';

/**
 * 订单接口（ERP 阶段二）。
 *
 * 复用 Sourcing 权限组：订单与选品/采集同属「货源与销售」链路，
 * 不新开权限点（也就不用动角色数据）；超管照常放行。
 */
@ApiTags('Order')
@ApiBearerAuth()
@Controller('orders')
export class OrderController {
  constructor(private readonly orderService: OrderService) {}

  @Post('sync')
  @RequirePermissions('Sourcing.update')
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
  @RequirePermissions('Sourcing.read')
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
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '订单汇总（按状态计数与金额）' })
  summary() {
    return this.orderService.summary();
  }

  @Get(':id')
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '订单详情（含明细与毛利）' })
  getOrder(@Param('id', ParseIntPipe) id: number) {
    return this.orderService.getOrder(id);
  }
}
