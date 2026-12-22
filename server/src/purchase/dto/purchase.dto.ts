import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateSupplierDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name: string;

  @IsString()
  @MaxLength(80)
  @IsOptional()
  alibabaSellerId?: string;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  contact?: string;

  @IsString()
  @MaxLength(16)
  @IsOptional()
  rating?: string;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  paymentTerms?: string;

  @IsString()
  @MaxLength(255)
  @IsOptional()
  remark?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class UpdateSupplierDto {
  @IsString()
  @MaxLength(160)
  @IsOptional()
  name?: string;

  @IsString()
  @MaxLength(80)
  @IsOptional()
  alibabaSellerId?: string;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  contact?: string;

  @IsString()
  @MaxLength(16)
  @IsOptional()
  rating?: string;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  paymentTerms?: string;

  @IsString()
  @MaxLength(255)
  @IsOptional()
  remark?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class QuerySupplierDto {
  @IsString()
  @IsOptional()
  keyword?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

/** 采购明细入参 */
export class PurchaseOrderItemDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  skuCode: string;

  @IsString()
  @MaxLength(255)
  @IsOptional()
  productName?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unitCost: number;
}

export class CreatePurchaseOrderDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  poNo: string;

  @Type(() => Number)
  @IsInt()
  @IsOptional()
  supplierId?: number;

  @IsString()
  @MaxLength(64)
  @IsOptional()
  warehouse?: string;

  @IsString()
  @MaxLength(255)
  @IsOptional()
  remark?: string;

  /** 税率（百分比 0–100，默认 0） */
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  taxRate?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderItemDto)
  items: PurchaseOrderItemDto[];
}

export class QueryPurchaseOrderDto {
  @IsString()
  @IsOptional()
  status?: string;

  @Type(() => Number)
  @IsInt()
  @IsOptional()
  supplierId?: number;

  @IsString()
  @IsOptional()
  keyword?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  pageSize?: number;
}

/** 采购入库入参：不传明细行则按整单未入库数量入库 */
export class ReceivePurchaseOrderDto {
  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => ReceiveItemDto)
  items?: ReceiveItemDto[];

  @IsString()
  @MaxLength(64)
  @IsOptional()
  warehouse?: string;

  @IsString()
  @MaxLength(255)
  @IsOptional()
  remark?: string;
}

export class ReceiveItemDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  itemId: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity: number;
}

export class UpdatePurchaseOrderStatusDto {
  @IsIn(['draft', 'ordered', 'received', 'cancelled'])
  status: string;

  @IsString()
  @MaxLength(255)
  @IsOptional()
  remark?: string;
}

/** 采购退货入参（方向二）：按明细行退已入库的数量 */
export class ReturnPurchaseOrderDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReturnItemDto)
  items: ReturnItemDto[];

  @IsString()
  @MaxLength(255)
  @IsOptional()
  remark?: string;
}

export class ReturnItemDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  itemId: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity: number;
}