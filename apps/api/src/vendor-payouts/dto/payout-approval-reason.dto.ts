import { MAX_PAYOUT_APPROVAL_REASON } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /vendor-payouts/:id/hold` and `/revoke-approval` (T-850, D-315). The payout and its audit row keep why, so the reason is required. */
export class PayoutApprovalReasonDto {
  @ApiProperty({
    example:
      'Waiting for the client to confirm the candidate is still on the job.',
    maxLength: MAX_PAYOUT_APPROVAL_REASON,
  })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason.' })
  @IsNotEmpty({ message: 'Give a reason.' })
  @MaxLength(MAX_PAYOUT_APPROVAL_REASON, {
    message: `The reason can be at most ${MAX_PAYOUT_APPROVAL_REASON} characters.`,
  })
  reason: string;
}
