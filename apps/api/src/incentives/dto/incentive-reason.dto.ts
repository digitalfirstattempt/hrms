import { MAX_INCENTIVE_REASON } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /incentives/:id/reject`, `/cancel` and `/reverse` (T-783, D-116): the audit row keeps why, so the reason is required. */
export class IncentiveReasonDto {
  @ApiProperty({
    example: 'The candidate left in the first week.',
    maxLength: MAX_INCENTIVE_REASON,
  })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason.' })
  @IsNotEmpty({ message: 'Give a reason.' })
  @MaxLength(MAX_INCENTIVE_REASON, {
    message: `The reason can be at most ${MAX_INCENTIVE_REASON} characters.`,
  })
  reason: string;
}
