import { AUTOMATION_NOTE_MAX } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /automation-approvals/:id/decide`. */
export class DecideApprovalDto {
  @ApiProperty({ description: 'True approves, false rejects.' })
  @IsBoolean({ message: 'Choose approve or reject.' })
  approve: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: AUTOMATION_NOTE_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(AUTOMATION_NOTE_MAX, {
    message: `Keep the note to ${AUTOMATION_NOTE_MAX} characters.`,
  })
  note?: string | null;
}
