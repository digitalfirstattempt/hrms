import { MAX_PAYOUT_APPROVAL_REASON } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /vendor-payouts/:id/approve` (T-850; the override is T-1210, D-902). The body may be empty. */
export class ApprovePayoutDto {
  /** Owner only: why a payout that is not eligible is approved anyway; kept on the payout's event row. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_PAYOUT_APPROVAL_REASON,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(MAX_PAYOUT_APPROVAL_REASON, {
    message: `The reason can be at most ${MAX_PAYOUT_APPROVAL_REASON} characters.`,
  })
  overrideReason?: string | null;
}
