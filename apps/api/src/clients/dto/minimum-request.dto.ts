import { MINIMUM_REASON_MAX } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, MaxLength } from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';
import { AddMinimumExceptionDto } from './billing-minimum.dto.js';

/** A Manager's request for a month exception (T-1152, D-1126): the same body as the Owner's own exception. */
export class RequestMinimumExceptionDto extends AddMinimumExceptionDto {}

/** The Owner's approval; the note is optional. */
export class ApproveMinimumRequestDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MINIMUM_REASON_MAX,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @MaxLength(MINIMUM_REASON_MAX, {
    message: `Keep the note within ${MINIMUM_REASON_MAX} characters.`,
  })
  note?: string | null;
}

/** The Owner's rejection; the reason is required. */
export class RejectMinimumRequestDto {
  @ApiProperty({ maxLength: MINIMUM_REASON_MAX })
  @Transform(trim)
  @IsNotEmpty({ message: 'Say why.' })
  @MaxLength(MINIMUM_REASON_MAX, {
    message: `Keep the reason within ${MINIMUM_REASON_MAX} characters.`,
  })
  reason: string;
}
