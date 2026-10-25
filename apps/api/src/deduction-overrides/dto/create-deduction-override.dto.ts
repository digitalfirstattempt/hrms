import { PAY_COMPONENT_KINDS, type PayComponentKind } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { PAY_INT_MAX } from '../../common/pay-component/create-pay-component.dto.js';

/**
 * `POST /deduction-overrides` (T-752, D-085). Owner only. Either `exempt: true` (no rate), or
 * `exempt: false` with the `kind` and `value` this person pays instead. The service checks the combination.
 */
export class CreateDeductionOverrideDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a person.' })
  userId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a deduction.' })
  componentId: string;

  @ApiProperty()
  @IsBoolean({ message: 'Exempt must be true or false.' })
  exempt: boolean;

  @ApiPropertyOptional({ enum: PAY_COMPONENT_KINDS })
  @IsOptional()
  @IsIn(PAY_COMPONENT_KINDS, { message: 'Choose a valid kind.' })
  kind?: PayComponentKind;

  /** Basis points for PERCENT_OF_GROSS (1 to 10000), paise for FLAT_PAISE. */
  @ApiPropertyOptional({ minimum: 1, maximum: PAY_INT_MAX })
  @IsOptional()
  @IsInt({ message: 'The value must be a whole number.' })
  @Min(1, { message: 'The value must be more than 0.' })
  @Max(PAY_INT_MAX, { message: 'The value is too large.' })
  value?: number;

  /** Monthly ceiling in paise on a percentage. Leave out or null for none. */
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1 })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: 'The cap must be a whole number of paise.' })
  @Min(1, { message: 'The cap must be more than 0.' })
  @Max(PAY_INT_MAX, { message: 'The cap is too large.' })
  capPaise?: number | null;
}
