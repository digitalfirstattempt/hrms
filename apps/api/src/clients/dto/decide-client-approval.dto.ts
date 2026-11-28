import {
  CLIENT_APPROVAL_DECISIONS,
  CLIENT_APPROVAL_REASON_MAX,
  type ClientApprovalDecision,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

export class DecideClientApprovalDto {
  @ApiProperty({ enum: CLIENT_APPROVAL_DECISIONS })
  @IsIn(CLIENT_APPROVAL_DECISIONS, {
    message: `Choose a decision: ${CLIENT_APPROVAL_DECISIONS.join(' or ')}.`,
  })
  decision: ClientApprovalDecision;

  @ApiPropertyOptional({
    description: 'Required when rejecting.',
    maxLength: CLIENT_APPROVAL_REASON_MAX,
  })
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'Write the reason as text.' })
  @MaxLength(CLIENT_APPROVAL_REASON_MAX, {
    message: `The reason can be at most ${CLIENT_APPROVAL_REASON_MAX} characters.`,
  })
  reason?: string;
}
