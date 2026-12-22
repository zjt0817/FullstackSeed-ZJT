import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import { SupplierService } from './supplier.service';
import { PurchaseOrderService } from './purchase-order.service';
import {
  CreatePurchaseOrderDto,
  CreateSupplierDto,
  QueryPurchaseOrderDto,
  QuerySupplierDto,
  ReceivePurchaseOrderDto,
  ReturnPurchaseOrderDto,
  UpdatePurchaseOrderStatusDto,
  UpdateSupplierDto,
} from './dto/purchase.dto';

@ApiTags('Purchase')
@ApiBearerAuth()
@Controller('suppliers')
export class SupplierController {
  constructor(private readonly service: SupplierService) {}

  @Get()
  @RequirePermissions('Purchase.read')
  @ApiOperation({ summary: '供应商列表' })
  list(@Query() query: QuerySupplierDto) {
    return this.service.list(query);
  }

  // 注意：固定路径必须放在 :id 之前，否则 'candidates' 会被当成 id 解析。
  @Get('candidates')
  @RequirePermissions('Purchase.read')
  @ApiOperation({ summary: '从 1688 采集记录提取候选供应商（不入库，供用户确认）' })
  candidates() {
    return this.service.candidatesFromCollected();
  }

  @Post('import-candidates')
  @RequirePermissions('Purchase.update')
  @ApiOperation({ summary: '批量导入勾选的候选供应商（按名字去重，跳过已存在）' })
  importCandidates(@Body() dto: { names?: string[] }) {
    return this.service.importCandidates(Array.isArray(dto?.names) ? dto.names : []);
  }

  @Get(':id')
  @RequirePermissions('Purchase.read')
  @ApiOperation({ summary: '供应商详情' })
  get(@Param('id', ParseIntPipe) id: number) {
    return this.service.get(id);
  }

  @Post()
  @RequirePermissions('Purchase.update')
  @ApiOperation({ summary: '新增供应商' })
  create(@Body() dto: CreateSupplierDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('Purchase.update')
  @ApiOperation({ summary: '更新供应商' })
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSupplierDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @RequirePermissions('Purchase.update')
  @ApiOperation({ summary: '删除供应商' })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }
}

@ApiTags('Purchase')
@ApiBearerAuth()
@Controller('purchase-orders')
export class PurchaseOrderController {
  constructor(private readonly service: PurchaseOrderService) {}

  @Get()
  @RequirePermissions('Purchase.read')
  @ApiOperation({ summary: '采购单列表' })
  list(@Query() query: QueryPurchaseOrderDto) {
    return this.service.list(query);
  }

  @Get(':id')
  @RequirePermissions('Purchase.read')
  @ApiOperation({ summary: '采购单详情（含明细）' })
  get(@Param('id', ParseIntPipe) id: number) {
    return this.service.get(id);
  }

  @Post()
  @RequirePermissions('Purchase.update')
  @ApiOperation({ summary: '创建采购单（草稿）' })
  create(@Body() dto: CreatePurchaseOrderDto) {
    return this.service.create(dto);
  }

  @Post(':id/order')
  @RequirePermissions('Purchase.update')
  @ApiOperation({ summary: '标记为已下单' })
  markOrdered(@Param('id', ParseIntPipe) id: number) {
    return this.service.markOrdered(id);
  }

  @Post(':id/receive')
  @RequirePermissions('Purchase.update')
  @ApiOperation({ summary: '采购入库（不传 items 则按未入库数量全收；支持分批）' })
  receive(@Param('id', ParseIntPipe) id: number, @Body() dto: ReceivePurchaseOrderDto) {
    return this.service.receive(id, dto);
  }

  @Post(':id/retry-finance')
  @RequirePermissions('Purchase.update')
  @ApiOperation({ summary: '重试该采购单的应付记账（此前记账失败的补记）' })
  retryFinance(@Param('id', ParseIntPipe) id: number) {
    return this.service.retryFinance(id);
  }

  @Post(':id/return')
  @RequirePermissions('Purchase.update')
  @ApiOperation({ summary: '采购退货：按已入库未退数量退，扣库、冲减应付' })
  returnItems(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReturnPurchaseOrderDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.returnItems(id, dto, user?.username ?? '');
  }

  @Patch(':id/tax-rate')
  @RequirePermissions('Purchase.update')
  @ApiOperation({ summary: '设置采购单税率（百分比，报表/导出按此拆分价税）' })
  setTaxRate(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { taxRate: number },
  ) {
    return this.service.setTaxRate(id, body?.taxRate);
  }

  @Patch(':id/status')
  @RequirePermissions('Purchase.update')
  @ApiOperation({ summary: '更新采购单状态（取消等）' })
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePurchaseOrderStatusDto,
  ) {
    if (dto.status === 'cancelled') return this.service.cancel(id);
    return this.service.markOrdered(id);
  }
}
