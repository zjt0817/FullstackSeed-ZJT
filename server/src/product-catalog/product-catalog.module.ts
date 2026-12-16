import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProductCatalogController } from './product-catalog.controller';
import { ProductCatalogService } from './product-catalog.service';
import { Product } from './entities/product.entity';
import { ProductSku } from './entities/product-sku.entity';
import { ProductPriceSnapshot } from './entities/product-price-snapshot.entity';
import { ProductExcelService } from './product-excel.service';
import { ProductExportService } from './product-export.service';
import { SkuPricingService } from './sku-pricing.service';

@Module({
  imports: [TypeOrmModule.forFeature([Product, ProductSku, ProductPriceSnapshot])],
  controllers: [ProductCatalogController],
  providers: [ProductCatalogService, ProductExcelService, ProductExportService, SkuPricingService],
  exports: [ProductCatalogService],
})
export class ProductCatalogModule {}
