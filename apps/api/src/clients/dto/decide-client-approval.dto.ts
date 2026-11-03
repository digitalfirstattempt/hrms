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
    message: 'Choose approve or reject.',
  })
  decision: ClientApprovalDecision;

  @ApiPropertyOptional({
    description: 'Required when rejecting.',
    maxLength: CLIENT_APPROVAL_REASON_MAX,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(CLIENT_APPROVAL_REASON_MAX)
  reason?: string;
}
