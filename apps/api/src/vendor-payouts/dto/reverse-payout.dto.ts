import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /vendor-payouts/:id/reverse` (T-514, D-100). The audit row keeps why, so the reason is required. */
export class ReversePayoutDto {
  @ApiProperty({ example: 'Paid to the wrong account.', maxLength: 500 })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for reversing.' })
  @IsNotEmpty({ message: 'Give a reason for reversing.' })
  @MaxLength(500)
  reason: string;
}
