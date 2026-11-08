import {
  FUNDING_PROMISE_MAX_PAISE,
  FUNDING_PROMISE_NOTE_MAX,
  MONTH_PATTERN,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/**
 * `POST /payroll-funding/promises` (T-1162, D-1114): a client says it will pay `amountPaise` towards the payroll of
 * `month` by `expectedOn`. The caller and the time are the API's.
 */
export class CreateFundingPromiseDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId: string;

  @ApiProperty({ example: '2026-10', description: 'The work month, YYYY-MM.' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    maximum: FUNDING_PROMISE_MAX_PAISE,
  })
  @IsInt({ message: 'Enter the amount.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(FUNDING_PROMISE_MAX_PAISE, { message: 'That amount is too large.' })
  amountPaise: number;

  @ApiProperty({ type: String, format: 'date', example: '2026-11-05' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter the date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real date as YYYY-MM-DD.' })
  expectedOn: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: FUNDING_PROMISE_NOTE_MAX,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @MaxLength(FUNDING_PROMISE_NOTE_MAX, {
    message: `Keep the note under ${FUNDING_PROMISE_NOTE_MAX} characters.`,
  })
  note?: string | null;
}
