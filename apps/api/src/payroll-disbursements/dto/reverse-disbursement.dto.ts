import { MAX_DISBURSEMENT_REASON } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /payroll-disbursements/:id/reverse` (T-902, D-339): the bank took the money back. The audit row keeps why. */
export class ReverseDisbursementDto {
  @ApiProperty({
    example: 'Account closed; the bank returned the credit.',
    maxLength: MAX_DISBURSEMENT_REASON,
  })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for the reversal.' })
  @IsNotEmpty({ message: 'Give a reason for the reversal.' })
  @MaxLength(MAX_DISBURSEMENT_REASON)
  reason: string;
}
