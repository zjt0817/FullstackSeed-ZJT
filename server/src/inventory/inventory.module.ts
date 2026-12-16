import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { SkuInventory } from './entities/sku-inventory.entity';
import { InventoryMovement } from './entities/inventory-movement.entity';
import { SalesOrder } from '../order/entities/sales-order.entity';

@Module({
  imports: [TypeOrmModule.forFeature([SkuInventory, InventoryMovement, SalesOrder])],
  controllers: [InventoryController],
  providers: [InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
