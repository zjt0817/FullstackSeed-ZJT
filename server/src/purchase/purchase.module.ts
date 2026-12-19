import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Supplier } from './entities/supplier.entity';
import { PurchaseOrder } from './entities/purchase-order.entity';
import { PurchaseOrderItem } from './entities/purchase-order-item.entity';
import { PurchaseReturn } from './entities/purchase-return.entity';
import { PurchaseReturnItem } from './entities/purchase-return-item.entity';
import { SupplierService } from './supplier.service';
import { PurchaseOrderService } from './purchase-order.service';
import { SupplierController, PurchaseOrderController } from './purchase.controller';
import { InventoryModule } from '../inventory/inventory.module';
import { FinanceModule } from '../finance/finance.module';
import { Ali1688CollectedProduct } from '../channels/alibaba1688/entities/ali1688-collected-product.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Supplier,
      PurchaseOrder,
      PurchaseOrderItem,
      PurchaseReturn,
      PurchaseReturnItem,
      Ali1688CollectedProduct,
    ]),
    InventoryModule,
    FinanceModule,
  ],
  controllers: [SupplierController, PurchaseOrderController],
  providers: [SupplierService, PurchaseOrderService],
  exports: [SupplierService, PurchaseOrderService],
})
export class PurchaseModule {}
