import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrderController } from './order.controller';
import { OrderService } from './order.service';
import { OrderSyncScheduler } from './order-sync.scheduler';
import { SalesOrder } from './entities/sales-order.entity';
import { SalesOrderItem } from './entities/sales-order-item.entity';
import { SalesReturn } from './entities/sales-return.entity';
import { SalesReturnItem } from './entities/sales-return-item.entity';
import { ProductSku } from '../product-catalog/entities/product-sku.entity';
import { Shop } from '../channels/shops/entities/shop.entity';
import { ChannelsModule } from '../channels/channels.module';
import { InventoryModule } from '../inventory/inventory.module';
import { FinanceModule } from '../finance/finance.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([SalesOrder, SalesOrderItem, SalesReturn, SalesReturnItem, ProductSku, Shop]),
    ChannelsModule,
    InventoryModule,
    FinanceModule,
  ],
  controllers: [OrderController],
  providers: [OrderService, OrderSyncScheduler],
  exports: [OrderService],
})
export class OrderModule {}
