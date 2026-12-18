import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { InventoryService } from './inventory.service';

@ApiTags('Inventory')
@ApiBearerAuth()
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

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
