import {
  CLIENT_COMMERCIAL_LABEL_MAX,
  CLIENT_COMMERCIAL_DAYS_MAX,
  CLIENT_COMMERCIAL_MODELS,
  CLIENT_COMMERCIAL_RULES_MAX,
  STAFFING_FEE_BASES,
  type ClientCommercialModel,
  type StaffingFeeBase,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { trim } from '../../common/text.js';

const INT_MAX = 2 ** 31 - 1;

export class FeeSlabDto {
  @ApiProperty({ type: Number, nullable: true, minimum: 1, maximum: INT_MAX })
  @IsOptional()
  @IsInt({ message: 'Enter the slab limit in whole paise.' })
  @Min(1, { message: 'The slab limit must be above zero.' })
  @Max(INT_MAX, { message: 'The slab limit is too large.' })
  upToCtcPaise: number | null = null;

  @ApiProperty({ type: Number, nullable: true, minimum: 1, maximum: INT_MAX })
  @IsOptional()
  @IsInt({ message: 'Enter the slab fee in whole paise.' })
  @Min(1, { message: 'The slab fee must be above zero.' })
  @Max(INT_MAX, { message: 'The slab fee is too large.' })
  flatPaise: number | null = null;

  @ApiProperty({ type: Number, nullable: true, minimum: 1, maximum: 10000 })
  @IsOptional()
  @IsInt({ message: 'Enter the slab percentage in basis points.' })
  @Min(1, { message: 'The slab percentage must be above zero.' })
  @Max(10000, { message: 'The slab percentage cannot pass 100%.' })
  basisPoints: number | null = null;
}

export class FeeMilestoneDto {
  @ApiProperty({ maxLength: CLIENT_COMMERCIAL_LABEL_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Name the instalment.' })
  @MaxLength(CLIENT_COMMERCIAL_LABEL_MAX)
  label: string;

  @ApiProperty({ minimum: 0, maximum: CLIENT_COMMERCIAL_DAYS_MAX })
  @IsInt({ message: 'Enter the days as a whole number.' })
  @Min(0, { message: 'The days cannot be negative.' })
  @Max(CLIENT_COMMERCIAL_DAYS_MAX, { message: 'The days are too many.' })
  afterDays: number;

  @ApiProperty({ minimum: 1, maximum: 10000 })
  @IsInt({ message: 'Enter the share in basis points.' })
  @Min(1, { message: 'The share must be above zero.' })
  @Max(10000, { message: 'The share cannot pass 100%.' })
  shareBasisPoints: number;
}

/** The whole terms, replaced at once. Fields the model does not use are left out or null. */
export class SetClientCommercialDto {
  @ApiProperty({ enum: CLIENT_COMMERCIAL_MODELS })
  @IsIn(CLIENT_COMMERCIAL_MODELS, { message: 'Choose a fee model.' })
  model: ClientCommercialModel;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: INT_MAX })
  @IsOptional()
  @IsInt({ message: 'Enter the fee in whole paise.' })
  @Min(0, { message: 'The fee cannot be negative.' })
  @Max(INT_MAX, { message: 'The fee is too large.' })
  feePaise?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: 10000 })
  @IsOptional()
  @IsInt({ message: 'Enter the percentage in basis points.' })
  @Min(1, { message: 'The percentage must be above zero.' })
  @Max(10000, { message: 'The percentage cannot pass 100%.' })
  feeBasisPoints?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: INT_MAX })
  @IsOptional()
  @IsInt({ message: 'Enter the minimum fee in whole paise.' })
  @Min(0, { message: 'The minimum fee cannot be negative.' })
  @Max(INT_MAX, { message: 'The minimum fee is too large.' })
  minFeePaise?: number | null;

  @ApiPropertyOptional({
    enum: STAFFING_FEE_BASES,
    nullable: true,
    description: 'MARKUP and COST_PLUS: what the percentage is taken of.',
  })
  @IsOptional()
  @IsIn(STAFFING_FEE_BASES, {
    message: 'Choose what the percentage is taken of.',
  })
  feeBase?: StaffingFeeBase | null;

  @ApiPropertyOptional({ type: [FeeSlabDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CLIENT_COMMERCIAL_RULES_MAX)
  @ValidateNested({ each: true })
  @Type(() => FeeSlabDto)
  slabs?: FeeSlabDto[];

  @ApiPropertyOptional({ type: [FeeMilestoneDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CLIENT_COMMERCIAL_RULES_MAX)
  @ValidateNested({ each: true })
  @Type(() => FeeMilestoneDto)
  milestones?: FeeMilestoneDto[];
}
