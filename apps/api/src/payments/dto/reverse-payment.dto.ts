import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /payments/:id/reverse` (T-502, D-039). The audit row keeps why, so the reason is required. */
export class ReversePaymentDto {
  @ApiProperty({ example: 'Cheque bounced.', maxLength: 500 })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for reversing.' })
  @IsNotEmpty({ message: 'Give a reason for reversing.' })
  @MaxLength(500)
  reason: string;
}
