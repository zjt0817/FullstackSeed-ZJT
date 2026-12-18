import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FinanceEntry } from './entities/finance-entry.entity';
import { SalesOrder } from '../order/entities/sales-order.entity';
import { SalesOrderItem } from '../order/entities/sales-order-item.entity';
import { PurchaseOrder } from '../purchase/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../purchase/entities/purchase-order-item.entity';
import { SkuInventory } from '../inventory/entities/sku-inventory.entity';
import { InventoryMovement } from '../inventory/entities/inventory-movement.entity';
import { ProductSku } from '../product-catalog/entities/product-sku.entity';
import { FinanceService } from './finance.service';
import { FinanceController } from './finance.controller';
import { ErpExportService } from './erp-export.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      FinanceEntry,
      SalesOrder,
      SalesOrderItem,
      PurchaseOrder,
      PurchaseOrderItem,
      SkuInventory,
      InventoryMovement,
      ProductSku,
    ]),
  ],
  controllers: [FinanceController],
  providers: [FinanceService, ErpExportService],
  exports: [FinanceService, ErpExportService],
})
export class FinanceModule {}
