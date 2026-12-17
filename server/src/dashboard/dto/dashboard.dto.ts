import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  MaxLength,
  Min,
  ArrayMaxSize,
  IsString,
} from 'class-validator';

export class SaveDashboardDto {
  @IsInt() @Min(0) revision: number;
  // 与 dashboard.registry 的 validateWidgets 上限保持一致（含两个 ERP 板块）。
  @IsArray() @ArrayMaxSize(14) widgets: unknown[];
}
export class QueryDashboardDto {
  @IsOptional() @Type(() => Number) @IsInt() @IsIn([7, 30]) days?: number;
  @IsOptional() @IsString() @MaxLength(80) instanceId?: string;
}
