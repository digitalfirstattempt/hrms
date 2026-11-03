import { COLLECTION_NOTE_MAX, MAX_INVOICE_PAISE } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** A client's promise to pay (T-861, D-177). The API checks the amount against what the invoice owes and the day against today. */
export class RecordCommitmentDto {
  /** Integer paise, at least 1 and at most what the invoice still owes. */
  @ApiProperty({ type: 'integer', minimum: 1, maximum: MAX_INVOICE_PAISE })
  @IsInt({ message: 'Enter the promised amount.' })
  @Min(1, { message: 'The promised amount must be more than zero.' })
  @Max(MAX_INVOICE_PAISE, { message: 'That amount is too large.' })
  amountPaise: number;

  /** `YYYY-MM-DD`, today or later (India). */
  @ApiProperty({ example: '2026-12-01' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter the promised date.' })
  promisedOn: string;

  @ApiPropertyOptional({
    type: String,
    maxLength: COLLECTION_NOTE_MAX,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(COLLECTION_NOTE_MAX)
  note?: string | null;
}
