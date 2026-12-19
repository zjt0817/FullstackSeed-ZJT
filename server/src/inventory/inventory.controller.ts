import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import { InventoryService } from './inventory.service';
import { StocktakeService } from './stocktake.service';

@ApiTags('Inventory')
@ApiBearerAuth()
@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly inventoryService: InventoryService,
    private readonly stocktakeService: StocktakeService,
  ) {}

  @Get()
  @RequirePermissions('Inventory.read')
  @ApiOperation({ summary: '库存列表（含可用量与低库存标记）' })
  list(
    @Query('skuCode') skuCode?: string,
    @Query('warehouse') warehouse?: string,
    @Query('lowStockOnly') lowStockOnly?: string,
  ) {
    return this.inventoryService.list({
      skuCode,
      warehouse,
      lowStockOnly: lowStockOnly === 'true' || lowStockOnly === '1',
    });
  }

  @Post('inbound')
  @RequirePermissions('Inventory.update')
  @ApiOperation({ summary: '入库（采购到货/退货/人工调整）' })
  inbound(
    @Body()
    body: {
      skuCode: string;
      warehouse?: string;
      quantity: number;
      type?: 'purchase_in' | 'return' | 'manual_adjust';
      refId?: string;
      note?: string;
    },
  ) {
    return this.inventoryService.inbound(body);
  }

  @Post('outbound')
  @RequirePermissions('Inventory.update')
  @ApiOperation({ summary: '出库（人工调整扣减）' })
  outbound(
    @Body()
    body: {
      skuCode: string;
      warehouse?: string;
      quantity: number;
      note?: string;
    },
  ) {
    return this.inventoryService.outbound(body);
  }

  @Put('safety-stock')
  @RequirePermissions('Inventory.update')
  @ApiOperation({ summary: '设置安全库存线' })
  setSafetyStock(
    @Body() body: { skuCode: string; warehouse?: string; safetyStock: number },
  ) {
    return this.inventoryService.setSafetyStock(
      body.skuCode,
      body.warehouse?.trim() || 'default',
      body.safetyStock,
    );
  }

  // ---------------------------------------------------------------------------
  // 库存盘点（方向二）
  // ---------------------------------------------------------------------------

  @Get('stocktakes')
  @RequirePermissions('Inventory.read')
  @ApiOperation({ summary: '盘点单列表' })
  stocktakeList(
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.stocktakeService.list({
      status,
      page: Number(page) || 1,
      pageSize: Number(pageSize) || 10,
    });
  }

  @Post('stocktakes')
  @RequirePermissions('Inventory.update')
  @ApiOperation({ summary: '新建盘点单（快照当前在库；不传 skuCodes 则盘该仓库全部 SKU）' })
  createStocktake(
    @Body()
    body: { code?: string; warehouse?: string; remark?: string; skuCodes?: string[] },
    @CurrentUser() user: AuthUser,
  ) {
    return this.stocktakeService.create({
      ...(body ?? {}),
      createdBy: user?.username ?? '',
    });
  }

  @Get('stocktakes/:id')
  @RequirePermissions('Inventory.read')
  @ApiOperation({ summary: '盘点单详情（含明细）' })
  getStocktake(@Param('id', ParseIntPipe) id: number) {
    return this.stocktakeService.get(id);
  }

  @Post('stocktakes/:id/counts')
  @RequirePermissions('Inventory.update')
  @ApiOperation({ summary: '录入实盘数量（可多次保存，仅草稿状态）' })
  setStocktakeCounts(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { items?: Array<{ itemId: number; countedQty: number }> },
  ) {
    return this.stocktakeService.setCounts(id, Array.isArray(body?.items) ? body.items : []);
  }

  @Post('stocktakes/:id/post')
  @RequirePermissions('Inventory.update')
  @ApiOperation({ summary: '过账：按差异写库存流水并更新在库（不可重复过账）' })
  postStocktake(@Param('id', ParseIntPipe) id: number) {
    return this.stocktakeService.post(id);
  }

  @Post('stocktakes/:id/cancel')
  @RequirePermissions('Inventory.update')
  @ApiOperation({ summary: '取消盘点单（仅草稿状态）' })
  cancelStocktake(@Param('id', ParseIntPipe) id: number) {
    return this.stocktakeService.cancel(id);
  }

  @Get(':skuCode/movements')
  @RequirePermissions('Inventory.read')
  @ApiOperation({ summary: '某 SKU 的库存流水' })
  movements(
    @Param('skuCode') skuCode: string,
    @Query('limit') limit?: string,
  ) {
    return this.inventoryService.movementsOf(skuCode, Number(limit) || 100);
  }

  @Get(':skuCode/reconcile')
  @RequirePermissions('Inventory.read')
  @ApiOperation({ summary: '用流水重算库存并与当前值比对' })
  reconcile(
    @Param('skuCode') skuCode: string,
    @Query('warehouse') warehouse?: string,
  ) {
    return this.inventoryService.reconcile(skuCode, warehouse?.trim() || 'default');
  }
}
