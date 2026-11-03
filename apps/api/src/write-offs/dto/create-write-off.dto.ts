import { MAX_INVOICE_PAISE, WRITE_OFF_NOTE_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim } from '../../common/text.js';

/** A request to write off part or all of what an invoice owes (T-862, D-204). The API checks the amount against what it owes. */
export class CreateWriteOffDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose an invoice.' })
  invoiceId: string;

  /** Integer paise, at least 1 and at most what the invoice still owes. */
  @ApiProperty({ type: 'integer', minimum: 1, maximum: MAX_INVOICE_PAISE })
  @IsInt({ message: 'Enter the amount to write off.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(MAX_INVOICE_PAISE, { message: 'That amount is too large.' })
  amountPaise: number;

  @ApiProperty({
    example: 'Client closed down; the balance can not be collected.',
    maxLength: WRITE_OFF_NOTE_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why this is written off.' })
  @MaxLength(WRITE_OFF_NOTE_MAX)
  reason: string;
}
