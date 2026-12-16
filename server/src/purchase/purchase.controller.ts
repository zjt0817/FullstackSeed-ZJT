import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { SupplierService } from './supplier.service';
import { PurchaseOrderService } from './purchase-order.service';
import {
  CreatePurchaseOrderDto,
  CreateSupplierDto,
  QueryPurchaseOrderDto,
  QuerySupplierDto,
  ReceivePurchaseOrderDto,
  UpdatePurchaseOrderStatusDto,
  UpdateSupplierDto,
} from './dto/purchase.dto';

@ApiTags('Purchase')
@ApiBearerAuth()
@Controller('suppliers')
export class SupplierController {
  constructor(private readonly service: SupplierService) {}

  @Get()
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '供应商列表' })
  list(@Query() query: QuerySupplierDto) {
    return this.service.list(query);
  }

  @Get(':id')
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '供应商详情' })
  get(@Param('id', ParseIntPipe) id: number) {
    return this.service.get(id);
  }

  @Post()
  @RequirePermissions('Sourcing.update')
  @ApiOperation({ summary: '新增供应商' })
  create(@Body() dto: CreateSupplierDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('Sourcing.update')
  @ApiOperation({ summary: '更新供应商' })
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSupplierDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @RequirePermissions('Sourcing.update')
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
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '采购单列表' })
  list(@Query() query: QueryPurchaseOrderDto) {
    return this.service.list(query);
  }

  @Get(':id')
  @RequirePermissions('Sourcing.read')
  @ApiOperation({ summary: '采购单详情（含明细）' })
  get(@Param('id', ParseIntPipe) id: number) {
    return this.service.get(id);
  }

  @Post()
  @RequirePermissions('Sourcing.update')
  @ApiOperation({ summary: '创建采购单（草稿）' })
  create(@Body() dto: CreatePurchaseOrderDto) {
    return this.service.create(dto);
  }

  @Post(':id/order')
  @RequirePermissions('Sourcing.update')
  @ApiOperation({ summary: '标记为已下单' })
  markOrdered(@Param('id', ParseIntPipe) id: number) {
    return this.service.markOrdered(id);
  }

  @Post(':id/receive')
  @RequirePermissions('Sourcing.update')
  @ApiOperation({ summary: '采购入库（不传 items 则按未入库数量全收；支持分批）' })
  receive(@Param('id', ParseIntPipe) id: number, @Body() dto: ReceivePurchaseOrderDto) {
    return this.service.receive(id, dto);
  }

  @Patch(':id/status')
  @RequirePermissions('Sourcing.update')
  @ApiOperation({ summary: '更新采购单状态（取消等）' })
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePurchaseOrderStatusDto,
  ) {
    if (dto.status === 'cancelled') return this.service.cancel(id);
    return this.service.markOrdered(id);
  }
}
