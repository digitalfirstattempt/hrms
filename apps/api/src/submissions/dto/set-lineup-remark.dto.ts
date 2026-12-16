import { LINEUP_REMARK_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/**
 * `PATCH /submissions/:id/reference-remark`, `PATCH /submissions/:id/manager-remark` and the vendor portal's
 * `PATCH /vendor-portal/submissions/:id/reference-remark` (T-2471): the Lineups remark text, trimmed; blank or null
 * clears it. At most 500 characters.
 */
export class SetLineupRemarkDto {
  @ApiProperty({
    type: String,
    nullable: true,
    maxLength: LINEUP_REMARK_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString({ message: 'Enter the remark as text.' })
  @MaxLength(LINEUP_REMARK_MAX, {
    message: `Keep the remark to ${LINEUP_REMARK_MAX} characters.`,
  })
  remark: string | null;
}
