import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /vendor-payouts/:id/cancel` (T-765, D-100). The payout and the audit row keep why, so the reason is required. */
export class CancelPayoutDto {
  @ApiProperty({
    example: 'Deepa left in the first week, before the payout fell due.',
    maxLength: 500,
  })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for cancelling.' })
  @IsNotEmpty({ message: 'Give a reason for cancelling.' })
  @MaxLength(500)
  reason: string;
}
