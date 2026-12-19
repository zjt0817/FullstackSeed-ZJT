import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { StocktakeService } from './stocktake.service';
import { SkuInventory } from './entities/sku-inventory.entity';
import { InventoryMovement } from './entities/inventory-movement.entity';
import { Stocktake } from './entities/stocktake.entity';
import { StocktakeItem } from './entities/stocktake-item.entity';
import { SalesOrder } from '../order/entities/sales-order.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SkuInventory,
      InventoryMovement,
      Stocktake,
      StocktakeItem,
      SalesOrder,
    ]),
  ],
  controllers: [InventoryController],
  providers: [InventoryService, StocktakeService],
  exports: [InventoryService, StocktakeService],
})
export class InventoryModule {}
