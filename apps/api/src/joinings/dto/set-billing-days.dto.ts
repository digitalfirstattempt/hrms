import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/**
 * `PATCH /joinings/:id/billing-days` (T-806, D-TBD): the billing days of one placement, replacing
 * the client's days it was scheduled with. Owner and Accounts only.
 */
export class SetBillingDaysDto {
  @ApiProperty({ type: 'integer', minimum: 0, maximum: 3650, example: 45 })
  @IsInt({ message: 'Billing days must be a whole number.' })
  @Min(0, { message: 'Billing days cannot be negative.' })
  @Max(3650, { message: 'Billing days can be at most 3650.' })
  billingDays: number;

  /** The reason, kept in the log. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the note to 500 characters.' })
  note?: string | null;
}
