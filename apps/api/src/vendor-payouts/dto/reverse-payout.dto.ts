import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/**
 * `POST /vendor-payouts/:id/reverse` (T-514, D-100, T-852, D-255): reverses one payment, the latest in force unless
 * `paymentId` names another. The audit row keeps why, so the reason is required.
 */
export class ReversePayoutDto {
  @ApiProperty({ example: 'Paid to the wrong account.', maxLength: 500 })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for reversing.' })
  @IsNotEmpty({ message: 'Give a reason for reversing.' })
  @MaxLength(500)
  reason: string;

  /** The payment to reverse; leave out for the latest one in force. */
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  paymentId?: string | null;
}
