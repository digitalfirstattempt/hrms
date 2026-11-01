import {
  BASIS_POINTS_MAX,
  TAX_AMOUNT_MAX_PAISE,
  TAX_SLABS_MAX,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

/** One slab in the body: income above `fromPaise` is taxed at the rate, up to the next slab's start. */
export class TaxSlabDto {
  @ApiProperty({ minimum: 0, maximum: TAX_AMOUNT_MAX_PAISE })
  @IsInt({ message: 'A slab limit must be a whole number of paise.' })
  @Min(0, { message: 'A slab limit cannot be below 0.' })
  @Max(TAX_AMOUNT_MAX_PAISE, { message: 'A slab limit is too large.' })
  fromPaise: number;

  /** Basis points: 1% = 100. 0 is allowed (the untaxed first slab). */
  @ApiProperty({ minimum: 0, maximum: BASIS_POINTS_MAX })
  @IsInt({ message: 'A rate must be a whole number of basis points.' })
  @Min(0, { message: 'A rate cannot be below 0%.' })
  @Max(BASIS_POINTS_MAX, { message: 'A rate can be at most 100%.' })
  rateBasisPoints: number;
}

/**
 * `PUT /tax/config/:regime` (T-751, D-134): the whole rule set of one regime, replacing what is there. Rules across
 * fields (first slab at 0, ascending, the rebate's two amounts together) are checked by `taxRulesError`.
 */
export class UpdateTaxRegimeDto {
  @ApiProperty({ minimum: 0, maximum: TAX_AMOUNT_MAX_PAISE })
  @IsInt({ message: 'The standard deduction must be a whole number of paise.' })
  @Min(0, { message: 'The standard deduction cannot be below 0.' })
  @Max(TAX_AMOUNT_MAX_PAISE, {
    message: 'The standard deduction is too large.',
  })
  standardDeductionPaise: number;

  /** The rebate applies while the taxable income is at most this. 0, with `rebateMaxPaise` 0, means no rebate. */
  @ApiProperty({ minimum: 0, maximum: TAX_AMOUNT_MAX_PAISE })
  @IsInt({ message: 'The rebate limit must be a whole number of paise.' })
  @Min(0, { message: 'The rebate limit cannot be below 0.' })
  @Max(TAX_AMOUNT_MAX_PAISE, { message: 'The rebate limit is too large.' })
  rebateLimitPaise: number;

  @ApiProperty({ minimum: 0, maximum: TAX_AMOUNT_MAX_PAISE })
  @IsInt({ message: 'The largest rebate must be a whole number of paise.' })
  @Min(0, { message: 'The largest rebate cannot be below 0.' })
  @Max(TAX_AMOUNT_MAX_PAISE, { message: 'The largest rebate is too large.' })
  rebateMaxPaise: number;

  @ApiProperty({ minimum: 0, maximum: BASIS_POINTS_MAX })
  @IsInt({ message: 'The cess must be a whole number of basis points.' })
  @Min(0, { message: 'The cess cannot be below 0%.' })
  @Max(BASIS_POINTS_MAX, { message: 'The cess can be at most 100%.' })
  cessBasisPoints: number;

  @ApiProperty({ type: [TaxSlabDto], minItems: 1, maxItems: TAX_SLABS_MAX })
  @IsArray({ message: 'Enter the slabs.' })
  @ArrayMinSize(1, { message: 'Enter at least one slab.' })
  @ArrayMaxSize(TAX_SLABS_MAX, {
    message: `A regime can have at most ${TAX_SLABS_MAX} slabs.`,
  })
  @ValidateNested({ each: true })
  @Type(() => TaxSlabDto)
  slabs: TaxSlabDto[];
}
