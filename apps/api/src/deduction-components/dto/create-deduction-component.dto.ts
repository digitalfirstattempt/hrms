import {
  DEDUCTION_KINDS,
  DEDUCTION_NAME_MAX,
  type DeductionKind,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { trim } from '../../common/text.js';

/** Largest amount in paise a field may hold: the `Int` column, which gross pay also uses. */
const INT_MAX = 2_147_483_647;

/** `POST /deduction-components` (T-505, D-077). Owner only. Rules across fields are checked by the service. */
export class CreateDeductionComponentDto {
  @ApiProperty({ maxLength: DEDUCTION_NAME_MAX, example: 'Provident fund' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a name.' })
  @MaxLength(DEDUCTION_NAME_MAX, {
    message: `The name can be at most ${DEDUCTION_NAME_MAX} characters.`,
  })
  name: string;

  @ApiProperty({ enum: DEDUCTION_KINDS })
  @IsIn(DEDUCTION_KINDS, { message: 'Choose a valid kind.' })
  kind: DeductionKind;

  /** Basis points for PERCENT_OF_GROSS (1 to 10000), paise for FLAT_PAISE (1 or more). */
  @ApiProperty({ minimum: 1, maximum: INT_MAX, example: 1200 })
  @IsInt({ message: 'The value must be a whole number.' })
  @Min(1, { message: 'The value must be more than 0.' })
  @Max(INT_MAX, { message: 'The value is too large.' })
  value: number;

  /** Monthly ceiling in paise on a percentage. Leave out or null for none. Not allowed on a flat amount. */
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1 })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: 'The cap must be a whole number of paise.' })
  @Min(1, { message: 'The cap must be more than 0.' })
  @Max(INT_MAX, { message: 'The cap is too large.' })
  capPaise?: number | null;

  /**
   * Yearly ceiling in paise per person (financial year, 1 April to 31 March), for statutory caps.
   * Leave out or null for none. Allowed on both kinds (T-753, D-079).
   */
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1 })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: 'The yearly cap must be a whole number of paise.' })
  @Min(1, { message: 'The yearly cap must be more than 0.' })
  @Max(INT_MAX, { message: 'The yearly cap is too large.' })
  yearlyCapPaise?: number | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean({ message: 'Active must be true or false.' })
  active?: boolean;

  /** Order on the payslip, lowest first. */
  @ApiPropertyOptional({ minimum: 0, maximum: 1000, default: 0 })
  @IsOptional()
  @IsInt({ message: 'The order must be a whole number.' })
  @Min(0, { message: 'The order must be 0 or more.' })
  @Max(1000, { message: 'The order can be at most 1000.' })
  sortOrder?: number;
}
