import {
  PAY_COMPONENT_KINDS,
  PAY_COMPONENT_NAME_MAX,
  type PayComponentKind,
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
import { trim } from '../text.js';

/** Largest amount in paise a field may hold: the `Int` column, which gross pay also uses. */
export const PAY_INT_MAX = 2_147_483_647;

/**
 * The body fields deduction and earning components share (T-505, T-750, D-083). The two create DTOs extend
 * it; a deduction adds its yearly ceiling. Rules across fields are checked by the service.
 */
export class CreatePayComponentDto {
  @ApiProperty({ maxLength: PAY_COMPONENT_NAME_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a name.' })
  @MaxLength(PAY_COMPONENT_NAME_MAX, {
    message: `The name can be at most ${PAY_COMPONENT_NAME_MAX} characters.`,
  })
  name: string;

  @ApiProperty({ enum: PAY_COMPONENT_KINDS })
  @IsIn(PAY_COMPONENT_KINDS, { message: 'Choose a valid kind.' })
  kind: PayComponentKind;

  /** Basis points for PERCENT_OF_GROSS (1 to 10000), paise for FLAT_PAISE (1 or more). */
  @ApiProperty({ minimum: 1, maximum: PAY_INT_MAX, example: 1200 })
  @IsInt({ message: 'The value must be a whole number.' })
  @Min(1, { message: 'The value must be more than 0.' })
  @Max(PAY_INT_MAX, { message: 'The value is too large.' })
  value: number;

  /** Monthly ceiling in paise on a percentage. Leave out or null for none. Not allowed on a flat amount. */
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1 })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: 'The cap must be a whole number of paise.' })
  @Min(1, { message: 'The cap must be more than 0.' })
  @Max(PAY_INT_MAX, { message: 'The cap is too large.' })
  capPaise?: number | null;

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
